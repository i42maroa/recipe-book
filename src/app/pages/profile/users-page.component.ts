import { Component, DestroyRef, effect, inject, signal, untracked } from '@angular/core';
import { FormControl, ReactiveFormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { AuthService } from '../../services/auth.service';
import { SupabaseService } from '../../services/supabase.service';

interface DirectoryUser { id: string; display_name: string; username: string; email: string | null; role: 'admin' | 'member' }

@Component({ selector: 'app-users-page', standalone: true, imports: [ReactiveFormsModule, RouterLink],
  templateUrl: './users-page.component.html', styleUrl: './profile-page.component.css' })
export class UsersPageComponent {
  readonly auth = inject(AuthService);
  private readonly supabase = inject(SupabaseService);
  private readonly router = inject(Router);
  private readonly destroy = inject(DestroyRef);
  private revision = 0;
  private scope = '';
  private term = '';
  readonly search = new FormControl('', { nonNullable: true });
  readonly users = signal<DirectoryUser[]>([]);
  readonly loading = signal(false);
  readonly busy = signal(false);
  readonly more = signal(false);
  readonly error = signal('');

  constructor() {
    effect(() => {
      const owner = this.auth.user()?.id, admin = this.auth.canEdit();
      const scope = (owner ?? '') + ':' + admin;
      if (scope === this.scope) return;
      this.scope = scope;
      this.revision++; this.users.set([]); this.loading.set(false); this.busy.set(false); this.more.set(false); this.error.set(''); this.search.reset(); this.term = '';
      untracked(() => { if (owner && admin) void this.load(); else void this.router.navigate(['/recipes']); });
    });
  }

  async load(append = false): Promise<void> {
    if (this.loading() || this.busy() || !this.auth.canEdit()) return;
    const owner = this.auth.user()?.id, revision = ++this.revision;
    if (!append) { this.term = this.search.value.trim().replace(/^@/, ''); this.users.set([]); this.more.set(false); }
    this.loading.set(true); this.error.set('');
    try {
      await this.auth.requireEditor();
      if (!this.active(owner, revision)) return;
      const { data, error } = await this.supabase.requireClient().rpc('admin_users', {
        p_search: this.term, p_offset: append ? this.users().length : 0, p_limit: 50,
      });
      if (error) throw error;
      if (!this.active(owner, revision)) return;
      if (!Array.isArray(data)) throw new Error('No se pudo interpretar el listado de usuarios.');
      const rows = data as DirectoryUser[];
      this.users.update(current => append ? [...current, ...rows] : rows); this.more.set(rows.length === 50);
    } catch (error) {
      if (this.active(owner, revision)) this.error.set((error as { code?: string })?.code === 'PGRST202'
        ? 'Aplica la migración 20261211000400_profile_usernames_users.sql para consultar los usuarios.'
        : (error as { message?: string })?.message || 'No se pudieron cargar los usuarios.');
    } finally { if (this.active(owner, revision)) this.loading.set(false); }
  }

  async role(id: string, admin: boolean): Promise<void> {
    if (this.loading() || this.busy() || !this.auth.canEdit()) return;
    const owner = this.auth.user()?.id, revision = this.revision;
    this.busy.set(true); this.error.set('');
    try {
      await this.auth.requireEditor(); if (!this.active(owner, revision)) return;
      const { error } = await this.supabase.requireClient().rpc('admin_set_role', { p_id: id, p_admin: admin });
      if (error) throw error;
      if (!this.active(owner, revision)) return;
      await this.auth.refreshPermission();
      if (this.active(owner, revision)) this.users.update(rows => rows.map(row => row.id === id ? { ...row, role: admin ? 'admin' : 'member' } : row));
    } catch (error) { if (this.active(owner, revision)) this.error.set((error as { message?: string })?.message || 'No se pudo cambiar el rol.'); }
    finally { if (this.active(owner, revision)) this.busy.set(false); }
  }

  private active(owner: string | undefined, revision: number): boolean {
    return !this.destroy.destroyed && !!owner && owner === this.auth.user()?.id && this.auth.canEdit() && revision === this.revision;
  }
}
