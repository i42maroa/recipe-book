import { DOCUMENT } from '@angular/common';
import { environment } from '../../environments/environment';
import { Injectable, computed, effect, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { merge } from 'rxjs';
import type { Ingredient, RecipeIngredientAmount } from '../models/recipe.model';
import type { ShoppingItem, ShoppingRequirementRow } from '../models/shopping-list.model';
import { addManualShoppingItems, addPlannedShoppingItems, shoppingFingerprint, validShoppingItems, validShoppingRange } from '../utils/shopping-list.utils';
import { AuthService } from './auth.service';
import { SupabaseService } from './supabase.service';
import { IngredientService } from './ingredient.service';
import { RecipeService } from './recipe.service';
import { ScheduledMealService } from './scheduled-meal.service';
import { combineShoppingAmounts, shoppingDefaultQuantity, shoppingRequirements } from '../utils/shopping-quantities.utils';
import { isUuid } from '../utils/uuid.utils';

const PREVIEW_TTL = 300_000;
const MAX_PREVIEWS = 20;

interface PlanningRequest {
  promise: Promise<ShoppingItem[]>;
  controller: AbortController;
  consumers: number;
}

@Injectable({ providedIn: 'root' })
export class ShoppingListService {
  private readonly auth = inject(AuthService);
  private readonly document = inject(DOCUMENT);
  private readonly supabase = inject(SupabaseService);
  private owner: string | undefined;
  private generation = 0;
  private savedFingerprint = signal(shoppingFingerprint([]));
  private readonly draft = signal<ShoppingItem[]>([]);
  readonly items = this.draft.asReadonly();
  readonly loading = signal(false);
  readonly saving = signal(false);
  readonly ready = signal(false);
  readonly error = signal('');
  readonly saveError = signal('');
  readonly dirty = computed(() => shoppingFingerprint(this.items()) !== this.savedFingerprint());
  private previewRevision = 0;
  private readonly previews = new Map<string, { items: ShoppingItem[]; expires: number }>();
  private readonly previewRequests = new Map<string, PlanningRequest>();

  constructor() {
    effect(() => { this.syncOwner(); });
    merge(inject(RecipeService).changes$, inject(ScheduledMealService).changes$, inject(IngredientService).ingredientIndex$)
      .pipe(takeUntilDestroyed()).subscribe(() => this.invalidatePreviews());
  }

  private invalidatePreviews(): void {
    this.previewRevision++;
    this.previews.clear();
    // Existing consumers may finish, but their results must not repopulate the cache.
    this.previewRequests.clear();
  }

  private syncOwner(): string | undefined {
    const owner = this.auth.user()?.id;
    if (owner !== this.owner) {
      for (const request of this.previewRequests.values()) request.controller.abort();
      this.invalidatePreviews();
      this.owner = owner; this.generation++;
      this.draft.set([]); this.savedFingerprint.set(shoppingFingerprint([]));
      this.ready.set(false); this.loading.set(false); this.saving.set(false); this.error.set(''); this.saveError.set('');
    }
    return owner;
  }

  private active(owner: string, generation: number): boolean {
    return this.auth.user()?.id === owner && this.owner === owner && this.generation === generation;
  }

  private storageKey(): string { return 'laurel:shopping:v1:' + environment.supabaseUrl + ':' + this.owner; }

  async load(force = false): Promise<void> {
    if (!this.syncOwner()) throw new Error('Inicia sesión para usar tu lista de compra.');
    if ((this.ready() && !force) || this.saving()) return;
    this.loading.set(true); this.error.set('');
    try {
      const storage = this.document.defaultView?.localStorage;
      if (!storage) throw new Error('El almacenamiento local no está disponible.');
      const raw = storage.getItem(this.storageKey());
      const items: unknown = raw === null ? [] : JSON.parse(raw);
      if (!validShoppingItems(items)) throw new Error('La lista local no es válida.');
      this.draft.set(structuredClone(items)); this.savedFingerprint.set(shoppingFingerprint(items));
      this.ready.set(true); this.saveError.set('');
    } catch { this.error.set('No se pudo leer la lista de este navegador. Revisa los permisos de almacenamiento.'); }
    finally { this.loading.set(false); }
  }

  private persist(): void { void this.save(); }

  add(ingredients: Ingredient[]): void {
    if (!this.editable()) return;
    this.draft.set(addManualShoppingItems(this.items(), ingredients)); this.saveError.set(''); this.persist();
  }

  addPlanning(items: ShoppingItem[]): boolean {
    if (!this.editable()) return false;
    this.draft.set(addPlannedShoppingItems(this.items(), items)); this.saveError.set(''); this.persist(); return true;
  }

  remove(id: string): void {
    if (!this.editable()) return;
    this.draft.update(items => items.filter(item => item.id !== id)); this.saveError.set(''); this.persist();
  }

  clear(): void {
    if (!this.editable()) return;
    this.draft.set([]); this.saveError.set(''); this.persist();
  }

  replace(items: ShoppingItem[]): void {
    if (!this.editable()) return;
    if (!validShoppingItems(items)) throw new Error('La lista calculada no es válida.');
    this.draft.set(structuredClone(items)); this.saveError.set(''); this.persist();
  }

  setAmounts(id: string, amounts: (RecipeIngredientAmount | null)[]): void {
    if (!this.editable()) return;
    const measured = combineShoppingAmounts(amounts.filter((amount): amount is RecipeIngredientAmount => amount !== null));
    this.draft.update(items => items.map(item => item.id === id ? { ...item, amounts: measured, unquantified: amounts.some(amount => !amount) ? 1 : 0 } : item));
    this.saveError.set(''); this.persist();
  }

  incrementUnit(id: string, index: number): void {
    if (!this.editable()) return;
    const original = this.items().find(item => item.id === id);
    if (!original || !validShoppingItems([original])) return;
    const item = shoppingDefaultQuantity(original); const amount = item.amounts?.[index];
    if (!amount || amount.kind !== 'specific' || amount.unit !== 'pieza') return;
    const value = amount.value! + 1;
    if (!Number.isFinite(value) || value <= amount.value!) throw new Error('La cantidad está fuera de rango.');
    this.draft.update(items => items.map(item => item.id === id ? { ...item,
      amounts: shoppingDefaultQuantity(item).amounts!.map((amount, n) => n === index ? { ...amount, value } : amount), unquantified: 0,
    } : item));
    this.saveError.set(''); this.persist();
  }

  private editable(): boolean {
    return !!this.syncOwner() && this.ready() && !this.loading() && !this.saving();
  }

  async save(): Promise<boolean> {
    if (!this.editable() || !this.dirty()) return false;
    this.saving.set(true); this.saveError.set('');
    try {
      const storage = this.document.defaultView?.localStorage;
      if (!storage) throw new Error('Almacenamiento no disponible.');
      const items = structuredClone(this.items());
      storage.setItem(this.storageKey(), JSON.stringify(items));
      this.savedFingerprint.set(shoppingFingerprint(items)); return true;
    } catch {
      this.saveError.set('No se pudo guardar en este navegador. Se conserva el borrador para reintentar.'); return false;
    } finally { this.saving.set(false); }
  }

  async fromPlanning(from: string, to: string, signal: AbortSignal): Promise<ShoppingItem[]> {
    if (!validShoppingRange(from, to)) throw new Error('Selecciona un intervalo de fechas válido.');
    const owner = this.syncOwner(); const generation = this.generation;
    if (!owner) throw new Error('Necesitas una sesión autorizada.');
    if (!this.auth.canEdit()) throw new Error('Necesitas una sesión de administrador para consultar la planificación.');
    signal.throwIfAborted();
    if (!this.active(owner, generation)) throw new Error('La sesión ha cambiado.');
    const key = `${from}:${to}`;
    const cached = this.previews.get(key);
    if (cached && cached.expires > Date.now()) return structuredClone(cached.items);
    this.previews.delete(key);
    let request = this.previewRequests.get(key);
    if (request?.controller.signal.aborted) request = undefined;
    if (!request) {
      const controller = new AbortController();
      const revision = this.previewRevision;
      const promise = this.readPlanning(from, to, owner, generation, controller.signal).then(items => {
        if (revision === this.previewRevision && !controller.signal.aborted && this.active(owner, generation)) {
          this.previews.set(key, { items: structuredClone(items), expires: Date.now() + PREVIEW_TTL });
          while (this.previews.size > MAX_PREVIEWS) this.previews.delete(this.previews.keys().next().value!);
        }
        return items;
      });
      request = { promise, controller, consumers: 0 };
      this.previewRequests.set(key, request);
    }
    return this.waitForPlanning(key, request, signal);
  }

  private waitForPlanning(key: string, request: PlanningRequest, signal: AbortSignal): Promise<ShoppingItem[]> {
    request.consumers++;
    let aborted: () => void;
    return new Promise<ShoppingItem[]>((resolve, reject) => {
      aborted = () => reject(signal.reason);
      signal.addEventListener('abort', aborted, { once: true });
      request.promise.then(items => {
        if (signal.aborted) aborted();
        else resolve(structuredClone(items));
      }, reject);
    }).finally(() => {
      signal.removeEventListener('abort', aborted);
      request.consumers--;
      if (!request.consumers) {
        request.controller.abort();
        if (this.previewRequests.get(key) === request) this.previewRequests.delete(key);
      }
    });
  }

  private async readPlanning(from: string, to: string, owner: string, generation: number, signal: AbortSignal): Promise<ShoppingItem[]> {
    await this.auth.requireEditor();
    const rows: ShoppingRequirementRow[] = [];
    let total: number | null = null;
    for (;;) {
      signal.throwIfAborted();
      if (!this.active(owner, generation) || !this.auth.canEdit()) throw new Error('La sesión ha cambiado.');
      const { data, count, error } = await this.supabase.requireClient().rpc('shopping_plan_amounts', {
        p_from: from, p_to: to,
      }, rows.length === 0 ? { count: 'exact' } : {}).order('source')
        .range(rows.length, rows.length + 199).abortSignal(signal);
      signal.throwIfAborted();
      if (!this.active(owner, generation) || !this.auth.canEdit()) throw new Error('La sesión ha cambiado.');
      if (error) throw new Error(this.message(error, 'No se pudieron calcular los ingredientes del planning.'));
      if (rows.length === 0) total = count ?? null;
      if (!Array.isArray(data)) throw new Error('No se pudo interpretar la lista de ingredientes del planning.');
      const batch: ShoppingRequirementRow[] = data.map(row => ({ ...row, factor: Number(row.factor), unit_quantity: row.unit_quantity === null ? null : Number(row.unit_quantity) }));
      if (batch.some(row => typeof row.source !== 'string' || typeof row.id !== 'string' || !isUuid(row.id)
        || typeof row.missing_servings !== 'boolean' || !['g', 'ml'].includes(row.base_unit) || !Number.isFinite(row.factor) || row.factor <= 0)) throw new Error('Las cantidades calculadas no son válidas.');
      rows.push(...batch);
      if (!batch.length && total !== null && rows.length < total) throw new Error('El planning ha cambiado durante el cálculo. Vuelve a intentarlo.');
      if (!batch.length || (total !== null && rows.length >= total)) break;
    }
    if (new Set(rows.map(row => row.source)).size !== rows.length) throw new Error('El planning ha cambiado durante el cálculo. Vuelve a intentarlo.');
    const items = shoppingRequirements(rows);
    if (!validShoppingItems(items)) throw new Error('La lista calculada contiene ingredientes repetidos. Vuelve a intentarlo.');
    return items;
  }

  private message(error: unknown, fallback: string): string { return (error as { message?: string })?.message || fallback; }
}
