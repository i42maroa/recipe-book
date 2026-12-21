import { DOCUMENT } from '@angular/common';
import { environment } from '../../environments/environment';
import { DestroyRef, Injectable, computed, effect, inject, signal } from '@angular/core';
import type { Ingredient, RecipeIngredientAmount } from '../models/recipe.model';
import type { RecipeShoppingIngredient, ShoppingItem } from '../models/shopping-list.model';
import { addManualShoppingItems, addRecipeShoppingItems, shoppingFingerprint, validShoppingItems } from '../utils/shopping-list.utils';
import { AuthService } from './auth.service';
import { combineShoppingAmounts, shoppingDefaultQuantity } from '../utils/shopping-quantities.utils';

@Injectable({ providedIn: 'root' })
export class ShoppingListService {
  private readonly auth = inject(AuthService);
  private readonly document = inject(DOCUMENT);
  private readonly destroy = inject(DestroyRef);
  private savedRaw: string | null = null;
  private owner: string | undefined;
  private savedFingerprint = signal(shoppingFingerprint([]));
  private readonly draft = signal<ShoppingItem[]>([]);
  readonly items = this.draft.asReadonly();
  readonly loading = signal(false);
  readonly saving = signal(false);
  readonly ready = signal(false);
  readonly error = signal('');
  readonly saveError = signal('');
  readonly conflict = signal(false);
  readonly dirty = computed(() => shoppingFingerprint(this.items()) !== this.savedFingerprint());
  constructor() {
    effect(() => { this.syncOwner(); });
    const view = this.document.defaultView;
    const changed = (event: StorageEvent): void => {
      if (!this.syncOwner() || !this.ready() || (event.key !== null && event.key !== this.storageKey())) return;
      if (event.storageArea && event.storageArea !== view?.localStorage) return;
      if (this.dirty() || this.saving()) {
        this.conflict.set(true);
        this.saveError.set('La lista ha cambiado en otra pestaña. Tu borrador se conserva; carga los cambios antes de volver a guardar.');
      } else void this.load(true);
    };
    view?.addEventListener?.('storage', changed);
    this.destroy?.onDestroy(() => view?.removeEventListener?.('storage', changed));
  }

  private syncOwner(): string | undefined {
    const owner = this.auth.user()?.id;
    if (owner !== this.owner) {
      this.owner = owner;
      this.savedRaw = null; this.conflict.set(false);
      this.draft.set([]); this.savedFingerprint.set(shoppingFingerprint([]));
      this.ready.set(false); this.loading.set(false); this.saving.set(false); this.error.set(''); this.saveError.set('');
    }
    return owner;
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
      this.savedRaw = raw; this.conflict.set(false);
      this.ready.set(true); this.saveError.set('');
    } catch { this.error.set('No se pudo leer la lista de este navegador. Revisa los permisos de almacenamiento.'); }
    finally { this.loading.set(false); }
  }

  private persist(): void { void this.save(); }

  add(ingredients: Ingredient[]): void {
    if (!this.editable()) return;
    this.draft.set(addManualShoppingItems(this.items(), ingredients)); this.saveError.set(''); this.persist();
  }

  addRecipeIngredients(ingredients: RecipeShoppingIngredient[]): Promise<boolean> {
    if (!this.editable()) throw new Error(this.error() || 'Espera a que termine de cargar la lista de compra.');
    if (this.dirty() && this.saveError()) throw new Error('Hay cambios de compra sin guardar. Abre Compra y reintenta el guardado antes de añadir más ingredientes.');
    this.draft.set(addRecipeShoppingItems(this.items(), ingredients)); this.saveError.set('');
    return this.save();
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
    this.changeAmount(id, index, 1, true);
  }

  decrementUnit(id: string, index: number): void {
    this.changeAmount(id, index, -1, true);
  }

  incrementAmount(id: string, index: number): void { this.changeAmount(id, index, 1); }
  decrementAmount(id: string, index: number): void { this.changeAmount(id, index, -1); }

  private changeAmount(id: string, index: number, change: 1 | -1, unitsOnly = false): void {
    if (!this.editable()) return;
    const original = this.items().find(item => item.id === id);
    if (!original || !validShoppingItems([original])) return;
    const item = shoppingDefaultQuantity(original); const amount = item.amounts?.[index];
    if (!amount || (unitsOnly && (amount.kind !== 'specific' || amount.unit !== 'pieza'))) return;
    const previous = amount.kind === 'specific' ? amount.value! : amount.kind === 'spoon' ? amount.value ?? 1 : 1;
    const value = previous + change;
    if (!Number.isFinite(value) || (change === 1 ? value <= previous : value >= previous)) throw new Error('La cantidad está fuera de rango.');
    const amounts = item.amounts!.flatMap((amount, n) => n !== index ? [amount] : value <= 0 ? []
      : amount.kind === 'glass' ? [amount, { ...amount }] : [{ ...amount, value }]);
    if (amounts.length > 32) throw new Error('La cantidad está fuera de rango.');
    this.draft.update(items => items.flatMap(current => {
      if (current.id !== id) return [current];
      return amounts.length ? [{ ...current, amounts, unquantified: 0 }] : [];
    }));
    this.saveError.set(''); this.persist();
  }

  private editable(): boolean {
    return !!this.syncOwner() && this.ready() && !this.loading() && !this.saving();
  }

  async save(): Promise<boolean> {
    if (!this.editable() || !this.dirty()) return false;
    this.saving.set(true); this.saveError.set('');
    const owner = this.owner;
    try {
      const locks = this.document.defaultView?.navigator?.locks;
      const write = (): boolean => this.auth.user()?.id === owner && this.owner === owner ? this.writeSnapshot() : false;
      return locks ? await locks.request(this.storageKey(), write) : write();
    } catch {
      this.saveError.set('No se pudo guardar en este navegador. Se conserva el borrador para reintentar.'); return false;
    } finally { if (this.owner === owner) this.saving.set(false); }
  }

  private writeSnapshot(): boolean {
    const storage = this.document.defaultView?.localStorage;
    if (!storage) throw new Error('Almacenamiento no disponible.');
    if (storage.getItem(this.storageKey()) !== this.savedRaw) {
      this.conflict.set(true);
      this.saveError.set('La lista ha cambiado en otra pestaña. Tu borrador se conserva; carga los cambios antes de volver a guardar.');
      return false;
    }
    const items = structuredClone(this.items());
    const raw = JSON.stringify(items);
    storage.setItem(this.storageKey(), raw);
    this.savedRaw = raw; this.conflict.set(false);
    this.savedFingerprint.set(shoppingFingerprint(items)); return true;
  }
}
