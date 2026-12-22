import { RecipeCommunityComponent } from '../../components/recipe-community/recipe-community.component';
import { AuthService } from '../../services/auth.service';
import { LoginDialogService } from '../../services/login-dialog.service';
import { recipeIngredientAmountDisplay } from '../../utils/ingredient-measures.utils';
import { environment } from '../../../environments/environment';
import { recipeToolIcon, cuisineFlag, mealPhotoClass } from '../../utils/recipe-display.utils';
import { AsyncPipe, DOCUMENT } from '@angular/common';
import { Component, DestroyRef, Injector, afterNextRender, computed, effect, inject, signal, untracked, viewChild } from '@angular/core';
import { FormControl } from '@angular/forms';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { catchError, combineLatest, distinctUntilChanged, from, map, of, shareReplay, startWith, Subject, switchMap } from 'rxjs';
import { ButtonComponent } from '../../components/shared/button/button.component';
import { CuisineType, Ingredient, Recipe, RecipeIngredientAmount, RecipePhoto } from '../../models/recipe.model';
import { IngredientService } from '../../services/ingredient.service';
import { RecipeService } from '../../services/recipe.service';
import { FormService } from '../../services/form.service';
import { RecipeFormSection } from '../../models/form.model';
import { RecipeDetailActionsService } from '../../services/recipe-detail-actions.service';
import { NotificationService } from '../../services/notification.service';
import { ShoppingListService } from '../../services/shopping-list.service';
import { RecipeShoppingPreview } from '../../models/shopping-list.model';
import { CommunityService } from '../../services/community.service';
import { MealIconComponent } from '../../components/shared/meal-icon/meal-icon.component';
import { IconComponent } from '../../components/shared/icon/icon.component';
import { DifficultyTonePipe } from '../../pipes/difficulty-tone.pipe';
import { PhotoLightboxComponent } from '../../components/shared/photo-lightbox/photo-lightbox.component';
import { NotFoundPageComponent } from '../not-found/not-found-page.component';
import { isUuid } from '../../utils/uuid.utils';
import { SkeletonComponent } from '../../components/shared/skeleton/skeleton.component';
import { RecipeAlternativeSelection, RecipeAlternativeSelections, recipeIngredientDisplayGroups } from '../../utils/recipe-alternatives.utils';
import { RecipeAlternativesDialogComponent } from '../../components/recipe-alternatives-dialog/recipe-alternatives-dialog.component';
import { RecipeShoppingDialogComponent } from '../../components/recipe-shopping-dialog/recipe-shopping-dialog.component';
import { RecipePhotoDirective } from '../../directives/recipe-photo.directive';
import { RecipeRatingDialogComponent } from '../../components/recipe-rating-dialog/recipe-rating-dialog.component';
import { RecipePhotoActionsComponent } from '../../components/recipe-photo-actions/recipe-photo-actions.component';

type RecipeDetailTab = 'ingredients' | 'preparation' | 'opinions';

@Component({
  selector: 'app-recipe-detail-page',
  standalone: true,
  imports: [RecipeCommunityComponent, AsyncPipe, RouterLink, ButtonComponent, MealIconComponent, IconComponent, DifficultyTonePipe, PhotoLightboxComponent, NotFoundPageComponent, SkeletonComponent, RecipeAlternativesDialogComponent, RecipeShoppingDialogComponent, RecipePhotoDirective, RecipeRatingDialogComponent, RecipePhotoActionsComponent],
  templateUrl: './recipe-detail-page.component.html',
  styleUrl: './recipe-detail-page.component.css',
})
export class RecipeDetailPageComponent {
  readonly mobileLayout = signal(false);
  readonly detailTab = signal<RecipeDetailTab>('ingredients');
  private readonly tabPanels = viewChild<import('@angular/core').ElementRef<HTMLElement>>('tabPanels');
  readonly tabProgress = signal(0);
  readonly panelHeight = signal<number | null>(null);
  private tabScrollTimer: ReturnType<typeof setTimeout> | undefined;
  private tabScrollTarget: RecipeDetailTab | null = null;
  get detailTabs(): { value: RecipeDetailTab; label: string }[] {
    const tabs: { value: RecipeDetailTab; label: string }[] = [
      { value: 'ingredients', label: 'Ingredientes' },
      { value: 'preparation', label: 'Preparación' },
      { value: 'opinions', label: 'Comunidad' },
    ];
    return this.view()?.recipe?.status === 'published' ? tabs : tabs.slice(0, 2);
  }
  private readonly document = inject(DOCUMENT);
  private readonly injector = inject(Injector);
  readonly toolIcon = recipeToolIcon;
  activePhotoIndex = 0;
  lightboxOpen = false;
  readonly sharing = signal(false);
  readonly forms = inject(FormService);
  readonly savingStatus = signal(false);
  readonly statusError = signal('');
  readonly addingToShopping = signal(false);
  readonly shoppingSavePending = signal(false);
  readonly shoppingDialogOpen = signal(false);
  readonly shoppingPreview = signal<RecipeShoppingPreview | null>(null);
  readonly shoppingSelectedIds = signal<string[]>([]);
  readonly shoppingDialogError = signal('');
  readonly shopping = inject(ShoppingListService);
  private shoppingScope = '';
  private shoppingRevision = 0;
  readonly isRating = signal(false);
  readonly savingRating = signal(false);
  readonly ratingError = signal('');
  readonly ratingControl = new FormControl(0, { nonNullable: true });
  readonly preferencesReady = signal(false);
  readonly preferencesLoading = signal(false);
  readonly preferenceError = signal('');
  readonly collectionError = signal('');
  readonly community = inject(CommunityService);
  private preferenceScope = '';
  private preferenceRevision = 0;
  private readonly pendingAnnotation = signal<{ owner: string; recipeId: string; revision: number } | null>(null);
  private readonly ratingDialog = viewChild(RecipeRatingDialogComponent);
  private readonly annotations = viewChild(RecipeCommunityComponent);
  private readonly destroy = inject(DestroyRef);
  private readonly router = inject(Router);
  readonly alternativesOpen = signal(false);
  readonly alternativeSelections = signal<RecipeAlternativeSelections>({});
  readonly activeAlternativeCount = computed(() => Object.keys(this.alternativeSelections()).length);
  private readonly route = inject(ActivatedRoute);
  private readonly ratingRequested = toSignal(this.route.queryParamMap.pipe(map(params => params.get('rate') === '1'), distinctUntilChanged()), { initialValue: false });
  private readonly recipeService = inject(RecipeService);
  private readonly actions = inject(RecipeDetailActionsService);
  readonly ingredientService = inject(IngredientService);
  private readonly notifications = inject(NotificationService);
  readonly auth = inject(AuthService);
  private readonly login = inject(LoginDialogService);

  readonly ingredients$ = this.ingredientService.ingredients$;
  private readonly retries = new Subject<void>();
  private readonly loadedRecipe$ = combineLatest([
    this.route.paramMap.pipe(map((params) => params.get('id')), distinctUntilChanged()),
    this.retries.pipe(startWith(undefined)),
  ]).pipe(
    switchMap(([id]) => {
      this.activePhotoIndex = 0;
      this.lightboxOpen = false;
      this.isRating.set(false);
      this.detailTab.set('ingredients');

      this.alternativesOpen.set(false);
      this.alternativeSelections.set({});
      return isUuid(id) ? from(this.recipeService.loadRecipe(id).then(async recipe => {
        if (recipe) await this.loadIngredients(recipe);
      })).pipe(
        map(() => ({ id, loading: false, error: false })),
        catchError(() => of({ id, loading: false, error: true })),
        startWith({ id, loading: true, error: false }),
      ) : of({ id, loading: false, error: false });
    }),
  );
  readonly view$ = combineLatest([this.loadedRecipe$, this.recipeService.recipes$]).pipe(
    map(([state, recipes]) => ({ ...state, recipe: recipes.find((recipe) => recipe.id === state.id) ?? null })),
    shareReplay({ bufferSize: 1, refCount: true }),
  );
  readonly view = toSignal(this.view$, { initialValue: null });
  readonly preparationSteps = computed(() => {
    const recipe = this.view()?.recipe;
    return recipe?.steps.map((description, index) => ({ description, title: recipe.stepDetails?.[index]?.title ?? '', minutes: recipe.stepDetails?.[index]?.minutes ?? null })).filter(step => step.description.trim()) ?? [];
  });

  originalSource(url: string): string | null {
    try { const parsed = new URL(url); return ['https:', 'http:'].includes(parsed.protocol) ? parsed.href : null; }
    catch { return null; }
  }

  constructor() {
    const destroyRef = this.destroy;
    const mobile = this.document.defaultView?.matchMedia('(max-width: 760px)');
    this.mobileLayout.set(mobile?.matches ?? false);
    const updateLayout = (event: MediaQueryListEvent) => this.mobileLayout.set(event.matches);
    mobile?.addEventListener('change', updateLayout);
    destroyRef.onDestroy(() => mobile?.removeEventListener('change', updateLayout));
    effect(onCleanup => {
      const container = this.tabPanels()?.nativeElement;
      if (!container || !this.mobileLayout()) { this.panelHeight.set(null); return; }
      const frame = this.document.defaultView?.requestAnimationFrame(() => this.alignTabPanels(false));
      let width = container.clientWidth;
      const observer = new ResizeObserver(() => {
        if (width !== container.clientWidth) { width = container.clientWidth; this.alignTabPanels(false); }
        else this.updatePanelHeight();
      });
      container.querySelectorAll('.mobile-detail-panel').forEach(panel => observer.observe(panel));
      observer.observe(container);
      onCleanup(() => {
        observer.disconnect();
        if (frame !== undefined) this.document.defaultView?.cancelAnimationFrame(frame);
        clearTimeout(this.tabScrollTimer);
      });
    });
    effect(() => { if (!this.view()?.loading) this.statusError.set(''); });
    effect(() => {
      if (this.view()?.recipe?.status !== 'published' && this.detailTab() === 'opinions') {
        untracked(() => this.selectDetailTab('ingredients'));
      }
    });
    let audience = this.auth.canEdit() ? this.auth.user()?.id : undefined;
    effect(() => {
      const current = this.auth.canEdit() ? this.auth.user()?.id : undefined;
      if (current !== audience) { audience = current; untracked(() => this.retries.next()); }
    });
    effect(() => {
      const view = this.view();
      this.actions.recipeId.set(view && !view.loading && !view.error ? view.recipe?.id ?? null : null);
      this.actions.busy.set(this.forms.saving() || this.savingStatus() || this.isRating() || this.savingRating() || this.community.busy() || this.shoppingDialogOpen() || this.addingToShopping() || !!this.annotations()?.dialogOpen() || !!this.annotations()?.busy());
      this.actions.preferencesReady.set(this.preferencesReady());
      this.actions.annotationReady.set(this.annotations()?.ownReady() ?? false);
      this.actions.hasAnnotation.set(!!this.annotations()?.ownComment());
    });
    effect(() => {
      const view = this.view(), owner = this.auth.user()?.id;
      const recipe = view && !view.loading && !view.error ? view.recipe : null;
      const scope = owner && recipe?.status === 'published' ? owner + ':' + recipe.id : '';
      if (scope === this.preferenceScope) return;
      this.preferenceScope = scope; this.preferenceRevision++;
      this.collectionError.set('');
      this.preferencesReady.set(false); this.preferencesLoading.set(false); this.preferenceError.set(''); this.isRating.set(false); this.savingRating.set(false);
      if (scope) untracked(() => { void this.loadPreferences(); });
    });
    effect(() => {
      const view = this.view(), owner = this.auth.user()?.id;
      const scope = owner && view?.recipe && !view.loading && !view.error ? owner + ':' + view.recipe.id : '';
      if (scope === this.shoppingScope) return;
      this.shoppingScope = scope; this.shoppingRevision++;
      this.addingToShopping.set(false); this.shoppingSavePending.set(false);
      this.shoppingDialogOpen.set(false); this.shoppingPreview.set(null); this.shoppingSelectedIds.set([]); this.shoppingDialogError.set('');
    });
    this.actions.rating$.pipe(takeUntilDestroyed()).subscribe(id => {
      const recipe = this.actionRecipe(id); if (recipe) this.openRating(recipe);
    });
    effect(() => {
      const view = this.view();
      if (!this.ratingRequested() || !this.preferencesReady() || !this.auth.user() || this.community.busy() || !view?.recipe || view.loading || view.error || view.recipe.status !== 'published') return;
      const recipe = view.recipe;
      untracked(() => {
        this.openRating(recipe);
        void this.router.navigate([], { relativeTo: this.route, queryParams: { rate: null }, queryParamsHandling: 'merge', replaceUrl: true });
      });
    });
    this.actions.annotation$.pipe(takeUntilDestroyed()).subscribe(id => {
      this.openCommunityAdvice(id);
    });
    this.actions.pending$.pipe(takeUntilDestroyed()).subscribe(id => {
      const recipe = this.actionRecipe(id); if (recipe) void this.togglePreference(recipe, 'to_cook');
    });
    effect(() => this.openPendingAnnotation());
    destroyRef.onDestroy(() => { this.actions.recipeId.set(null); this.actions.busy.set(false); this.actions.preferencesReady.set(false); this.actions.annotationReady.set(false); this.actions.hasAnnotation.set(false); });
  }

  private async loadIngredients(recipe: Recipe): Promise<void> {
    try {
      await this.ingredientService.ensureByIds([...recipe.ingredientIds,
        ...Object.values(recipe.ingredientAlternatives ?? {}).flatMap(options => options.map(option => option.ingredientId))]);
    } catch { this.ingredientService.error.set(true); }
  }

  retry(): void { this.retries.next(); }

  selectDetailTab(tab: RecipeDetailTab, scroll = false): void {
    if (tab === 'opinions' && this.view()?.recipe?.status !== 'published') return;
    this.detailTab.set(tab);
    if (this.mobileLayout()) this.alignTabPanels();
    if (!scroll || !this.mobileLayout()) return;
    const recipeId = this.view()?.recipe?.id;
    afterNextRender(() => {
      if (this.view()?.recipe?.id !== recipeId) return;
      const reducedMotion = this.document.defaultView?.matchMedia('(prefers-reduced-motion: reduce)').matches;
      (this.tabPanels()?.nativeElement ?? this.document.getElementById(`recipe-panel-${tab}`))?.scrollIntoView({ block: 'start', behavior: reducedMotion ? 'auto' : 'smooth' });
    }, { injector: this.injector });
  }

  private alignTabPanels(smooth = true): void {
    const container = this.tabPanels()?.nativeElement;
    if (!container || !this.mobileLayout()) return;
    const index = this.detailTabs.findIndex(tab => tab.value === this.detailTab());
    this.tabScrollTarget = Math.abs(container.scrollLeft - index * container.clientWidth) < 1 ? null : this.detailTab();
    if (!this.tabScrollTarget) this.tabProgress.set(index);
    const reduced = this.document.defaultView?.matchMedia('(prefers-reduced-motion: reduce)').matches;
    container.scrollTo({ left: index * container.clientWidth, behavior: smooth && !reduced ? 'smooth' : 'instant' });
    this.updatePanelHeight();
  }

  onTabPanelsTouchStart(): void { this.tabScrollTarget = null; }

  private updatePanelHeight(): void {
    if (!this.mobileLayout()) return;
    const panel = this.document.getElementById(`recipe-panel-${this.detailTab()}`);
    if (panel) this.panelHeight.set(Math.ceil(panel.getBoundingClientRect().height));
  }

  onTabPanelsScroll(): void {
    const container = this.tabPanels()?.nativeElement;
    if (!this.mobileLayout() || !container?.clientWidth) return;
    this.tabProgress.set(Math.max(0, Math.min(this.detailTabs.length - 1, container.scrollLeft / container.clientWidth)));
    clearTimeout(this.tabScrollTimer);
    this.tabScrollTimer = setTimeout(() => this.onTabPanelsScrollEnd(), 140);
  }

  onTabPanelsScrollEnd(): void {
    clearTimeout(this.tabScrollTimer);
    const container = this.tabPanels()?.nativeElement;
    if (!this.mobileLayout() || !container?.clientWidth) return;
    const index = Math.max(0, Math.min(this.detailTabs.length - 1, Math.round(container.scrollLeft / container.clientWidth)));
    // Ignore interim scrollend events if a new navigation interrupted a scroll.
    if (Math.abs(container.scrollLeft - index * container.clientWidth) > 1) return;
    if (this.tabScrollTarget && this.tabScrollTarget !== this.detailTabs[index].value) return;
    this.tabScrollTarget = null;
    const changed = this.detailTab() !== this.detailTabs[index].value;
    this.detailTab.set(this.detailTabs[index].value);
    this.tabProgress.set(index);
    this.updatePanelHeight();
    if (changed && container.getBoundingClientRect().top < 106) container.scrollIntoView({ block: 'start', behavior: 'instant' });
  }

  onDetailTabKeydown(event: KeyboardEvent, index: number): void {
    let next: number;
    switch (event.key) {
      case 'ArrowRight': next = (index + 1) % this.detailTabs.length; break;
      case 'ArrowLeft': next = (index + this.detailTabs.length - 1) % this.detailTabs.length; break;
      case 'Home': next = 0; break;
      case 'End': next = this.detailTabs.length - 1; break;
      default: return;
    }
    event.preventDefault();
    this.selectDetailTab(this.detailTabs[next].value);
    this.document.getElementById(`recipe-tab-${this.detailTabs[next].value}`)?.focus();
  }

  formatRating(rating: number): string { return new Intl.NumberFormat('es', { maximumFractionDigits: 2 }).format(rating); }
  retryIngredients(): void {
    const recipe = this.view()?.recipe;
    this.ingredientService.error.set(false);
    if (recipe) void this.loadIngredients(recipe);
  }

  openShoppingDialog(recipe: Recipe): void {
    const view = this.view();
    if (!view || view.loading || view.error || view.recipe?.id !== recipe.id || !recipe.ingredientIds.length) return;
    const owner = this.auth.user()?.id;
    if (!owner) { this.login.open({ returnUrl: this.router.url }); return; }
    if (this.shoppingDialogOpen() || this.addingToShopping() || this.shopping.loading() || this.shopping.saving()
      || this.ingredientService.loading.isLoading('ingredients') || this.ingredientService.error()) return;
    if (recipe.status !== 'published' && !this.auth.canEdit()) return;
    if (this.shoppingSavePending() && this.shoppingPreview()?.ownerId === owner && this.shoppingPreview()?.recipeId === recipe.id) {
      this.shoppingDialogOpen.set(true); return;
    }
    const ids = [...new Set([...recipe.ingredientIds, ...Object.values(this.alternativeSelections())])];
    const ingredients = ids.flatMap(id => { const ingredient = this.ingredientService.getById(id); return ingredient ? [ingredient] : []; });
    if (recipe.ingredientIds.some(id => !ingredients.some(ingredient => ingredient.id === id))) {
      this.notifications.error('Faltan ingredientes por cargar. Recarga la receta e inténtalo de nuevo.'); return;
    }
    const rows = structuredClone(this.ingredientGroupsFor(recipe, ingredients)
      .flatMap(group => group.ingredients.map(row => ({ ...row, role: group.role }))));
    this.shoppingPreview.set({ recipeId: recipe.id, ownerId: owner, recipeName: recipe.name, servings: recipe.servings, rows });
    this.shoppingSelectedIds.set(rows.map(row => row.originalId)); this.shoppingDialogError.set('');
    this.shoppingDialogOpen.set(true);
  }

  closeShoppingDialog(): void {
    if (this.addingToShopping()) return;
    this.shoppingDialogOpen.set(false);
    if (!this.shoppingSavePending()) { this.shoppingPreview.set(null); this.shoppingSelectedIds.set([]); this.shoppingDialogError.set(''); }
  }

  async addIngredientsToShopping(recipe: Recipe, selectedIds: string[]): Promise<void> {
    const owner = this.auth.user()?.id, preview = this.shoppingPreview(), view = this.view();
    if (!owner || !preview || !this.shoppingDialogOpen() || preview.ownerId !== owner || preview.recipeId !== recipe.id
      || view?.recipe?.id !== recipe.id || view.loading || view.error || this.addingToShopping() || this.shopping.loading() || this.shopping.saving()
      || (view.recipe.status !== 'published' && !this.auth.canEdit())) return;
    const selected = new Set(this.shoppingSavePending() ? this.shoppingSelectedIds() : selectedIds);
    if (!selected.size || [...selected].some(id => !preview.rows.some(row => row.originalId === id))) return;
    const rows = preview.rows.filter(row => selected.has(row.originalId));
    this.shoppingSelectedIds.set(rows.map(row => row.originalId));
    const revision = this.shoppingRevision;
    const active = () => {
      const current = this.view();
      return !this.destroy.destroyed && revision === this.shoppingRevision && owner === this.auth.user()?.id
        && this.shoppingDialogOpen() && this.shoppingPreview() === preview
        && current?.recipe?.id === recipe.id && !current.loading && !current.error;
    };
    this.addingToShopping.set(true); this.shoppingDialogError.set('');
    try {
      await this.shopping.load();
      if (!active()) return;
      if (!this.shopping.ready()) throw new Error(this.shopping.error() || 'No se pudo cargar la lista de compra.');
      let saved: boolean;
      if (this.shoppingSavePending()) saved = await this.shopping.save();
      else saved = await this.shopping.addRecipeIngredients(rows);
      if (!active()) return;
      this.shoppingSavePending.set(!saved);
      if (saved) {
        this.addingToShopping.set(false); this.closeShoppingDialog();
        this.notifications.success('Ingredientes añadidos a la compra.');
      } else this.shoppingDialogError.set(this.shopping.saveError() || 'No se pudo guardar la compra. Reintenta el guardado.');
    } catch (error) {
      if (active()) this.shoppingDialogError.set((error as { message?: string })?.message || 'No se pudieron añadir los ingredientes a la compra.');
    } finally { if (active()) this.addingToShopping.set(false); }
  }

  private actionRecipe(id: string, allowUnpublished = false): Recipe | null {
    const view = this.view();
    return this.auth.user() && view?.recipe?.id === id && (view.recipe.status === 'published' || (allowUnpublished && this.auth.canEdit())) && !view.loading && !view.error ? view.recipe : null;
  }

  private activeInteraction(owner: string | undefined, id: string, revision: number): boolean {
    return !this.destroy.destroyed && !!owner && owner === this.auth.user()?.id && this.preferenceScope === owner + ':' + id && revision === this.preferenceRevision;
  }

  editRecipeSection(recipe: Recipe, section: RecipeFormSection): void {
    const view = this.view();
    if (!this.auth.canEdit() || this.savingStatus() || this.forms.saving() || view?.loading || view?.error || view?.recipe?.id !== recipe.id) return;
    this.forms.openForm('recipe', recipe, section);
  }

  async advanceStatus(recipe: Recipe): Promise<void> {
    const view = this.view();
    if (!this.auth.canEdit() || this.savingStatus() || this.forms.saving() || view?.loading || view?.error || view?.recipe?.id !== recipe.id) return;
    this.savingStatus.set(true); this.statusError.set('');
    try { await this.recipeService.advanceStatus(recipe); }
    catch (error) {
      if (this.view()?.recipe?.id === recipe.id) this.statusError.set((error as { message?: string })?.message || 'No se pudo cambiar el estado de la receta.');
    } finally { this.savingStatus.set(false); }
  }

  async loadPreferences(): Promise<void> {
    const recipe = this.view()?.recipe, owner = this.auth.user()?.id;
    if (!recipe || recipe.status !== 'published' || !owner) return;
    const revision = ++this.preferenceRevision;
    this.preferencesLoading.set(true); this.preferenceError.set('');
    try { await this.community.loadPreferences([recipe.id]); if (this.activeInteraction(owner, recipe.id, revision)) this.preferencesReady.set(true); }
    catch { if (this.activeInteraction(owner, recipe.id, revision)) this.preferenceError.set('No se pudieron cargar tus preferencias.'); }
    finally { if (this.activeInteraction(owner, recipe.id, revision)) this.preferencesLoading.set(false); }
  }

  async togglePreference(recipe: Recipe, field: 'favorite' | 'to_cook'): Promise<void> {
    if (!this.auth.user()) { this.login.open({ mode: 'register' }); return; }
    if (!this.actionRecipe(recipe.id) || !this.preferencesReady() || this.community.busy() || this.savingRating()) return;
    const owner = this.auth.user()?.id, revision = this.preferenceRevision;
    this.collectionError.set('');
    try { await this.community.setPreference(recipe.id, { [field]: !this.community.preference(recipe.id)[field] }, recipe.name); }
    catch (error) {
      if (this.activeInteraction(owner, recipe.id, revision)) {
        const message = (error as { message?: string })?.message || 'No se pudo guardar tu preferencia.';
        this.collectionError.set(message); this.notifications.error(message);
      }
    }
  }

  openRating(recipe: Recipe): void {
    if (!this.auth.user()) {
      const view = this.view();
      if (recipe.status !== 'published' || view?.recipe?.id !== recipe.id || view.loading || view.error) return;
      const returnUrl = this.router.serializeUrl(this.router.createUrlTree([], {
        relativeTo: this.route, queryParams: { rate: '1' }, queryParamsHandling: 'merge',
      }));
      this.login.open({ returnUrl });
      return;
    }
    if (!this.actionRecipe(recipe.id) || !this.preferencesReady() || this.isRating() || this.savingRating() || this.community.busy()) return;
    this.pendingAnnotation.set(null);
    this.ratingControl.setValue(this.community.preference(recipe.id).rating ?? 0);
    this.ratingError.set('');
    this.selectDetailTab('opinions');
    this.isRating.set(true);
  }

  setRating(value: number): void { if (!this.savingRating()) { this.ratingControl.setValue(value); this.ratingError.set(''); } }

  async saveRating(recipe: Recipe): Promise<void> {
    if (!this.actionRecipe(recipe.id) || !this.preferencesReady() || this.savingRating() || this.community.busy()) return;
    const rating = this.ratingControl.value;
    if (!Number.isInteger(rating) || rating < 1 || rating > 10) { this.ratingError.set('Selecciona de una a diez estrellas.'); return; }
    const owner = this.auth.user()?.id, revision = this.preferenceRevision;
    this.ratingError.set(''); this.savingRating.set(true);
    let saved = false;
    try {
      await this.community.setPreference(recipe.id, { rating });
      if (!this.activeInteraction(owner, recipe.id, revision)) return;
      saved = true;
      this.isRating.set(false); this.notifications.success('Valoración guardada.');
    } catch (error) { if (this.activeInteraction(owner, recipe.id, revision)) this.ratingError.set((error as { message?: string })?.message || 'No se pudo guardar la valoración.'); }
    finally { if (this.activeInteraction(owner, recipe.id, revision)) this.savingRating.set(false); }
    if (saved && owner && this.activeInteraction(owner, recipe.id, revision)) {
      this.pendingAnnotation.set({ owner, recipeId: recipe.id, revision });
      try { await this.recipeService.refresh(recipe.id); }
      catch { if (this.activeInteraction(owner, recipe.id, revision)) this.notifications.error('La puntuación está guardada, pero no se pudo actualizar la media. Recarga la receta.'); }
    }
  }

  private openPendingAnnotation(): void {
    const request = this.pendingAnnotation();
    if (!request) return;
    if (!this.activeInteraction(request.owner, request.recipeId, request.revision) || !this.actionRecipe(request.recipeId)) {
      this.pendingAnnotation.set(null); return;
    }
    if (this.isRating() || this.savingRating() || this.ratingDialog() || this.community.busy()
      || this.forms.saving() || this.savingStatus() || this.shoppingDialogOpen() || this.alternativesOpen()) return;
    const annotations = this.annotations();
    if (!annotations || !annotations.ownReady() || annotations.busy()) return;
    this.pendingAnnotation.set(null);
    if (!annotations.dialogOpen()) untracked(() => this.openCommunityAdvice(request.recipeId));
  }

  private openCommunityAdvice(recipeId: string): void {
    const owner = this.auth.user()?.id;
    if (!owner || this.view()?.recipe?.status !== 'published' || !this.actionRecipe(recipeId, true)) return;
    this.selectDetailTab('opinions');
    afterNextRender(() => {
      if (this.auth.user()?.id === owner && this.actionRecipe(recipeId, true)) this.annotations()?.open();
    }, { injector: this.injector });
  }

  async shareRecipe(recipe: Recipe): Promise<void> {
    if (this.sharing()) return;
    this.sharing.set(true);
    const url = new URL(`/recipes/${encodeURIComponent(recipe.id)}`, environment.publicSiteUrl);
    try {
      if (navigator.share) {
        try {
          await navigator.share({ title: recipe.name, url: url.href });
          return;
        } catch (error) {
          if (error instanceof Error && error.name === 'AbortError') return;
        }
      }
      try {
        await navigator.clipboard.writeText(url.href);
        this.notifications.success('Enlace de la receta copiado.');
      } catch {
        window.prompt('Copia este enlace para compartir la receta:', url.href);
      }
    } finally {
      this.sharing.set(false);
    }
  }

  ingredientGroupsFor(recipe: Recipe, ingredients: Ingredient[] | null) {
    return recipeIngredientDisplayGroups(recipe, ingredients ?? [], this.alternativeSelections());
  }
  hasAlternatives(recipe: Recipe): boolean { return Object.values(recipe.ingredientAlternatives ?? {}).some(options => options.length > 0); }

  selectAlternative(selection: RecipeAlternativeSelection): void {
    const recipe = this.view()?.recipe;
    if (!recipe || recipe.id !== selection.recipeId || !recipe.ingredientIds.includes(selection.originalId) || !this.ingredientService.getById(selection.ingredientId)) return;
    if (selection.ingredientId !== selection.originalId && !recipe.ingredientAlternatives?.[selection.originalId]?.some(option => option.ingredientId === selection.ingredientId)) return;
    this.alternativeSelections.update(current => {
      const next = { ...current };
      if (selection.originalId === selection.ingredientId) delete next[selection.originalId];
      else next[selection.originalId] = selection.ingredientId;
      return next;
    });
  }

  amountDisplay(amount: RecipeIngredientAmount | null, ingredient: Ingredient) {
    return recipeIngredientAmountDisplay(amount, ingredient);
  }

  durationLabel(minutes: number | null): string {
    if (minutes === null) return '—';
    const hours = Math.floor(minutes / 60);
    const remainingMinutes = minutes % 60;
    if (hours === 0) return `${minutes} min`;
    return remainingMinutes === 0 ? `${hours} h` : `${hours} h ${remainingMinutes} min`;
  }

  photoClass(recipe: Recipe): string { return mealPhotoClass(recipe.mealTypes[0]); }

  currentPhoto(recipe: Recipe): RecipePhoto | undefined {
    const photos = recipe.photos ?? [];
    return photos.length ? photos[this.activePhotoIndex % photos.length] : undefined;
  }

  changePhoto(recipe: Recipe, direction: number, event: Event): void {
    event.stopPropagation();
    if (event instanceof KeyboardEvent) event.preventDefault();
    const count = recipe.photos?.length ?? 0;
    if (count) this.activePhotoIndex = (this.activePhotoIndex + direction + count) % count;
  }

  openLightbox(event: Event): void {
    event.stopPropagation();
    if (event instanceof KeyboardEvent) event.preventDefault();
    this.lightboxOpen = true;
  }

  cuisineFlag(cuisine: CuisineType): string { return cuisineFlag(cuisine); }


}

