import { RecipeListPage, RecipeListService } from '../../services/recipe-list.service';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { RecipeCard } from '../../models/recipe-card.model';
import { LoadingService } from '../../services/loading.service';
import { AuthService } from '../../services/auth.service';
import { LoginDialogService } from '../../services/login-dialog.service';
import { CommunityService } from '../../services/community.service';
﻿import { AsyncPipe, DOCUMENT, ViewportScroller } from '@angular/common';
import { Component, DestroyRef, ElementRef, computed, effect, inject, signal, untracked, viewChild } from '@angular/core';
import { FormBuilder, ReactiveFormsModule } from '@angular/forms';
import { ActivatedRoute, NavigationStart, Router, Scroll } from '@angular/router';
import { BehaviorSubject, of, switchMap, tap } from 'rxjs';
import { RecipeCardComponent } from '../../components/recipe-card/recipe-card.component';
import { ButtonComponent } from '../../components/shared/button/button.component';
import { MealType, RecipeDifficulty } from '../../models/recipe.model';
import { RecipeFilters, RecipeService } from '../../services/recipe.service';
import { IngredientService } from '../../services/ingredient.service';
import { FormService } from '../../services/form.service';
import { IconComponent } from '../../components/shared/icon/icon.component';
import { MIN_SEARCH_LENGTH } from '../../utils/search.utils';
import { SkeletonComponent } from '../../components/shared/skeleton/skeleton.component';
import { MealIconComponent } from '../../components/shared/meal-icon/meal-icon.component';
import { SearchFilterComponent } from '../../components/shared/filters/search-filter/search-filter.component';
import { SelectFilterComponent } from '../../components/shared/filters/select-filter/select-filter.component';
import { RECIPE_SORT_OPTIONS } from '../../components/shared/filters/recipe-filter-options';
import { IngredientFilterComponent } from '../../components/shared/filters/ingredient-filter/ingredient-filter.component';
import { DifficultySliderComponent } from '../../components/shared/filters/difficulty-slider/difficulty-slider.component';
import { TimeFilterComponent } from '../../components/shared/filters/time-filter/time-filter.component';
import { RecipeTimeFilter, RECIPE_TIME_FILTER_LABELS, parseRecipeTimeFilter } from '../../utils/recipe-filters.utils';
import { IngredientTagComponent } from '../../components/shared/ingredient-tag/ingredient-tag.component';
import { DifficultyTonePipe } from '../../pipes/difficulty-tone.pipe';

@Component({
  selector: 'app-recipes-page',
  standalone: true,
  imports: [AsyncPipe, ReactiveFormsModule, SearchFilterComponent, SelectFilterComponent, IngredientFilterComponent, IngredientTagComponent, DifficultyTonePipe, DifficultySliderComponent, TimeFilterComponent, RecipeCardComponent, ButtonComponent, IconComponent, MealIconComponent, SkeletonComponent],
  templateUrl: './recipes-page.component.html',
  styleUrl: './recipes-page.component.css',
})
export class RecipesPageComponent {
  private readonly recipeService = inject(RecipeService);
  private readonly ingredientService = inject(IngredientService);
  readonly ingredientIndex$ = this.ingredientService.ingredientIndex$;
  readonly appliedFilters = signal<RecipeFilters | null>(null);
  readonly timeFilterLabels = RECIPE_TIME_FILTER_LABELS;
  readonly list = inject(RecipeListService);
  private readonly viewport = inject(ViewportScroller);
  private readonly view = inject(DOCUMENT).defaultView;
  private readonly destroyRef = inject(DestroyRef);
  private navigationReady = false;
  private pageReady = false;
  private restored = false;
  private scrollToResults = false;
  private readonly results = viewChild<ElementRef<HTMLElement>>('recipeResults');
  private readonly resultsHeading = viewChild<ElementRef<HTMLElement>>('recipeResultsHeading');
  private readonly additionalFilters = viewChild<ElementRef<HTMLElement>>('additionalFilters');
  private filterScrollFrame: number | null = null;
  private filterScrollRequested = false;
  private scrollFrame: number | null = null;
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly fb = inject(FormBuilder);
  readonly categories = [
    { type: 'Desayuno', label: 'Desayunos' },
    { type: 'Entrante', label: 'Aperitivos' },
    { type: 'Plato', label: 'Platos principales' },
    { type: 'Postre', label: 'Postres' },
  ] as const;
  readonly selectedCategories = signal<MealType[]>([]);
  readonly searchMode = signal(false);
  readonly showResults = computed(() => this.selectedCategories().length > 0 || this.searchMode());
  readonly categoryLabel = computed(() => this.categories.filter(category => this.selectedCategories().includes(category.type)).map(category => category.label).join(' · ') || 'Resultados de búsqueda');
  private readonly categorySubject = new BehaviorSubject(false);
  private appliedBrowseKey: string | undefined;
  readonly auth = inject(AuthService);
  private readonly login = inject(LoginDialogService);
  readonly community = inject(CommunityService);
  readonly preferencesReady = signal(false);
  readonly preferenceError = signal('');
  private preferenceOwner: string | null | undefined;
  private preferenceIds = '';
  private readonly visiblePreferenceIds = signal<string[]>([]);
  private preferenceRevision = 0;
  readonly forms = inject(FormService);
  readonly loading = inject(LoadingService);
  readonly statsError = signal(false);

  readonly search = this.fb.nonNullable.control(this.list.searchInput);
  readonly searchBy = signal<'name' | 'ingredients'>(this.route.snapshot.queryParamMap.get('ingredients') && !this.route.snapshot.queryParamMap.get('q') ? 'ingredients' : 'name');
  readonly draftCategories = signal<MealType[]>([]);
  readonly draftDifficulty = signal<RecipeDifficulty | ''>('');
  readonly draftTime = signal<RecipeTimeFilter>('');
  readonly moreFiltersOpen = signal(false);
  readonly entryIngredientIds = signal<string[]>([]);
  readonly entrySearchError = signal(false);
  readonly ingredientFilter = this.fb.nonNullable.control<string[]>(this.list.filters.ingredientIds ?? []);
  readonly statusFilter = this.fb.nonNullable.control(this.auth.canEdit() ? this.route.snapshot.queryParamMap.get('status') ?? this.list.filters.pending : 'done');
  readonly sortFilter = this.fb.nonNullable.control(this.list.filters.sort);
  readonly sortOptions = RECIPE_SORT_OPTIONS;
  
  readonly stats$ = this.recipeService.stats$;
  readonly statusStats = [
    { value: 'draft', label: 'Creadas', icon: 'edit', tone: 'stat-blue' },
    { value: 'pending', label: 'Por probar', icon: 'pending', tone: 'stat-peach' },
    { value: 'done', label: 'Hechas', icon: 'check', tone: 'stat-green' },
  ] as const;
  readonly page$ = this.categorySubject.pipe(
    switchMap(category => category ? this.list.page$ : of<RecipeListPage>({ items: [], total: 0, nextOffset: 0, loading: false, error: false })),
    tap((page) => {
      if (!page.loading) {
        const ids = page.items.map(recipe => recipe.id);
        if (JSON.stringify(ids) !== JSON.stringify(this.visiblePreferenceIds())) this.visiblePreferenceIds.set(ids);
      }
      this.pageReady = !page.loading;
      this.restoreScroll();
    }),
  );

  constructor() {
    effect(() => {
      if (this.draftCategories().length || this.draftDifficulty() || this.draftTime() || this.entryIngredientIds().length) this.entrySearchError.set(false);
    });
    effect(() => {
      const owner = this.auth.user()?.id ?? null;
      const ids = JSON.stringify(this.visiblePreferenceIds());
      if (!this.showResults()) {
        this.preferenceOwner = undefined; this.preferenceRevision++;
        this.preferencesReady.set(false); this.preferenceError.set('');
        return;
      }
      if (owner === this.preferenceOwner && ids === this.preferenceIds) return;
      this.preferenceOwner = owner; this.preferenceIds = ids; this.preferenceRevision++;
      this.preferencesReady.set(false); this.preferenceError.set('');
      if (owner) untracked(() => { void this.loadPreferences(); });
    });
    let audience = this.auth.canEdit() ? this.auth.user()?.id : undefined;
    effect(() => {
      const current = this.auth.canEdit() ? this.auth.user()?.id : undefined;
      if (current !== audience) {
        audience = current;
        untracked(() => {
          const filters = this.list.filters;
          this.appliedBrowseKey = undefined;
          this.applyCategories(this.parseCategories(Array.isArray(filters.mealType) ? filters.mealType.join(',') : filters.mealType), filters.search, filters.ingredientIds ?? [], filters.difficulty ?? '', filters.time ?? '');
        });
      }
    });
    this.route.queryParamMap.pipe(takeUntilDestroyed()).subscribe(params => {
      const ingredients = [...new Set((params.get('ingredients') ?? '').split(',').map(id => id.trim()).filter(Boolean))];
      const difficulty = (['Fácil', 'Media', 'Difícil'] as const).find(value => value === params.get('difficulty')) ?? '';
      this.applyCategories(this.parseCategories(params.get('type') ?? ''), params.get('q') ?? '', ingredients, difficulty, parseRecipeTimeFilter(params.get('time')));
    });
    this.sortFilter.valueChanges.pipe(takeUntilDestroyed()).subscribe(sort => {
      if (this.showResults()) this.list.setFilters({ ...this.list.filters, sort });
    });
    this.router.events.pipe(takeUntilDestroyed()).subscribe((event) => {
      if (event instanceof NavigationStart) this.list.scrollPosition = this.viewport.getScrollPosition();
      if (event instanceof Scroll) { this.navigationReady = true; this.restoreScroll(); }
    });
    this.destroyRef.onDestroy(() => {
      if (this.scrollFrame !== null) this.view?.cancelAnimationFrame(this.scrollFrame);
      if (this.filterScrollFrame !== null) this.view?.cancelAnimationFrame(this.filterScrollFrame);
    });
  }

  toggleMoreFilters(): void {
    this.moreFiltersOpen.set(!this.moreFiltersOpen());
    this.filterScrollRequested = this.moreFiltersOpen();
    if (this.filterScrollFrame !== null) { this.view?.cancelAnimationFrame(this.filterScrollFrame); this.filterScrollFrame = null; }
    if (!this.moreFiltersOpen() || !this.view?.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    this.filterScrollFrame = this.view?.requestAnimationFrame(() => {
      this.filterScrollFrame = null;
      this.scrollToExpandedFilters();
    }) ?? null;
  }

  onFiltersTransitionEnd(event: TransitionEvent): void {
    if (event.target === event.currentTarget && event.propertyName === 'grid-template-rows') this.scrollToExpandedFilters();
  }

  private scrollToExpandedFilters(): void {
    if (!this.filterScrollRequested || this.destroyRef.destroyed || !this.moreFiltersOpen()) return;
    this.filterScrollRequested = false;
    const behavior = this.view?.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth';
    this.additionalFilters()?.nativeElement.scrollIntoView({ behavior, block: 'start' });
  }

  setSearchBy(mode: 'name' | 'ingredients'): void {
    this.searchBy.set(mode);
  }

  selectCategory(category: MealType): void {
    this.draftCategories.set(this.draftCategories().includes(category) ? [] : [category]);
    this.navigateSearch(true, true);
  }

  searchIngredients(ids: string[]): void {
    this.entryIngredientIds.set(ids);
    this.navigateSearch(false, true);
  }

  searchRecipes(): void { this.navigateSearch(true); }

  private navigateSearch(scrollToResults: boolean, allowEmpty = false): void {
    const ingredients = this.entryIngredientIds();
    const query = this.search.value.trim();
    const term = query.length >= MIN_SEARCH_LENGTH ? query : '';
    const valid = !!term || this.draftCategories().length > 0 || !!this.draftDifficulty() || !!this.draftTime() || ingredients.length > 0 || !!this.adminStatus();
    this.entrySearchError.set(!valid && !allowEmpty);
    if (!valid && !allowEmpty) return;
    this.scrollToResults = valid && scrollToResults;
    this.restored = false;
    this.navigationReady = false;
    void this.router.navigate(['/recipes'], { scroll: 'manual', replaceUrl: !scrollToResults && !!this.route.snapshot.queryParamMap.get('q'), queryParams: {
      q: term || null,
      type: this.draftCategories().join(',') || null, difficulty: this.draftDifficulty() || null,
      ingredients: ingredients.length ? ingredients.join(',') : null,
      time: this.draftTime() || null,
      status: this.auth.canEdit() ? this.route.snapshot.queryParamMap.get('status') ?? null : null,
    } });
  }

  private parseCategories(value: string): MealType[] {
    for (const type of value.split(',')) {
      const category = this.categories.find(category => category.type === type.trim());
      if (category) return [category.type];
    }
    return [];
  }

  private applyCategories(categories: MealType[], query: string, ingredients: string[], difficulty: RecipeDifficulty | '', time: RecipeTimeFilter): void {
    const term = query.trim().length >= MIN_SEARCH_LENGTH ? query.trim() : '';
    const status = this.adminStatus();
    const pending = status ?? (this.auth.canEdit() ? 'all' : 'done');
    const key = JSON.stringify([categories, term, [...ingredients].sort(), difficulty, time, pending]);
    if (key === this.appliedBrowseKey) return;
    this.appliedBrowseKey = key;
    const hasCriteria = categories.length > 0 || !!term || !!difficulty || !!time || ingredients.length > 0 || !!status;
    if (!hasCriteria) this.scrollToResults = false;
    this.search.setValue(term, { emitEvent: false }); this.list.searchInput = term;
    this.entrySearchError.set(false);
    this.draftCategories.set([...categories]); this.draftDifficulty.set(difficulty); this.entryIngredientIds.set(ingredients);
    this.draftTime.set(time);
    if (difficulty || time) this.moreFiltersOpen.set(true);
    // Disconnect before changing filters so leaving a category cannot start an
    // unfiltered request while Angular is still removing the results view.
    this.categorySubject.next(false);
    const previous = this.list.filters;
    const previousCategories = this.parseCategories(Array.isArray(previous.mealType) ? previous.mealType.join(',') : previous.mealType);
    const restoring = JSON.stringify(categories) === JSON.stringify(previousCategories) && term === previous.search && difficulty === previous.difficulty && time === (previous.time ?? '')
      && JSON.stringify([...ingredients].sort()) === JSON.stringify([...(previous.ingredientIds ?? [])].sort());
    this.sortFilter.setValue(restoring ? previous.sort : 'recent', { emitEvent: false });
    this.ingredientFilter.setValue(ingredients, { emitEvent: false });
    this.statusFilter.setValue(pending, { emitEvent: false });
    this.selectedCategories.set([...categories]);
    this.searchMode.set(!categories.length && hasCriteria);
    this.pageReady = !this.showResults(); this.restored = false; this.navigationReady = false;
    if (this.scrollFrame !== null) { this.view?.cancelAnimationFrame(this.scrollFrame); this.scrollFrame = null; }
    const filters: RecipeFilters = { search: term, pending, sort: this.sortFilter.value, mealType: categories, difficulty, ingredientIds: ingredients, ...(time ? { time } : {}) };
    this.list.setFilters(filters);
    this.appliedFilters.set(filters);
    if (ingredients.length) void this.ingredientService.ensureLoaded().catch(() => undefined);
    this.categorySubject.next(hasCriteria);
    this.retryStats();
  }

  private restoreScroll(): void {
    if (this.restored || this.scrollFrame !== null || !this.navigationReady || !this.pageReady) return;
    this.scrollFrame = this.view?.requestAnimationFrame(() => {
      this.scrollFrame = null;
      if (this.destroyRef.destroyed || !this.pageReady) return;
      if (this.scrollToResults) {
        const container = this.results()?.nativeElement;
        const target = this.resultsHeading()?.nativeElement ?? container?.querySelector<HTMLElement>('app-recipe-card') ?? container;
        if (!target) return;
        const behavior = this.view?.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth';
        target.scrollIntoView({ behavior, block: 'start' });
        this.scrollToResults = false;
      } else {
        this.viewport.scrollToPosition(this.list.scrollPosition);
      }
      this.restored = true;
    }) ?? null;
  }

  retryStats(): void {
    this.statsError.set(false);
    if (!this.auth.canEdit()) return;
    void this.recipeService.loadStats().catch(() => this.statsError.set(true));
  }

  private adminStatus(): 'draft' | 'pending' | 'done' | undefined {
    if (!this.auth.canEdit()) return undefined;
    const status = this.route.snapshot.queryParamMap.get('status');
    return this.statusStats.find(stat => stat.value === status)?.value;
  }

  loadMore(): void {
    if (this.showResults()) this.list.loadMore();
  }

  showRecipes(status: 'draft' | 'pending' | 'done'): void {
    if (!this.auth.canEdit()) return;
    this.scrollToResults = true;
    this.restored = false;
    this.navigationReady = false;
    void this.router.navigate([], { relativeTo: this.route, scroll: 'manual', queryParams: { status }, queryParamsHandling: 'merge' });
  }

  showRecipe(recipe: RecipeCard): void {
    void this.router.navigate(['/recipes', recipe.id]);
  }

  async loadPreferences(): Promise<void> {
    const owner = this.auth.user()?.id, revision = ++this.preferenceRevision;
    if (!owner) return;
    this.preferenceError.set('');
    try { await this.community.loadPreferences(this.visiblePreferenceIds()); if (this.activePreferences(owner, revision)) this.preferencesReady.set(true); }
    catch { if (this.activePreferences(owner, revision)) this.preferenceError.set('No se pudieron cargar tus preferencias.'); }
  }

  async togglePreference(recipe: RecipeCard, field: 'favorite' | 'to_cook'): Promise<void> {
    if (!this.auth.user()) { this.login.open(); return; }
    if (recipe.status !== 'published' || !this.preferencesReady() || this.community.busy()) return;
    const owner = this.auth.user()!.id, revision = this.preferenceRevision;
    this.preferenceError.set('');
    try { await this.community.setPreference(recipe.id, { [field]: !this.community.preference(recipe.id)[field] }, recipe.name); }
    catch (error) { if (this.activePreferences(owner, revision)) this.preferenceError.set((error as { message?: string })?.message || 'No se pudo actualizar tu preferencia.'); }
  }

  private activePreferences(owner: string, revision: number): boolean {
    return !this.destroyRef.destroyed && owner === this.auth.user()?.id && revision === this.preferenceRevision;
  }
}




