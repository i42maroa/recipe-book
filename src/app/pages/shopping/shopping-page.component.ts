import { DOCUMENT } from '@angular/common';
import { Component, ElementRef, HostListener, Injector, afterNextRender, computed, effect, inject, signal, viewChild } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { Router } from '@angular/router';
import { IngredientFilterComponent } from '../../components/shared/filters/ingredient-filter/ingredient-filter.component';
import { IconComponent } from '../../components/shared/icon/icon.component';
import { IngredientIconComponent } from '../../components/shared/ingredient-icon/ingredient-icon.component';
import { SkeletonComponent } from '../../components/shared/skeleton/skeleton.component';
import { ShoppingItem } from '../../models/shopping-list.model';
import { AuthService } from '../../services/auth.service';
import { LoginDialogService } from '../../services/login-dialog.service';
import { IngredientService } from '../../services/ingredient.service';
import { NotificationService } from '../../services/notification.service';
import { ShoppingListService } from '../../services/shopping-list.service';
import { shoppingGroups, shoppingShareText } from '../../utils/shopping-list.utils';
import { shoppingDefaultQuantity } from '../../utils/shopping-quantities.utils';
import { INGREDIENT_CATEGORIES, Ingredient, IngredientCategory, RecipeIngredientAmount } from '../../models/recipe.model';
import { ingredientCategoryLabel } from '../../utils/recipe-display.utils';
import { normalizeSearch } from '../../utils/search.utils';
import { ShoppingAmountDialogComponent } from '../../components/shopping-amount-dialog/shopping-amount-dialog.component';
import { lockDialogScroll } from '../../utils/dialog-scroll.utils';
import { ingredientAmountLabel } from '../../utils/ingredient-measures.utils';

@Component({
  selector: 'app-shopping-page', standalone: true,
  imports: [IngredientFilterComponent, ShoppingAmountDialogComponent, IconComponent, IngredientIconComponent, SkeletonComponent],
  templateUrl: './shopping-page.component.html',
  styleUrl: './shopping-page.component.css',
})
export class ShoppingPageComponent {
  readonly list = inject(ShoppingListService);
  readonly auth = inject(AuthService);
  private readonly login = inject(LoginDialogService);
  readonly ingredients = inject(IngredientService);
  private readonly notifications = inject(NotificationService);
  private readonly router = inject(Router);
  private readonly owner = this.auth.user()?.id;
  private readonly document = inject(DOCUMENT);
  private readonly injector = inject(Injector);
  private readonly addDialog = viewChild<ElementRef<HTMLDialogElement>>('addDialog');
  private readonly clearDialog = viewChild<ElementRef<HTMLDialogElement>>('clearDialog');
  private readonly ingredientPicker = viewChild(IngredientFilterComponent);
  private addTrigger: HTMLElement | null = null;
  private readonly catalogue = toSignal(this.ingredients.ingredients$, { initialValue: [] as Ingredient[] });
  readonly editingQuantity = signal<ShoppingItem | null>(null);
  readonly amountLabel = (amount: RecipeIngredientAmount): string => ingredientAmountLabel(amount, true) ?? '';
  readonly unitLabel = (value: number | null): string => `${new Intl.NumberFormat('es', { maximumSignificantDigits: 15 }).format(value ?? 0)} ${value === 1 ? 'ud.' : 'uds.'}`;
  readonly displayAmounts = (item: ShoppingItem): RecipeIngredientAmount[] => shoppingDefaultQuantity(item).amounts ?? [];
  readonly locked = computed(() => this.list.loading() || this.list.saving());
  readonly creatingIngredient = computed(() => this.ingredientPicker()?.addingIngredient() ?? false);
  readonly addOpen = signal(false);
  readonly clearOpen = signal(false);
  readonly stagedProducts = signal<Ingredient[]>([]);
  readonly customName = signal('');
  readonly customCategory = signal<IngredientCategory>('Otro');
  readonly customError = signal('');
  readonly listQuery = signal('');
  readonly feedback = signal('');
  readonly removedProducts = signal<ShoppingItem[]>([]);
  readonly categories = INGREDIENT_CATEGORIES;
  readonly categoryLabel = ingredientCategoryLabel;
  readonly sharing = signal(false);
  readonly manualShareText = signal('');
  readonly selectedIds = computed(() => [...this.list.items().map(item => item.id), ...this.stagedProducts().map(item => item.id)]);
  readonly filteredItems = computed(() => {
    const query = normalizeSearch(this.listQuery());
    return this.list.items().filter(item => !query || normalizeSearch(item.name).includes(query) || normalizeSearch(ingredientCategoryLabel(item.category)).includes(query));
  });
  readonly groups = computed(() => shoppingGroups(this.filteredItems()));
  readonly categoryCount = computed(() => new Set(this.list.items().map(item => item.category)).size);

  constructor() {
    effect(() => {
      if (!this.auth.user() || this.auth.user()?.id !== this.owner) {
        this.editingQuantity.set(null);
        this.addOpen.set(false); this.addDialog()?.nativeElement.close();
        this.clearOpen.set(false); this.clearDialog()?.nativeElement.close();
        this.stagedProducts.set([]); this.removedProducts.set([]); this.feedback.set('');
        this.manualShareText.set(''); this.login.open({ returnUrl: '/shopping' }); void this.router.navigate(['/recipes']);
      }
    });
    effect(onCleanup => {
      if (!this.addOpen() && !this.clearOpen()) return;
      onCleanup(lockDialogScroll(this.document));
    });
    void this.list.load().catch(() => undefined);
  }

  @HostListener('window:beforeunload', ['$event'])
  beforeUnload(event: BeforeUnloadEvent): void { if (this.list.dirty() || this.list.saving() || this.creatingIngredient()) event.preventDefault(); }
  canLeave(): boolean { return this.auth.user()?.id !== this.owner || !this.auth.user() || (!this.list.saving() && !this.creatingIngredient()); }

  openAdd(): void {
    const dialog = this.addDialog()?.nativeElement;
    if (!dialog || dialog.open || !this.list.ready() || this.locked() || this.creatingIngredient()) return;
    this.addTrigger = this.document.activeElement as HTMLElement | null;
    this.stagedProducts.set([]); this.customName.set(''); this.customCategory.set('Otro'); this.customError.set('');
    this.addOpen.set(true); dialog.showModal();
    afterNextRender(() => dialog.querySelector<HTMLInputElement>('app-search-filter input')?.focus(), { injector: this.injector });
  }

  closeAdd(event?: Event): void {
    event?.preventDefault();
    if (this.creatingIngredient()) return;
    this.addOpen.set(false); this.addDialog()?.nativeElement.close();
    this.stagedProducts.set([]);
    if (this.addTrigger?.isConnected) this.addTrigger.focus({ preventScroll: true });
  }

  add(ids: string[]): void {
    if (!this.changeAllowed()) return;
    const existing = new Set(this.list.items().map(item => item.id));
    const staged = this.stagedProducts();
    this.stagedProducts.set([...new Set(ids)].filter(id => !existing.has(id)).flatMap(id => {
      const ingredient = staged.find(item => item.id === id) ?? this.ingredients.getById(id);
      return ingredient ? [ingredient] : [];
    }));
    this.addDialog()?.nativeElement.querySelector<HTMLInputElement>('app-search-filter input')?.focus({ preventScroll: true });
  }

  unstage(id: string): void {
    if (this.locked() || this.creatingIngredient()) return;
    this.stagedProducts.update(items => items.filter(item => item.id !== id));
  }

  addCustom(): void {
    if (!this.changeAllowed()) return;
    const name = this.customName().trim().replace(/\s+/g, ' ');
    if (name.length < 2 || name.length > 120 || !this.categories.includes(this.customCategory())) {
      this.customError.set('Escribe un nombre de entre 2 y 120 caracteres y elige una categoría.'); return;
    }
    const key = normalizeSearch(name);
    if ([...this.list.items(), ...this.stagedProducts()].some(item => normalizeSearch(item.name) === key)) {
      this.customError.set('Este producto ya está en tu lista o en la selección.'); return;
    }
    const product = this.catalogue().find(item => normalizeSearch(item.name) === key)
      ?? { id: crypto.randomUUID(), name, category: this.customCategory() };
    this.stagedProducts.update(items => [...items, product]);
    this.customName.set(''); this.customError.set('');
  }

  confirmAdd(): void {
    if (!this.changeAllowed()) return;
    const existing = new Set(this.list.items().map(item => normalizeSearch(item.name)));
    const additions = this.stagedProducts().filter(item => !existing.has(normalizeSearch(item.name)));
    if (!additions.length) return;
    this.list.add(additions); this.manualShareText.set(''); this.listQuery.set('');
    this.feedback.set(additions.length === 1 ? `${additions[0].name} añadido a tu lista.` : `${additions.length} productos añadidos a tu lista.`);
    this.removedProducts.set([]); this.closeAdd();
  }

  remove(id: string): void {
    if (!this.changeAllowed()) return;
    const item = this.list.items().find(item => item.id === id);
    if (!item) return;
    this.removedProducts.set([structuredClone(item)]);
    this.list.remove(id); this.manualShareText.set(''); this.feedback.set(`${item.name} eliminado de tu lista.`);
  }

  clear(): void {
    const dialog = this.clearDialog()?.nativeElement;
    if (!this.changeAllowed() || !this.list.items().length || !dialog || dialog.open) return;
    this.clearOpen.set(true); dialog.showModal();
  }

  closeClear(event?: Event): void {
    event?.preventDefault(); this.clearOpen.set(false); this.clearDialog()?.nativeElement.close();
  }

  confirmClear(): void {
    if (!this.changeAllowed()) return;
    const removed = structuredClone(this.list.items());
    this.list.clear(); this.removedProducts.set(removed); this.feedback.set('Has vaciado tu lista de la compra.');
    this.manualShareText.set(''); this.closeClear();
  }

  undoRemove(): void {
    if (!this.changeAllowed() || !this.removedProducts().length) return;
    const current = this.list.items(), ids = new Set(current.map(item => item.id));
    this.list.replace([...current, ...this.removedProducts().filter(item => !ids.has(item.id))]);
    this.removedProducts.set([]); this.feedback.set('Productos restaurados.'); this.manualShareText.set('');
  }

  dismissFeedback(): void { this.feedback.set(''); this.removedProducts.set([]); }

  private changeAllowed(): boolean { return !!this.auth.user() && this.auth.user()?.id === this.owner && this.list.ready() && !this.locked() && !this.creatingIngredient(); }

  async save(): Promise<void> {
    if (this.creatingIngredient()) return;
    if (await this.list.save()) this.notifications.success('Lista guardada en este navegador.');
  }

  async editQuantity(item: ShoppingItem): Promise<void> {
    if (this.locked()) return;
    await this.ingredients.ensureLoaded().catch(() => undefined);
    if (this.auth.user()?.id === this.owner && !!this.auth.user() && !this.locked()) this.editingQuantity.set(item);
  }
  incrementQuantity(item: ShoppingItem, index: number): void {
    if (!this.changeAllowed()) return;
    try { this.list.incrementAmount(item.id, index); this.manualShareText.set(''); }
    catch (error) { this.notifications.error(error instanceof Error ? error.message : 'No se pudo incrementar la cantidad.'); }
  }
  decrementQuantity(item: ShoppingItem, index: number): void {
    if (!this.changeAllowed()) return;
    const original = this.list.items().find(current => current.id === item.id);
    if (!original) return;
    try {
      this.list.decrementAmount(item.id, index); this.manualShareText.set('');
      if (!this.list.items().some(current => current.id === item.id)) {
        this.removedProducts.set([structuredClone(original)]); this.feedback.set(`${original.name} eliminado de tu lista.`);
      }
    }
    catch (error) { this.notifications.error(error instanceof Error ? error.message : 'No se pudo reducir la cantidad.'); }
  }
  removeEditingItem(): void {
    const item = this.editingQuantity();
    if (!item || !this.changeAllowed()) return;
    this.remove(item.id); this.editingQuantity.set(null);
  }

  applyQuantity(amounts: (RecipeIngredientAmount | null)[]): void {
    const item = this.editingQuantity(); if (!item) return;
    try { this.list.setAmounts(item.id, amounts); this.editingQuantity.set(null); this.manualShareText.set(''); }
    catch (error) { this.notifications.error(error instanceof Error ? error.message : 'Revisa las cantidades.'); }
  }
  reload(): void {
    if (this.creatingIngredient()) return;
    if (this.list.dirty() && !window.confirm('¿Quieres cargar la lista guardada y descartar los cambios de este borrador?')) return;
    this.dismissFeedback();
    void this.list.load(true).catch(() => undefined);
  }

  async share(): Promise<void> {
    if (this.sharing() || !this.list.items().length || this.list.loading()) return;
    const text = shoppingShareText(this.list.items());
    this.sharing.set(true); this.manualShareText.set('');
    try {
      if (navigator.share) {
        try { await navigator.share({ title: 'Lista de la compra', text }); return; }
        catch (error) { if (error instanceof Error && error.name === 'AbortError') return; }
      }
      if (!this.auth.user() || this.auth.user()?.id !== this.owner) return;
      try { await navigator.clipboard.writeText(text); this.notifications.success('Lista de la compra copiada.'); }
      catch { if (!!this.auth.user() && this.auth.user()?.id === this.owner) this.manualShareText.set(text); }
    } finally { this.sharing.set(false); }
  }
}
