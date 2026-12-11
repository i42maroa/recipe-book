import { RecipeCommunityComponent } from '../../components/recipe-community/recipe-community.component';
import { AuthService } from '../../services/auth.service';
import { ingredientAmountLabel } from '../../utils/ingredient-measures.utils';
import { environment } from '../../../environments/environment';
import { recipeToolIcon, cuisineFlag, mealPhotoClass } from '../../utils/recipe-display.utils';
import { AsyncPipe } from '@angular/common';
import { Component, DestroyRef, ElementRef, Injector, afterNextRender, computed, effect, inject, signal, untracked, viewChild } from '@angular/core';
import { FormControl } from '@angular/forms';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { catchError, combineLatest, distinctUntilChanged, from, map, of, shareReplay, startWith, Subject, switchMap } from 'rxjs';
import { ButtonComponent } from '../../components/shared/button/button.component';
import { CuisineType, Ingredient, Recipe, RecipePhoto } from '../../models/recipe.model';
import { IngredientService } from '../../services/ingredient.service';
import { RecipeService } from '../../services/recipe.service';
import { RecipeDetailActionsService } from '../../services/recipe-detail-actions.service';
import { NotificationService } from '../../services/notification.service';
import { CommunityService } from '../../services/community.service';
import { MealIconComponent } from '../../components/shared/meal-icon/meal-icon.component';
import { IconComponent } from '../../components/shared/icon/icon.component';
import { DifficultyTonePipe } from '../../pipes/difficulty-tone.pipe';
import { PhotoLightboxComponent } from '../../components/shared/photo-lightbox/photo-lightbox.component';
import { NotFoundPageComponent } from '../not-found/not-found-page.component';
import { isUuid } from '../../utils/uuid.utils';
import { SkeletonComponent } from '../../components/shared/skeleton/skeleton.component';
import { groupRecipeIngredients } from '../../utils/recipe-ingredients.utils';
import { RecipeAlternativesDialogComponent } from '../../components/recipe-alternatives-dialog/recipe-alternatives-dialog.component';
import { RecipePlanningDialogComponent } from '../../components/recipe-planning-dialog/recipe-planning-dialog.component';
import { MEAL_SLOTS, ScheduledRecipeAddition } from '../../models/scheduled-meal.model';

@Component({
  selector: 'app-recipe-detail-page',
  standalone: true,
  imports: [RecipeCommunityComponent, AsyncPipe, RouterLink, ButtonComponent, MealIconComponent, IconComponent, DifficultyTonePipe, PhotoLightboxComponent, NotFoundPageComponent, SkeletonComponent, RecipePlanningDialogComponent, RecipeAlternativesDialogComponent],
  templateUrl: './recipe-detail-page.component.html',
  styleUrl: './recipe-detail-page.component.css',
})
export class RecipeDetailPageComponent {
  readonly toolIcon = recipeToolIcon;
  activePhotoIndex = 0;
  lightboxOpen = false;
  readonly sharing = signal(false);
  readonly isRating = signal(false);
  readonly savingRating = signal(false);
  readonly ratingControl = new FormControl(0, { nonNullable: true });
  readonly ratingOptions = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
  readonly preferencesReady = signal(false);
  readonly preferencesLoading = signal(false);
  readonly preferenceError = signal('');
  readonly community = inject(CommunityService);
  private preferenceScope = '';
  private preferenceRevision = 0;
  private readonly ratingForm = viewChild<ElementRef<HTMLElement>>('ratingForm');
  private readonly annotations = viewChild(RecipeCommunityComponent);
  private readonly injector = inject(Injector);
  private readonly destroy = inject(DestroyRef);
  private readonly router = inject(Router);
  readonly planningOpen = signal(false);
  readonly alternativesOpen = signal(false);
  readonly lastPlanned = signal<ScheduledRecipeAddition | null>(null);
  readonly planningMessage = computed(() => {
    const result = this.lastPlanned();
    if (!result) return '';
    const slot = MEAL_SLOTS.find(item => item.id === result.meal.slot)?.label.toLowerCase();
    const date = new Intl.DateTimeFormat('es', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' })
      .format(new Date(`${result.meal.date}T00:00:00Z`));
    return `${result.added ? 'Receta añadida' : 'La receta ya estaba añadida'} ${slot === 'desayuno' ? 'al desayuno' : `a la ${slot}`} del ${date}.`;
  });
  private readonly route = inject(ActivatedRoute);
  private readonly ratingRequested = toSignal(this.route.queryParamMap.pipe(map(params => params.get('rate') === '1'), distinctUntilChanged()), { initialValue: false });
  private readonly recipeService = inject(RecipeService);
  private readonly actions = inject(RecipeDetailActionsService);
  readonly ingredientService = inject(IngredientService);
  private readonly notifications = inject(NotificationService);
  readonly auth = inject(AuthService);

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

      this.planningOpen.set(false); this.lastPlanned.set(null);
      this.alternativesOpen.set(false);
      return isUuid(id) ? from(this.recipeService.loadRecipe(id)).pipe(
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
  readonly personalPending = computed(() => {
    const recipe = this.view()?.recipe;
    return !!this.auth.user() && this.preferencesReady() && recipe?.status === 'published' && this.community.preference(recipe.id).to_cook;
  });
  readonly preparationSteps = computed(() => this.view()?.recipe?.steps.filter(step => step.trim()) ?? []);

  constructor() {
    const destroyRef = this.destroy;
    let audience = this.auth.canEdit() ? this.auth.user()?.id : undefined;
    effect(() => {
      const current = this.auth.canEdit() ? this.auth.user()?.id : undefined;
      if (current !== audience) { audience = current; untracked(() => this.retries.next()); }
    });
    let planningOwner = this.auth.user()?.id;
    effect(() => {
      const view = this.view();
      const owner = this.auth.user()?.id;
      if (owner !== planningOwner) { planningOwner = owner; this.planningOpen.set(false); this.lastPlanned.set(null); }
      this.actions.recipeId.set(view && !view.loading && !view.error ? view.recipe?.id ?? null : null);
      this.actions.busy.set(this.planningOpen() || this.savingRating() || this.community.busy() || !!this.annotations()?.dialogOpen() || !!this.annotations()?.busy());
      this.actions.preferencesReady.set(this.preferencesReady());
      this.actions.annotationReady.set(this.annotations()?.ownReady() ?? false);
      this.actions.hasAnnotation.set(!!this.annotations()?.ownComment());
      if (!this.auth.canEdit()) { this.planningOpen.set(false); this.lastPlanned.set(null); }
    });
    effect(() => {
      const view = this.view(), owner = this.auth.user()?.id;
      const recipe = view && !view.loading && !view.error ? view.recipe : null;
      const scope = owner && recipe?.status === 'published' ? owner + ':' + recipe.id : '';
      if (scope === this.preferenceScope) return;
      this.preferenceScope = scope; this.preferenceRevision++;
      this.preferencesReady.set(false); this.preferencesLoading.set(false); this.preferenceError.set(''); this.isRating.set(false); this.savingRating.set(false);
      if (scope) untracked(() => { void this.loadPreferences(); });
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
      if (this.actionRecipe(id, true)) this.annotations()?.open();
    });
    this.actions.pending$.pipe(takeUntilDestroyed()).subscribe(id => {
      const recipe = this.actionRecipe(id); if (recipe) void this.togglePreference(recipe, 'to_cook');
    });
    this.actions.planning$.pipe(takeUntilDestroyed()).subscribe(id => {
      const view = this.view();
      if (this.auth.canEdit() && view?.recipe?.id === id && !view.loading && !view.error) {
        this.planningOpen.set(true);
      }
    });
    destroyRef.onDestroy(() => { this.actions.recipeId.set(null); this.actions.busy.set(false); this.actions.preferencesReady.set(false); this.actions.annotationReady.set(false); this.actions.hasAnnotation.set(false); });
    void this.ingredientService.ensureLoaded().catch(() => undefined);
  }

  retry(): void { this.retries.next(); }
  retryIngredients(): void { void this.ingredientService.refresh().catch(() => undefined); }

  private actionRecipe(id: string, allowUnpublished = false): Recipe | null {
    const view = this.view();
    return this.auth.user() && view?.recipe?.id === id && (view.recipe.status === 'published' || (allowUnpublished && this.auth.canEdit())) && !view.loading && !view.error ? view.recipe : null;
  }

  private activeInteraction(owner: string | undefined, id: string, revision: number): boolean {
    return !this.destroy.destroyed && !!owner && owner === this.auth.user()?.id && this.preferenceScope === owner + ':' + id && revision === this.preferenceRevision;
  }

  async loadPreferences(): Promise<void> {
    const recipe = this.view()?.recipe, owner = this.auth.user()?.id;
    if (!recipe || recipe.status !== 'published' || !owner) return;
    const revision = ++this.preferenceRevision;
    this.preferencesLoading.set(true); this.preferenceError.set('');
    try { await this.community.load(); if (this.activeInteraction(owner, recipe.id, revision)) this.preferencesReady.set(true); }
    catch { if (this.activeInteraction(owner, recipe.id, revision)) this.preferenceError.set('No se pudieron cargar tus preferencias.'); }
    finally { if (this.activeInteraction(owner, recipe.id, revision)) this.preferencesLoading.set(false); }
  }

  async togglePreference(recipe: Recipe, field: 'favorite' | 'to_cook'): Promise<void> {
    if (!this.auth.user()) { await this.router.navigate(['/login']); return; }
    if (!this.actionRecipe(recipe.id) || !this.preferencesReady() || this.community.busy() || this.savingRating()) return;
    const owner = this.auth.user()?.id, revision = this.preferenceRevision;
    try { await this.community.setPreference(recipe.id, { [field]: !this.community.preference(recipe.id)[field] }, recipe.name); }
    catch (error) { if (this.activeInteraction(owner, recipe.id, revision)) this.notifications.error((error as { message?: string })?.message || 'No se pudo guardar tu preferencia.'); }
  }

  openRating(recipe: Recipe): void {
    if (!this.actionRecipe(recipe.id) || !this.preferencesReady() || this.savingRating() || this.community.busy()) return;
    this.ratingControl.setValue(this.community.preference(recipe.id).rating ?? 0);
    this.isRating.set(true);
    afterNextRender(() => {
      const form = this.ratingForm()?.nativeElement;
      form?.focus({ preventScroll: true }); form?.scrollIntoView({ block: 'center' });
    }, { injector: this.injector });
  }

  setRating(value: number): void { if (!this.savingRating()) this.ratingControl.setValue(value); }

  async saveRating(recipe: Recipe): Promise<void> {
    if (!this.actionRecipe(recipe.id) || !this.preferencesReady() || this.savingRating() || this.community.busy()) return;
    const rating = this.ratingControl.value;
    if (!Number.isInteger(rating) || rating < 1 || rating > 10) { this.notifications.error('Selecciona de una a diez estrellas.'); return; }
    const owner = this.auth.user()?.id, revision = this.preferenceRevision;
    this.savingRating.set(true);
    try {
      await this.community.setPreference(recipe.id, { rating });
      if (!this.activeInteraction(owner, recipe.id, revision)) return;
      this.isRating.set(false); this.notifications.success('Valoración guardada.');
      try { await this.recipeService.refresh(recipe.id); }
      catch { if (this.activeInteraction(owner, recipe.id, revision)) this.notifications.error('La puntuación está guardada, pero no se pudo actualizar la media. Recarga la receta.'); }
    } catch (error) { if (this.activeInteraction(owner, recipe.id, revision)) this.notifications.error((error as { message?: string })?.message || 'No se pudo guardar la valoración.'); }
    finally { if (this.activeInteraction(owner, recipe.id, revision)) this.savingRating.set(false); }
  }

  recipePlanned(result: ScheduledRecipeAddition): void {
    this.lastPlanned.set(result); this.planningOpen.set(false);
    this.notifications.success(this.planningMessage());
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
    const selectedIds = new Set(recipe.ingredientIds);
    return groupRecipeIngredients((ingredients ?? []).filter(ingredient => selectedIds.has(ingredient.id)), recipe.ingredientRoles);
  }
  hasAlternatives(recipe: Recipe): boolean { return Object.values(recipe.ingredientAlternatives ?? {}).some(options => options.length > 0); }

  amountLabel(recipe: Recipe, ingredientId: string): string | null {
    const amount = recipe.ingredientAmounts?.[ingredientId];
    if (!amount) return null;
    return ingredientAmountLabel(amount, true, this.ingredientService.getById(ingredientId));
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

