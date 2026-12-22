import { LoadingService } from './loading.service';
import { RecipeCard } from '../models/recipe-card.model';
import { AuthService } from './auth.service';
import { Injectable, effect, inject, signal } from '@angular/core';
import { BehaviorSubject } from 'rxjs';
import { MealType, Recipe, RecipeDifficulty, RecipeIngredientUsage } from '../models/recipe.model';
import { NotificationService } from './notification.service';
import { SupabaseService } from './supabase.service';
import { RecipePhotoChanges, RecipePhotoService } from './recipe-photo.service';
import { CacheService } from './cache.service';
import { environment } from '../../environments/environment';
import { MIN_SEARCH_LENGTH } from '../utils/search.utils';
import { RecipeTimeFilter, RECIPE_TIME_FILTER_MAX_MINUTES } from '../utils/recipe-filters.utils';
import { RecipeCardRow, RecipeRow } from '../models/database.model';
import { mapIngredientAmounts } from '../utils/ingredient-amount.utils';
import { mapRecipeIngredientRoles } from '../utils/recipe-ingredients.utils';
import { mapRecipeAlternatives } from '../utils/recipe-alternatives.utils';
import { missingRecipeAlternatives, missingRecipeTools } from '../utils/recipe-schema.utils';

const ALTERNATIVE_SELECT = 'recipe_ingredient_alternatives!recipe_ingredient_alternatives_recipe_id_fkey(ingredient_id,alternative_ingredient_id,position,amount_kind,amount_value,amount_unit,amount_base_unit,amount_unit_quantity,ingredients!recipe_ingredient_alternatives_alternative_ingredient_id_fkey(name))';
const RECIPE_BASE_SELECT = '*, recipe_ingredients!recipe_ingredients_recipe_id_fkey(ingredient_id,role,amount_kind,amount_value,amount_unit,amount_base_unit,amount_unit_quantity), recipe_steps(*), recipe_cuisine_types(cuisine_types(name)), recipe_photos(id,storage_path,thumbnail_storage_path,position,alt_text)';
const RECIPE_SELECT = `${RECIPE_BASE_SELECT},${ALTERNATIVE_SELECT}`;
const RECIPE_CARD_BASE_SELECT = 'id,name,minutes,servings,pending,status,rating_count,meal_types,rating,fitness,difficulty,recipe_ingredients!recipe_ingredients_recipe_id_fkey(count),recipe_cuisine_types(cuisine_types(name)),recipe_photos(id,storage_path,thumbnail_storage_path,position,alt_text)';
const RECIPE_CARD_INGREDIENT_SELECT = 'matched_ingredients:recipe_ingredients!recipe_ingredients_recipe_id_fkey(ingredient_id,ingredients!recipe_ingredients_ingredient_id_fkey(name))';
const RECIPE_CARD_ALTERNATIVE_SELECT = 'recipe_ingredient_alternatives!recipe_ingredient_alternatives_recipe_id_fkey(alternative_ingredient_id,ingredients!recipe_ingredient_alternatives_alternative_ingredient_id_fkey(name))';
const RECIPE_CARD_ALTERNATIVE_COUNT_SELECT = 'alternative_count:recipe_ingredient_alternatives!recipe_ingredient_alternatives_recipe_id_fkey(count)';
export interface RecipeFilters {
  search: string;
  pending: string;
  sort: string;
  mealType: MealType | '' | MealType[];
  difficulty: RecipeDifficulty | '';
  time?: RecipeTimeFilter;
  ingredientIds?: string[];
}
export interface RecipeBatch {
  items: RecipeCard[];
  offset: number;
  total: number;
}

interface RecipeStats { total: number; pending: number; draft: number; done: number }

export class RecipeSaveError extends Error {
  constructor(message: string, readonly recipeId: string) { super(message); }
}

@Injectable({ providedIn: 'root' })
export class RecipeService {
  private readonly loading = inject(LoadingService);
  private readonly auth = inject(AuthService);
  private readonly cacheStore = inject(CacheService);
  readonly pageSize = 20;
  readonly alternativesAvailable = signal(true);
  private alternativesChecked = false;
  readonly toolsAvailable = signal(true);
  private toolsChecked = false;
  private readonly recipesSubject = new BehaviorSubject<Recipe[]>([]);
  readonly recipes$ = this.recipesSubject.asObservable();
  private readonly statsSubject = new BehaviorSubject<RecipeStats>({ total: 0, pending: 0, draft: 0, done: 0 });
  readonly stats$ = this.statsSubject.asObservable();
  private readonly changesSubject = new BehaviorSubject(0);
  readonly changes$ = this.changesSubject.asObservable();
  private readonly detailRequests = new Map<string, { generation: number; promise: Promise<Recipe | null> }>();
  private readonly detailGenerations = new Map<string, number>();
  private readonly removedIds = new Set<string>();
  private statsGeneration = 0;
  private statsRequest: { generation: number; promise: Promise<void> } | null = null;
  private readonly batchTotals = new Map<string, { total: number; expires: number; revision: number }>();
  private get statsKey(): string { return 'recipe-stats:v3:' + environment.supabaseUrl + ':' + this.audience(); }

  constructor(private readonly supabase: SupabaseService, private readonly notifications: NotificationService, private readonly photoService: RecipePhotoService) {
    let previousAudience = this.audience();
    effect(() => {
      const audience = this.audience();
      if (audience === previousAudience) return;
      previousAudience = audience;
      this.detailGenerations.clear(); this.detailRequests.clear(); this.recipesSubject.next([]);
      this.statsGeneration++; this.statsRequest = null; this.statsSubject.next({ total: 0, pending: 0, draft: 0, done: 0 });
      this.changesSubject.next(this.changesSubject.value + 1);
    });
    if (!supabase.configured) this.notifications.error('Falta configurar la conexión con Supabase.');
  }

  async loadStats(): Promise<void> {
    const cached = this.cacheStore.get<RecipeStats>(this.statsKey);
    if (cached) { this.statsSubject.next(cached); return; }
    const generation = this.statsGeneration;
    if (this.statsRequest?.generation === generation) return this.statsRequest.promise;
    const promise = this.loading.run(() => this.fetchStats(generation), 'recipe-stats');
    this.statsRequest = { generation, promise };
    try { await promise; }
    finally { if (this.statsRequest?.promise === promise) this.statsRequest = null; }
  }

  private async fetchStats(generation: number): Promise<void> {
    const { data, error } = await this.supabase.requireClient().rpc('get_recipe_stats');
    if (generation !== this.statsGeneration) return this.loadStats();
    if (error) throw error;
    const row = (data as RecipeStats[] | null)?.[0];
    if (!row) throw new Error('No se pudieron obtener los contadores de recetas.');
    if (row.draft == null || row.done == null) {
      throw new Error('Aplica 20261211000300_recipe_status_stats.sql en Supabase para obtener los contadores por estado.');
    }
    const stats = { total: Number(row.total), pending: Number(row.pending), draft: Number(row.draft), done: Number(row.done) };
    this.statsSubject.next(stats);
    this.cacheStore.set(this.statsKey, stats, environment.recipeStatsCacheTtlMs);
  }

  private invalidateStats(): void {
    this.statsGeneration++;
    this.cacheStore.remove(this.statsKey);
  }

  private async refreshChangedStats(): Promise<void> {
    try { await this.loadStats(); }
    catch { this.notifications.error('El cambio se ha guardado, pero no se pudieron actualizar los contadores.'); }
  }

  async getBatch(filters: RecipeFilters, offset = 0, limit = this.pageSize, signal?: AbortSignal): Promise<RecipeBatch> {
    const audience = this.audience();
    const client = this.supabase.requireClient();
    const from = Math.max(0, Math.floor(offset));
    const batchSize = Math.max(1, Math.floor(limit));
    const ingredientIds = [...new Set(filters.ingredientIds ?? [])];
    const mealTypes = [...new Set(Array.isArray(filters.mealType) ? filters.mealType : filters.mealType ? [filters.mealType] : [])].sort();
    const revision = this.changesSubject.value;
    const countKey = JSON.stringify([audience, filters.search.trim(), filters.pending, filters.sort, mealTypes,
      filters.difficulty, filters.time ?? '', [...ingredientIds].sort()]);
    const cachedTotal = this.batchTotals.get(countKey);
    const knownTotal = from > 0 && cachedTotal && cachedTotal.revision === revision && cachedTotal.expires > Date.now() ? cachedTotal.total : undefined;
    const countOptions = knownTotal === undefined ? { count: 'exact' as const } : undefined;
    const withAlternatives = this.alternativesAvailable(), withTools = this.toolsAvailable();
    const selection = this.cardSelection(ingredientIds.length > 0, withAlternatives, withTools);
    let query = ingredientIds.length
      ? client.rpc('search_recipes_filtered', { p_ingredient_ids: ingredientIds, p_sort: filters.sort,
        p_search: filters.search.trim().length >= MIN_SEARCH_LENGTH ? filters.search.trim() : '',
        p_status: !this.auth.canEdit() ? 'published' : filters.pending === 'all' ? null : filters.pending === 'pending' ? 'testing' : filters.pending === 'done' ? 'published' : 'draft',
        // Deployed RPCs use strict time ranges; apply the inclusive limit below before counting and pagination.
        p_meal_type: mealTypes.length === 1 ? mealTypes[0] : null, p_difficulty: filters.difficulty || null, p_time: '',
      }, countOptions).returns<RecipeCardRow[]>()
        .select(selection)
      : client.from('recipes').select(selection, countOptions);
    const search = filters.search.trim();
    if (search.length >= MIN_SEARCH_LENGTH) {
      const pattern = `%${search.replace(/[\\%_]/g, '\\$&')}%`;
      query = query.ilike('name', pattern);
    }
    if (!this.auth.canEdit()) query = query.eq('status', 'published');
    else if (filters.pending !== 'all') query = query.eq('status', filters.pending === 'pending' ? 'testing' : filters.pending === 'done' ? 'published' : 'draft');
    if (mealTypes.length === 1) query = query.contains('meal_types', mealTypes);
    else if (mealTypes.length > 1) query = query.overlaps('meal_types', mealTypes);
    if (filters.difficulty) query = query.eq('difficulty', filters.difficulty);
    if (filters.time) query = query.lte('minutes', RECIPE_TIME_FILTER_MAX_MINUTES[filters.time]);
    if (!ingredientIds.length) {
      switch (filters.sort) {
        case 'name': query = query.order('name'); break;
        case 'rating': query = query.order('rating', { ascending: false, nullsFirst: false }); break;
        case 'time': query = query.order('minutes', { ascending: true, nullsFirst: false }); break;
        default: query = query.order('created_at', { ascending: false });
      }
      query = query.order('id');
    }
    if (signal) query = query.abortSignal(signal);
    const { data, count, error } = await query.range(from, from + batchSize - 1).returns<RecipeCardRow[]>();
    if (error) {
      if (withTools && missingRecipeTools(error)) {
        this.toolsChecked = true; this.toolsAvailable.set(false);
        return this.getBatch(filters, from, batchSize, signal);
      }
      if (withAlternatives && missingRecipeAlternatives(error)) {
        this.alternativesChecked = true;
        this.alternativesAvailable.set(false);
        return this.getBatch(filters, from, batchSize, signal);
      }
      // Recipes may have been deleted since the previous batch was loaded.
      if (from > 0 && error.code === 'PGRST103') {
        const first = await this.getBatch(filters, 0, 1, signal);
        return { items: [], total: first.total, offset: from };
      }
      throw error;
    }
    let total = count ?? knownTotal ?? 0;
    if (knownTotal !== undefined && !data?.length) total = (await this.getBatch(filters, 0, 1, signal)).total;
    if (audience === this.audience() && revision === this.changesSubject.value) {
      this.batchTotals.set(countKey, { total, revision, expires: Date.now() + 300_000 });
      while (this.batchTotals.size > 30) this.batchTotals.delete(this.batchTotals.keys().next().value!);
    }
    if (withAlternatives) this.alternativesChecked = true;
    if (withTools) this.toolsChecked = true;
    if (data && !Array.isArray(data)) throw new Error('La consulta de recetas no devolvió una lista.');
    const items = this.mapCardRows(data ?? [], ingredientIds);
    await this.authorizePhotos(items, true);
    signal?.throwIfAborted();
    if (audience !== this.audience()) throw new Error('La sesión ha cambiado.');
    return { items, total, offset: from };
  }

  async getCollectionBatch(list: 'favorites' | 'pending', sort: string, offset = 0, signal?: AbortSignal, knownTotal?: number): Promise<RecipeBatch> {
    const owner = this.auth.user()?.id;
    if (!owner) throw new Error('Inicia sesión para consultar tu colección.');
    let query = this.supabase.requireClient().rpc('get_collection_recipes', { p_list: list, p_sort: sort },
      knownTotal === undefined ? { count: 'exact' } : undefined)
      .select(this.cardSelection(false, this.alternativesAvailable(), this.toolsAvailable()) + ',created_at');
    if (signal) query = query.abortSignal(signal);
    const { data, error, count } = await query.range(offset, offset + 19).returns<RecipeCardRow[]>();
    if (error?.code === 'PGRST103' && offset > 0) {
      const first = await this.getCollectionBatch(list, sort, 0, signal);
      return { items: [], offset, total: first.total };
    }
    if (error) throw error;
    const items = this.mapCardRows(data ?? []);
    await this.authorizePhotos(items, true);
    signal?.throwIfAborted();
    if (owner !== this.auth.user()?.id) throw new Error('La sesión ha cambiado.');
    const total = count ?? (items.length ? knownTotal ?? items.length : Math.min(knownTotal ?? 0, offset));
    return { items, offset, total };
  }

  async getCardsByIds(ids: string[], signal?: AbortSignal): Promise<RecipeCard[]> {
    const audience = this.audience();
    const uniqueIds = [...new Set(ids)];
    const cards: RecipeCard[] = [];
    for (let offset = 0; offset < uniqueIds.length; offset += 100) {
      signal?.throwIfAborted();
      const withAlternatives = this.alternativesAvailable();
      const withTools = this.toolsAvailable();
      let query = this.supabase.requireClient().from('recipes').select(this.cardSelection(false, withAlternatives, withTools) + ',created_at')
        .in('id', uniqueIds.slice(offset, offset + 100));
      if (signal) query = query.abortSignal(signal);
      const { data, error } = await query.returns<RecipeCardRow[]>();
      if (error && withTools && missingRecipeTools(error)) {
        this.toolsChecked = true; this.toolsAvailable.set(false);
        return this.getCardsByIds(ids, signal);
      }
      if (error && withAlternatives && missingRecipeAlternatives(error)) {
        this.alternativesChecked = true;
        this.alternativesAvailable.set(false);
        return this.getCardsByIds(ids, signal);
      }
      if (error) throw error;
      if (withAlternatives) this.alternativesChecked = true;
      if (withTools) this.toolsChecked = true;
      const batch = this.mapCardRows(data ?? []);
      await this.authorizePhotos(batch, true);
      signal?.throwIfAborted();
      if (audience !== this.audience()) throw new Error('La sesión ha cambiado.');
      cards.push(...batch);
    }
    return cards;
  }

  async loadRecipe(id: string): Promise<Recipe | null> {
    const cached = this.cacheStore.get<Recipe>(this.detailKey(id));
    if (cached) { this.cache([cached], false); return cached; }
    return this.fetchRecipe(id);
  }

  private audience(): string { return this.auth.canEdit() ? this.auth.user()?.id ?? 'public' : 'public'; }
  private detailKey(id: string): string { return 'recipe-detail:v2:' + environment.supabaseUrl + ':' + this.audience() + ':' + id; }

  private invalidateDetail(id: string): void {
    this.detailGenerations.set(id, (this.detailGenerations.get(id) ?? 0) + 1);
    this.cacheStore.remove(this.detailKey(id));
  }

  private async fetchRecipe(id: string): Promise<Recipe | null> {
    const generation = this.detailGenerations.get(id) ?? 0;
    const existing = this.detailRequests.get(id);
    if (existing?.generation === generation) return existing.promise;
    const promise = this.loading.run(() => this.fetchRecipeFromServer(id, generation), `recipe-detail:${id}`);
    this.detailRequests.set(id, { generation, promise });
    try { return await promise; }
    finally { if (this.detailRequests.get(id)?.promise === promise) this.detailRequests.delete(id); }
  }

  private async fetchRecipeFromServer(id: string, generation: number): Promise<Recipe | null> {
    const audience = this.audience();
    const withAlternatives = this.alternativesAvailable();
    const { data, error } = await this.supabase.requireClient().from('recipes').select(withAlternatives ? RECIPE_SELECT : RECIPE_BASE_SELECT).eq('id', id).returns<RecipeRow[]>().maybeSingle();
    if (error && withAlternatives && missingRecipeAlternatives(error)) {
      this.alternativesChecked = true;
      this.alternativesAvailable.set(false);
      return this.fetchRecipeFromServer(id, generation);
    }
    if (audience !== this.audience()) return null;
    if (!error && withAlternatives) this.alternativesChecked = true;
    if (!error && data) { this.toolsChecked = true; this.toolsAvailable.set(Object.hasOwn(data, 'tools')); }
    if (generation !== (this.detailGenerations.get(id) ?? 0)) return this.removedIds.has(id) ? null : this.loadRecipe(id);
    if (error) throw error;
    const recipe = data ? this.mapRows([data])[0] : null;
    if (recipe) await this.authorizePhotos([recipe]);
    if (audience !== this.audience()) return null;
    if (recipe) { this.removedIds.delete(id); this.cache([recipe]); }
    else {
      this.cacheStore.remove(this.detailKey(id));
      this.recipesSubject.next(this.recipesSubject.value.filter((item) => item.id !== id));
    }
    return recipe;
  }

  async getForIngredient(id: string): Promise<RecipeIngredientUsage[]> {
    const ingredientId = id.toLowerCase(); const result: RecipeIngredientUsage[] = [];
    let offset = 0; let total: number | null = null;
    for (;;) {
      const { data, count, error } = await this.supabase.requireClient().from('recipes')
        .select('id,name,meal_types,recipe_ingredients!recipe_ingredients_recipe_id_fkey!inner(ingredient_id,amount_kind,amount_value,amount_unit,amount_base_unit,amount_unit_quantity)', offset === 0 ? { count: 'exact' } : undefined)
        .eq('recipe_ingredients.ingredient_id', ingredientId).order('name').order('id').range(offset, offset + 199)
        .returns<Pick<RecipeRow, 'id' | 'name' | 'meal_types' | 'recipe_ingredients'>[]>();
      if (error) throw error;
      if (offset === 0) total = count ?? null;
      const rows = data ?? [];
      result.push(...rows.map(row => ({ id: row.id, name: row.name,
        mealTypes: row.meal_types ?? [],
        ingredientAmount: mapIngredientAmounts(row.recipe_ingredients, entry => entry.ingredient_id.toLowerCase())[ingredientId] ?? null,
      })));
      offset += rows.length;
      if (!rows.length && total !== null && offset < total) throw new Error('Las recetas relacionadas han cambiado durante la consulta. Reintenta.');
      if (!rows.length || (total !== null && offset >= total)) return result;
    }
  }

  private cache(recipes: Recipe[], persist = true): void {
    const cache = new Map(this.recipesSubject.value.map((recipe) => [recipe.id, recipe]));
    for (const recipe of recipes) {
      cache.delete(recipe.id);
      cache.set(recipe.id, recipe);
      if (persist) this.cacheStore.set(this.detailKey(recipe.id), recipe, environment.recipeDetailCacheTtlMs);
    }
    while (cache.size > 40) cache.delete(cache.keys().next().value!);
    this.recipesSubject.next([...cache.values()]);
  }

  private cardSelection(ingredientSearch: boolean, alternatives: boolean, tools: boolean): string {
    return [RECIPE_CARD_BASE_SELECT,
      ...(ingredientSearch ? [RECIPE_CARD_INGREDIENT_SELECT] : []),
      ...(alternatives ? [ingredientSearch ? RECIPE_CARD_ALTERNATIVE_SELECT : RECIPE_CARD_ALTERNATIVE_COUNT_SELECT] : []),
      ...(tools ? ['tools'] : []),
    ].join(',');
  }

  private mapCardRows(rows: RecipeCardRow[], ingredientIds: string[] = []): RecipeCard[] {
    const selectedIds = new Set(ingredientIds.map(id => id.toLowerCase()));
    return rows.map((row) => ({
      ...this.mapSummary(row),
      ingredientCount: row.recipe_ingredients?.[0]?.count ?? 0,
      ...(row.created_at ? { createdAt: row.created_at } : {}),
      hasAlternatives: (row.alternative_count?.[0]?.count ?? row.recipe_ingredient_alternatives?.length ?? 0) > 0,
      matchedIngredients: selectedIds.size ? [...(row.matched_ingredients ?? []), ...(row.recipe_ingredient_alternatives ?? []).map(item => ({ ingredient_id: item.alternative_ingredient_id, ingredients: item.ingredients }))].flatMap(item =>
        item.ingredients && selectedIds.has(item.ingredient_id.toLowerCase())
          ? [{ id: item.ingredient_id, name: item.ingredients.name }] : []) : [],
    }));
  }

  private mapRows(rows: RecipeRow[]): Recipe[] {
    return rows.map((row) => ({
      ...this.mapSummary(row),
      sourceUrl: row.source_url ?? '', annotations: row.annotations ?? '',
      steps: [...(row.recipe_steps ?? [])].sort((a, b) => a.position - b.position).map((step) => step.description),
      ...(row.recipe_steps?.some(step => step.title !== undefined) ? { stepDetails: [...row.recipe_steps].sort((a, b) => a.position - b.position).map(step => ({ title: step.title ?? '', minutes: step.minutes ?? null })) } : {}),
      ingredientIds: (row.recipe_ingredients ?? []).map((item) => item.ingredient_id),
      ingredientAmounts: mapIngredientAmounts(row.recipe_ingredients ?? [], (item) => item.ingredient_id),
      ingredientRoles: mapRecipeIngredientRoles(row.recipe_ingredients ?? []),
      ingredientAlternatives: mapRecipeAlternatives(row.recipe_ingredient_alternatives ?? []),
    }));
  }

  private mapSummary(row: Omit<RecipeCardRow, 'recipe_ingredients'>) {
    return {
      id: row.id, name: row.name, minutes: row.minutes, servings: row.servings,
      pending: row.pending, status: row.status, ratingCount: row.rating_count ?? 0, version: row.updated_at, mealTypes: row.meal_types ?? [], rating: row.rating,
      fitness: row.fitness, difficulty: row.difficulty ?? undefined,
      cuisineTypes: (row.recipe_cuisine_types ?? []).flatMap(item => item.cuisine_types ? [item.cuisine_types.name] : []),
      tools: [...(row.tools ?? [])],
      photos: [...(row.recipe_photos ?? [])].sort((a, b) => a.position - b.position).map((photo) => ({
        id: photo.id, storagePath: photo.storage_path, thumbnailStoragePath: photo.thumbnail_storage_path ?? undefined,
        url: '', position: photo.position, altText: photo.alt_text,
      })),
    };
  }

  private async authorizePhotos(recipes: { photos?: import('../models/recipe.model').RecipePhoto[] }[], thumbnails = false): Promise<void> {
    const pathFor = (photo: import('../models/recipe.model').RecipePhoto) => thumbnails ? photo.thumbnailStoragePath ?? photo.storagePath : photo.storagePath;
    const paths = recipes.flatMap(recipe => (recipe.photos ?? []).map(pathFor));
    if (!paths.length) return;
    const urls = await this.photoService.signedUrls(paths);
    for (const recipe of recipes) for (const photo of recipe.photos ?? []) {
      photo.url = urls.get(pathFor(photo)) ?? '';
    }
  }

  async refresh(id: string): Promise<void> {
    this.invalidateDetail(id); await this.fetchRecipe(id);
    this.changesSubject.next(this.changesSubject.value + 1);
  }

  async create(recipe: Omit<Recipe, 'id'>, photos?: RecipePhotoChanges): Promise<string> { return this.loading.run(() => this.save(null, recipe, photos), 'recipe-save'); }
  async update(id: string, recipe: Omit<Recipe, 'id'>, photos?: RecipePhotoChanges): Promise<string> { return this.loading.run(() => this.save(id, recipe, photos), 'recipe-save'); }

  async updateSection(original: Recipe, changes: Partial<Omit<Recipe, 'id' | 'status' | 'pending' | 'photos' | 'version'>>): Promise<string> {
    await this.auth.requireEditor();
    this.invalidateDetail(original.id);
    const current = await this.fetchRecipe(original.id);
    if (!current) throw new Error('La receta ya no existe.');
    if (original.version && current.version !== original.version) throw new Error('La receta ha cambiado. Cierra el formulario y vuelve a abrirlo antes de guardar.');
    const updated = { ...current, ...changes };
    const incomplete = (recipe: Recipe): boolean => !recipe.ingredientIds.length || !recipe.steps.some(step => step.trim()) || !recipe.servings;
    // Older testing recipes can be incomplete. Section edits must remain saveable
    // while their content is filled in; complete testing recipes keep validation.
    if (current.status === 'testing' && incomplete(current) && incomplete(updated)) {
      updated.status = 'draft'; updated.pending = true;
    }
    return this.update(current.id, updated);
  }

  async updatePhotos(recipe: Recipe, photos: RecipePhotoChanges): Promise<void> {
    await this.loading.run(async () => {
      await this.auth.requireEditor();
      let refreshFailed = false;
      try { await this.photoService.sync(recipe.id, photos.retainedPhotos, photos.files, recipe.name, photos.originalPhotos); }
      finally {
        this.invalidateDetail(recipe.id);
        try { await this.fetchRecipe(recipe.id); } catch { refreshFailed = true; }
        this.changesSubject.next(this.changesSubject.value + 1);
      }
      if (refreshFailed) throw new RecipeSaveError('Las fotos están guardadas, pero no se pudo recargar la receta.', recipe.id);
    }, 'recipe-save');
  }

  async advanceStatus(recipe: Recipe): Promise<void> {
    const status = recipe.status ?? (recipe.pending ? 'testing' : 'published');
    if (status === 'published') throw new Error('La receta ya está publicada.');
    const missing: string[] = [];
    if (!recipe.ingredientIds.length) missing.push('ingredientes');
    if (!recipe.steps.some(step => step.trim())) missing.push('pasos de preparación');
    if (!recipe.servings) missing.push('comensales');
    if (status === 'testing' && !recipe.photos?.length) missing.push('una fotografía');
    if (missing.length) throw new Error(`Falta añadir: ${missing.join(', ')}.`);
    if (!recipe.version) throw new Error('Recarga la receta antes de cambiar su estado.');
    await this.loading.run(async () => {
      await this.auth.requireEditor();
      const { error } = await this.supabase.requireClient().rpc('set_recipe_publication', {
        p_id: recipe.id, p_status: status === 'draft' ? 'testing' : 'published', p_expected_version: recipe.version,
      });
      if (error) throw error;
      this.invalidateDetail(recipe.id); this.invalidateStats();
      try { await this.fetchRecipe(recipe.id); }
      finally { await this.refreshChangedStats(); this.changesSubject.next(this.changesSubject.value + 1); }
    }, 'recipe-save');
  }

  private async save(id: string | null, recipe: Omit<Recipe, 'id'>, photos?: RecipePhotoChanges): Promise<string> {
    if (recipe.tools !== undefined && !this.toolsChecked) {
      const { error } = await this.supabase.requireClient().from('recipes').select('tools').limit(0);
      if (error && !missingRecipeTools(error)) throw error;
      this.toolsChecked = true; this.toolsAvailable.set(!error);
    }
    if (recipe.ingredientAlternatives !== undefined && !this.alternativesChecked) {
      const { error } = await this.supabase.requireClient().from('recipes').select('id,recipe_ingredient_alternatives!recipe_ingredient_alternatives_recipe_id_fkey(count)').limit(0);
      if (error && !missingRecipeAlternatives(error)) throw error;
      this.alternativesChecked = true;
      this.alternativesAvailable.set(!error);
    }
    const publishAfterPhotos = recipe.status === 'published' && (!id || this.getById(id)?.status !== 'published');
    let payload = publishAfterPhotos ? { ...recipe, status: 'testing' as const, pending: true } : recipe;
    if (!this.alternativesAvailable()) {
      const { ingredientAlternatives, ...withoutAlternatives } = payload;
      if (Object.values(ingredientAlternatives ?? {}).some(options => options.length)) {
        throw new Error('Las alternativas no están disponibles todavía. Aplica la migración 20261201000400_recipe_ingredient_alternatives.sql y recarga la página.');
      }
      payload = withoutAlternatives;
    }
    if (!this.toolsAvailable()) {
      const { tools, ...withoutTools } = payload;
      if (tools?.length) throw new Error('Las herramientas requieren aplicar la migración 20261204000100_recipe_tools.sql en Supabase y recargar la página.');
      payload = withoutTools;
    }
    await this.auth.requireEditor();
    const { data, error } = await this.supabase.requireClient().rpc(payload.stepDetails ? 'save_recipe_with_steps' : 'save_recipe_optimized', { p_id: id, p_recipe: payload });
    if (error) {
      if (payload.stepDetails && error.code === 'PGRST202') throw new Error('Aplica la migración 20261222000100_recipe_step_details.sql para guardar los títulos y minutos de los pasos.');
      throw error;
    }
    const result = (data as { id: string; stats_changed: boolean; version?: string }[] | null)?.[0];
    if (!result) throw new Error('Supabase no devolvió la receta guardada.');
    const savedId = result.id;
    let statsChanged = result.stats_changed;
    this.removedIds.delete(savedId);
    this.invalidateDetail(savedId);
    if (result.stats_changed) this.invalidateStats();
    try {
      if (photos) await this.photoService.sync(savedId, photos.retainedPhotos, photos.files, recipe.name, photos.originalPhotos);
      if (publishAfterPhotos) {
        if (!result.version) throw new Error('Actualiza las funciones de publicación en Supabase antes de publicar.');
        // The base save can retain 'testing'; publication is a separate commit.
        statsChanged = true; this.invalidateStats();
        const published = await this.supabase.requireClient().rpc('set_recipe_publication', { p_id: savedId, p_status: 'published', p_expected_version: result.version });
        if (published.error) throw published.error;
      }
      await this.fetchRecipe(savedId);
      return savedId;
    } catch (error) {
      // The base recipe is already committed. Preserve its ID for a retry as an
      // edit, rather than accidentally creating a second recipe after a failure.
      this.cache([{ ...recipe, status: payload.status, pending: payload.pending, id: savedId, photos: photos?.originalPhotos ?? recipe.photos ?? [] }], false);
      this.cacheStore.remove(this.detailKey(savedId));
      const message = error instanceof Error ? error.message : (error as { message?: string })?.message;
      throw new RecipeSaveError(`La receta ya está guardada. ${message || 'No se pudo completar la actualización de las fotos o la carga final.'}`, savedId);
    } finally {
      if (statsChanged) await this.refreshChangedStats();
      this.changesSubject.next(this.changesSubject.value + 1);
    }
  }
  async remove(id: string): Promise<void> {
    await this.auth.requireEditor();
    const { data, error } = await this.supabase.requireClient().rpc('delete_recipe_with_photos', { p_id: id });
    if (error) throw error;
    if (data !== id) throw new Error('No se pudo confirmar la eliminación de la receta.');
    this.removedIds.add(id);
    this.invalidateDetail(id);
    this.invalidateStats();
    this.recipesSubject.next(this.recipesSubject.value.filter((recipe) => recipe.id !== id));
    await this.refreshChangedStats();
    this.changesSubject.next(this.changesSubject.value + 1);
    if (!await this.photoService.cleanupPending()) this.notifications.error('La receta se ha eliminado. Quedan archivos pendientes de limpieza; se reintentará en la próxima operación de fotos.');
  }
  getById(id: string): Recipe | undefined { return this.recipesSubject.value.find((recipe) => recipe.id === id); }
}
