import { Injectable, computed, effect, inject, signal } from '@angular/core';
import { AuthService } from './auth.service';
import { SupabaseService } from './supabase.service';
import { NotificationService } from './notification.service';

export interface UserProfile { id: string; displayName: string; username: string; role: 'admin' | 'member'; needsUsername?: boolean }
export interface ProfileIdentity { id: string; displayName: string; username: string; role: 'admin' | 'member' }
export interface RecipePreference { recipe_id: string; favorite: boolean; to_cook: boolean; rating: number | null }
export interface ProfileRating { recipe_id: string; rating: number; recipes: { name: string } }
export type ProfileRatingsSort = 'recent' | 'rating';
export interface RecipeRatingPrompt { recipeId: string; recipeName: string; ownerId: string }
export interface Contribution { id: string; owner_id: string; recipe_id: string; body: string; created_at: string; updated_at: string; profiles: { display_name: string; username?: string } | null; recipes?: { name: string } | null }
const CONTRIBUTION_SELECT = 'id,owner_id,recipe_id,body,created_at,updated_at,profiles!recipe_comments_owner_id_fkey(display_name,username)';
const PROFILE_CONTRIBUTION_SELECT = `${CONTRIBUTION_SELECT},recipes!recipe_comments_recipe_id_fkey(name)`;

@Injectable({ providedIn: 'root' })
export class CommunityService {
  private readonly auth = inject(AuthService);
  private readonly supabase = inject(SupabaseService);
  private readonly notifications = inject(NotificationService);
  private owner: string | undefined;
  private revision = 0;
  private loading: Promise<void> | undefined;
  private profileRequest: Promise<void> | undefined;
  private preferencesReady = false;
  readonly profile = signal<UserProfile | null>(null);
  readonly preferences = signal<RecipePreference[]>([]);
  private readonly preferenceIndex = computed(() => new Map(this.preferences().map(row => [row.recipe_id, row])));
  private readonly preferenceExpiry = new Map<string, number>();
  private readonly preferenceWrites = new Map<string, number>();
  private readonly preferenceRequests = new Map<string, Promise<void>>();
  readonly busy = signal(false);
  private readonly ratingPromptState = signal<RecipeRatingPrompt | null>(null);
  readonly ratingPrompt = this.ratingPromptState.asReadonly();

  constructor() { effect(() => { this.syncOwner(); }); }

  private syncOwner(): string | undefined {
    const owner = this.auth.user()?.id;
    if (owner !== this.owner) {
      this.owner = owner; this.revision++; this.loading = undefined; this.profileRequest = undefined; this.preferencesReady = false;
      this.profile.set(null); this.preferences.set([]); this.busy.set(false);
      this.preferenceExpiry.clear(); this.preferenceWrites.clear(); this.preferenceRequests.clear();
      this.ratingPromptState.set(null);
    }
    return owner;
  }
  private active(owner: string, revision: number): boolean { return this.auth.user()?.id === owner && this.owner === owner && this.revision === revision; }
  preference(id: string): RecipePreference { return this.preferenceIndex().get(id) ?? { recipe_id: id, favorite: false, to_cook: false, rating: null }; }

  async loadPreferences(ids: string[], force = false): Promise<void> {
    const owner = this.syncOwner(), revision = this.revision;
    if (!owner) return;
    const needed = [...new Set(ids)].filter(id => force || (this.preferenceExpiry.get(id) ?? 0) <= Date.now()).sort();
    if (!needed.length) return;
    const key = JSON.stringify(needed), existing = this.preferenceRequests.get(key);
    if (existing) return existing;
    const versions = new Map(needed.map(id => [id, this.preferenceWrites.get(id) ?? 0]));
    const request = (async () => {
      const received: RecipePreference[] = [];
      for (let start = 0; start < needed.length; start += 100) {
        const batch = needed.slice(start, start + 100);
        let offset = 0, total = batch.length;
        do {
          const { data, error, count } = await this.supabase.requireClient().from('recipe_preferences')
            .select('recipe_id,favorite,to_cook,rating', offset === 0 ? { count: 'exact' } : undefined)
            .eq('owner_id', owner).in('recipe_id', batch).order('recipe_id').range(offset, offset + 99);
          if (!this.active(owner, revision)) return;
          if (error) throw error;
          if (offset === 0 && typeof count === 'number') total = count;
          received.push(...(data ?? [])); offset += data?.length ?? 0;
          if (!data?.length) break;
        } while (offset < total);
      }
      if (!this.active(owner, revision)) return;
      const rows = new Map(this.preferences().map(row => [row.recipe_id, row]));
      const incoming = new Map(received.map(row => [row.recipe_id, row]));
      for (const id of needed) {
        if (versions.get(id) !== (this.preferenceWrites.get(id) ?? 0)) continue;
        rows.set(id, incoming.get(id) ?? { recipe_id: id, favorite: false, to_cook: false, rating: null });
        this.preferenceExpiry.set(id, Date.now() + 60_000);
      }
      this.preferences.set([...rows.values()]);
    })().finally(() => { if (this.preferenceRequests.get(key) === request) this.preferenceRequests.delete(key); });
    this.preferenceRequests.set(key, request); return request;
  }

  async collectionCounts(signal?: AbortSignal): Promise<{ favorites: number; pending: number }> {
    const owner = this.syncOwner(), revision = this.revision;
    if (!owner) return { favorites: 0, pending: 0 };
    let query = this.supabase.requireClient().rpc('get_collection_counts');
    if (signal) query = query.abortSignal(signal);
    const { data, error } = await query;
    if (!this.active(owner, revision)) return { favorites: 0, pending: 0 };
    if (error) throw error;
    const row = data?.[0];
    if (!row) throw new Error('No se pudieron cargar los contadores de tu colección.');
    return { favorites: Number(row.favorites), pending: Number(row.pending) };
  }

  async load(force = false): Promise<void> {
    const owner = this.syncOwner(); if (!owner) return;
    if (this.loading) return this.loading;
    if (this.preferencesReady && !force) return;
    const revision = this.revision;
    const request = this.read(owner, revision).finally(() => { if (this.loading === request) this.loading = undefined; });
    this.loading = request; return request;
  }
  private async read(owner: string, revision: number): Promise<void> {
    const client = this.supabase.requireClient();
    await this.loadProfile();
    if (!this.active(owner, revision)) return;
    const rows: RecipePreference[] = [];
    for (;;) {
      const { data, error } = await client.from('recipe_preferences').select('recipe_id,favorite,to_cook,rating').eq('owner_id', owner).order('recipe_id').range(rows.length, rows.length + 199);
      if (!this.active(owner, revision)) return;
      if (error) throw error;
      rows.push(...(data ?? [])); if (!data?.length) break;
    }
    if (this.active(owner, revision)) { this.preferences.set(rows); this.preferencesReady = true; }
  }
  async loadProfile(force = false): Promise<void> {
    const owner = this.syncOwner(), revision = this.revision;
    if (!owner) return;
    if (this.profileRequest) return this.profileRequest;
    if (this.profile() && !force) return;
    const request = (async () => {
      const { data, error } = await this.supabase.requireClient().rpc('ensure_profile');
      if (!this.active(owner, revision)) return;
      if (error) throw error;
      const profile = data as UserProfile | null;
      if (!profile || profile.id !== owner || typeof profile.displayName !== 'string' || typeof profile.username !== 'string'
        || !['admin', 'member'].includes(profile.role)) throw new Error('No se pudo interpretar el perfil. Inténtalo de nuevo.');
      this.profile.set(profile);
    })().finally(() => { if (this.profileRequest === request) this.profileRequest = undefined; });
    this.profileRequest = request; return request;
  }
  async setPreference(id: string, changes: Partial<Omit<RecipePreference, 'recipe_id'>>, recipeName = ''): Promise<void> {
    const owner = this.syncOwner(), revision = this.revision;
    if (!owner || this.busy()) return;
    await this.loadPreferences([id]); if (!this.active(owner, revision) || this.busy()) return;
    const previous = this.preference(id), wasPending = previous.to_cook;
    this.busy.set(true);
    try {
      const { error } = await this.supabase.requireClient().rpc('set_recipe_preferences', { p_recipe_id: id, p_changes: changes });
      if (error) throw error;
      if (this.active(owner, revision)) {
        this.preferenceWrites.set(id, (this.preferenceWrites.get(id) ?? 0) + 1);
        this.preferenceExpiry.set(id, Date.now() + 60_000);
        this.preferences.update(rows => [...rows.filter(row => row.recipe_id !== id), { ...this.preference(id), ...changes }]);
        if (changes.to_cook === false && wasPending) this.ratingPromptState.set({ recipeId: id, recipeName, ownerId: owner });
        else if (changes.to_cook === true && this.ratingPrompt()?.recipeId === id) this.ratingPromptState.set(null);
        const addedTo: string[] = [];
        if (changes.favorite === true && !previous.favorite) addedTo.push('favoritos');
        if (changes.to_cook === true && !wasPending) addedTo.push('pendientes');
        if (addedTo.length) this.notifications.success(`Receta añadida a ${addedTo.join(' y ')} correctamente.`);
      }
    } finally { if (this.active(owner, revision)) this.busy.set(false); }
  }
  dismissRatingPrompt(prompt: RecipeRatingPrompt): void {
    if (this.ratingPrompt() === prompt) this.ratingPromptState.set(null);
  }
  async saveProfile(name: string, handle: string): Promise<void> {
    const username = handle.trim().replace(/^@/, '').toLowerCase();
    if (!/^[a-z0-9_]{3,40}$/.test(username)) throw new Error('El usuario debe tener entre 3 y 40 letras, números o guiones bajos.');
    await this.updateProfile({ display_name: this.validName(name), username });
  }
  private validName(name: string): string {
    const value = name.trim();
    if (!value || value.length > 80) throw new Error('Indica un nombre de hasta 80 caracteres.');
    return value;
  }
  private async updateProfile(changes: { display_name: string; username: string }): Promise<void> {
    const owner = this.syncOwner(), revision = this.revision; if (!owner) throw new Error('Inicia sesión.');
    await this.loadProfile();
    if (!this.active(owner, revision)) throw new Error('La sesión ha cambiado.');
    const { error } = await this.supabase.requireClient().from('profiles').update(changes).eq('id', owner);
    if (error?.code === '23505') throw new Error('Ese nombre de usuario ya está en uso. Elige otro.');
    if (error?.code === 'PGRST204' || error?.code === '42703') throw new Error('Aplica 20261211000400_profile_usernames_users.sql para guardar el nombre de usuario.');
    if (error) throw error;
    if (this.active(owner, revision)) this.profile.update(profile => profile ? { ...profile, displayName: changes.display_name, username: changes.username, needsUsername: false } : profile);
  }
  async comments(recipeId?: string, own = false, offset = 0): Promise<Contribution[]> {
    const owner = this.syncOwner(), revision = this.revision;
    const select = own ? PROFILE_CONTRIBUTION_SELECT : CONTRIBUTION_SELECT;
    let query = this.supabase.requireClient().from('recipe_comments').select(select);
    if (recipeId) query = query.eq('recipe_id', recipeId);
    if (own) { const owner = this.syncOwner(); if (!owner) return []; query = query.eq('owner_id', owner); }
    const { data, error } = await query.order('created_at', { ascending: false }).order('id').range(offset, offset + 49).returns<Contribution[]>();
    if (own && (!owner || !this.active(owner, revision))) return [];
    if (error) throw error; return data ?? [];
  }

  async ratings(offset = 0, sort: ProfileRatingsSort = 'recent'): Promise<ProfileRating[]> {
    const owner = this.syncOwner(), revision = this.revision;
    if (!owner) return [];
    let query = this.supabase.requireClient().from('recipe_preferences')
      .select('recipe_id,rating,recipes!recipe_preferences_recipe_id_fkey!inner(name)')
      .eq('owner_id', owner).not('rating', 'is', null);
    if (sort === 'rating') query = query.order('rating', { ascending: false });
    const { data, error } = await query.order('updated_at', { ascending: false })
      .order('recipe_id').range(offset, offset + 49).returns<ProfileRating[]>();
    if (!this.active(owner, revision)) return [];
    if (error) throw error;
    return data ?? [];
  }

  async adminProfile(id: string): Promise<ProfileIdentity | null> {
    const owner = this.syncOwner(), revision = this.revision;
    if (!owner || !this.auth.canEdit()) throw new Error('Solo los administradores pueden consultar otros perfiles.');
    await this.auth.requireEditor();
    if (!this.active(owner, revision) || !this.auth.canEdit()) return null;
    const { data, error } = await this.supabase.requireClient().from('profiles')
      .select('id,display_name,username').eq('id', id).maybeSingle();
    if (!this.active(owner, revision) || !this.auth.canEdit()) return null;
    if (error) throw error;
    const row = data as { id: string; display_name: string; username: string } | null;
    if (!row) return null;
    const { data: role, error: roleError } = await this.supabase.requireClient().rpc('admin_profiles')
      .eq('id', id).returns<{ id: string; role: ProfileIdentity['role'] }[]>().maybeSingle();
    if (!this.active(owner, revision) || !this.auth.canEdit()) return null;
    if (roleError) throw roleError;
    if (!role || role.id !== id || !['admin', 'member'].includes(role.role)) throw new Error('No se pudo interpretar el rol del perfil.');
    return { id: row.id, displayName: row.display_name, username: row.username, role: role.role };
  }

  async adminComments(id: string, offset = 0): Promise<Contribution[]> {
    const owner = this.syncOwner(), revision = this.revision;
    if (!owner || !this.auth.canEdit()) throw new Error('Solo los administradores pueden consultar otros perfiles.');
    await this.auth.requireEditor();
    if (!this.active(owner, revision) || !this.auth.canEdit()) return [];
    const { data, error } = await this.supabase.requireClient().from('recipe_comments')
      .select(PROFILE_CONTRIBUTION_SELECT).eq('owner_id', id)
      .order('created_at', { ascending: false }).order('id').range(offset, offset + 49).returns<Contribution[]>();
    if (!this.active(owner, revision) || !this.auth.canEdit()) return [];
    if (error) throw error;
    return data ?? [];
  }
  async ownComment(recipeId: string): Promise<Contribution | null> {
    const owner = this.syncOwner(), revision = this.revision;
    if (!owner) return null;
    const { data, error } = await this.supabase.requireClient().from('recipe_comments').select(CONTRIBUTION_SELECT)
      .eq('owner_id', owner).eq('recipe_id', recipeId).order('created_at', { ascending: false }).order('id').limit(1).maybeSingle();
    if (!this.active(owner, revision)) return null;
    if (error) throw error;
    return data as unknown as Contribution | null;
  }
  async saveComment(recipeId: string, body: string, id?: string): Promise<void> {
    const owner = this.syncOwner(), revision = this.revision; if (!owner) throw new Error('Inicia sesión.');
    await this.loadProfile(); if (!this.active(owner, revision)) throw new Error('La sesión ha cambiado.');
    const text = body.trim(); if (!text || text.length > 20000) throw new Error('Escribe una aportación de hasta 20000 caracteres.');
    const { error } = await this.supabase.requireClient().rpc('save_recipe_comment', { p_recipe_id: recipeId, p_body: text, p_id: id ?? null });
    if (error) throw error;
  }
  async deleteComment(id: string): Promise<void> {
    const { error } = await this.supabase.requireClient().from('recipe_comments').delete().eq('id', id);
    if (error) throw error;
  }
}
