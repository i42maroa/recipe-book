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
import { BehaviorSubject, Subject, debounceTime, filter, map, of, startWith, switchMap, tap } from 'rxjs';
import { RecipeCardComponent } from '../../components/recipe-card/recipe-card.component';
import { ButtonComponent } from '../../components/shared/button/button.component';
import { MealType, RecipeDifficulty } from '../../models/recipe.model';
import { RecipeService } from '../../services/recipe.service';
import { FormService } from '../../services/form.service';
import { IconComponent } from '../../components/shared/icon/icon.component';
import { MIN_SEARCH_LENGTH, isCompleteSearch } from '../../utils/search.utils';
import { SkeletonComponent } from '../../components/shared/skeleton/skeleton.component';
import { MealIconComponent } from '../../components/shared/meal-icon/meal-icon.component';
import { SearchFilterComponent } from '../../components/shared/filters/search-filter/search-filter.component';
import { SelectFilterComponent } from '../../components/shared/filters/select-filter/select-filter.component';
import { RECIPE_SORT_OPTIONS } from '../../components/shared/filters/recipe-filter-options';
import { IngredientFilterComponent } from '../../components/shared/filters/ingredient-filter/ingredient-filter.component';
import { DifficultySliderComponent } from '../../components/shared/filters/difficulty-slider/difficulty-slider.component';

@Component({
  selector: 'app-recipes-page',
  standalone: true,
  imports: [AsyncPipe, ReactiveFormsModule, SearchFilterComponent, SelectFilterComponent, IngredientFilterComponent, DifficultySliderComponent, RecipeCardComponent, ButtonComponent, IconComponent, MealIconComponent, SkeletonComponent],
  templateUrl: './recipes-page.component.html',
  styleUrl: './recipes-page.component.css',
})
export class RecipesPageComponent {
  private readonly recipeService = inject(RecipeService);
  readonly list = inject(RecipeListService);
  private readonly viewport = inject(ViewportScroller);
  private readonly view = inject(DOCUMENT).defaultView;
  private readonly destroyRef = inject(DestroyRef);
  private navigationReady = false;
  private pageReady = false;
  private restored = false;
  private scrollToResults = false;
  private readonly results = viewChild<ElementRef<HTMLElement>>('recipeResults');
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
  readonly selectedCategory = signal<MealType | ''>(this.categories.find(category => category.type === this.route.snapshot.queryParamMap.get('type'))?.type ?? '');
  readonly searchMode = signal(false);
  readonly showResults = computed(() => !!this.selectedCategory() || this.searchMode());
  readonly categoryLabel = computed(() => this.categories.find(category => category.type === this.selectedCategory())?.label ?? 'Resultados de búsqueda');
  private readonly categorySubject = new BehaviorSubject<MealType | 'search' | ''>('');
  private appliedBrowseKey: string | undefined;
  readonly auth = inject(AuthService);
  private readonly login = inject(LoginDialogService);
  readonly community = inject(CommunityService);
  readonly preferencesReady = signal(false);
  readonly preferenceError = signal('');
  private preferenceOwner: string | null | undefined;
  private preferenceRevision = 0;
  readonly forms = inject(FormService);
  readonly loading = inject(LoadingService);
  readonly statsError = signal(false);

  readonly search = this.fb.nonNullable.control(this.list.searchInput);
  readonly draftCategory = signal<MealType | ''>('');
  readonly draftDifficulty = signal<RecipeDifficulty | ''>('');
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
  private readonly nameSearchReset = new Subject<void>();
  readonly page$ = this.categorySubject.pipe(
    switchMap(category => category ? this.list.page$ : of<RecipeListPage>({ items: [], total: 0, nextOffset: 0, loading: false, error: false })),
    tap((page) => {
      this.pageReady = !page.loading;
      this.restoreScroll();
    }),
  );

  constructor() {
    effect(() => {
      if (this.draftCategory() || this.draftDifficulty() || this.entryIngredientIds().length) this.entrySearchError.set(false);
    });
    effect(() => {
      const owner = this.auth.user()?.id ?? null;
      if (!this.showResults()) {
        this.preferenceOwner = undefined; this.preferenceRevision++;
        this.preferencesReady.set(false); this.preferenceError.set('');
        return;
      }
      if (owner === this.preferenceOwner) return;
      this.preferenceOwner = owner; this.preferenceRevision++;
      this.preferencesReady.set(false); this.preferenceError.set('');
      if (owner) untracked(() => { void this.loadPreferences(); });
    });
    let audience = this.auth.canEdit() ? this.auth.user()?.id : undefined;
    effect(() => {
      const current = this.auth.canEdit() ? this.auth.user()?.id : undefined;
      if (current !== audience) {
        audience = current;
        untracked(() => {
          const pending = this.auth.canEdit() ? 'all' : 'done';
          this.statusFilter.setValue(pending, { emitEvent: false });
          this.list.setFilters({ ...this.list.filters, pending });
          this.retryStats();
        });
      }
    });
    this.route.queryParamMap.pipe(takeUntilDestroyed()).subscribe(params => {
      const ingredients = [...new Set((params.get('ingredients') ?? '').split(',').map(id => id.trim()).filter(Boolean))];
      const difficulty = (['Fácil', 'Media', 'Difícil'] as const).find(value => value === params.get('difficulty')) ?? '';
      this.applyCategory(this.categories.find(category => category.type === params.get('type'))?.type ?? '', params.get('q') ?? '', ingredients, difficulty);
    });
    this.nameSearchReset.pipe(startWith(undefined), switchMap(() => this.search.valueChanges.pipe(
      map(value => value.trim()), debounceTime(300), filter(isCompleteSearch),
    )), takeUntilDestroyed()).subscribe(query => {
      if (query === (this.route.snapshot.queryParamMap.get('q') ?? '')) return;
      this.scrollToResults = false;
      void this.router.navigate(['/recipes'], { queryParams: { q: query || null }, replaceUrl: !!this.route.snapshot.queryParamMap.get('q') });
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
    });
  }

  searchRecipes(): void {
    const ingredients = this.entryIngredientIds();
    const valid = !!this.draftCategory() || !!this.draftDifficulty() || ingredients.length > 0;
    this.entrySearchError.set(!valid);
    if (!valid) return;
    this.scrollToResults = true;
    this.restored = false;
    this.navigationReady = false;
    this.nameSearchReset.next();
    this.search.setValue('', { emitEvent: false }); this.list.searchInput = '';
    void this.router.navigate(['/recipes'], { scroll: 'manual', queryParams: {
      type: this.draftCategory() || null, difficulty: this.draftDifficulty() || null,
      ingredients: ingredients.length ? ingredients.join(',') : null,
    } });
  }

  private applyCategory(category: MealType | '', query: string, ingredients: string[], difficulty: RecipeDifficulty | ''): void {
    const term = query.trim().length >= MIN_SEARCH_LENGTH ? query.trim() : '';
    const pending = this.auth.canEdit() ? this.route.snapshot.queryParamMap.get('status') ?? 'all' : 'done';
    const key = JSON.stringify([category, term, [...ingredients].sort(), difficulty, pending]);
    if (key === this.appliedBrowseKey) return;
    this.appliedBrowseKey = key;
    const hasCriteria = !!category || !!term || !!difficulty || ingredients.length > 0;
    if (!hasCriteria) this.scrollToResults = false;
    this.nameSearchReset.next();
    this.search.setValue(term, { emitEvent: false }); this.list.searchInput = term;
    this.entrySearchError.set(false);
    if (!term) {
      this.draftCategory.set(category); this.draftDifficulty.set(difficulty); this.entryIngredientIds.set(ingredients);
    }
    // Disconnect before changing filters so leaving a category cannot start an
    // unfiltered request while Angular is still removing the results view.
    this.categorySubject.next('');
    const previous = this.list.filters;
    const restoring = category === previous.mealType && term === previous.search && difficulty === previous.difficulty
      && JSON.stringify([...ingredients].sort()) === JSON.stringify([...(previous.ingredientIds ?? [])].sort());
    this.sortFilter.setValue(restoring ? previous.sort : 'recent', { emitEvent: false });
    this.ingredientFilter.setValue(ingredients, { emitEvent: false });
    this.statusFilter.setValue(pending, { emitEvent: false });
    this.selectedCategory.set(category);
    this.searchMode.set(!category && hasCriteria);
    this.pageReady = !this.showResults(); this.restored = false; this.navigationReady = false;
    if (this.scrollFrame !== null) { this.view?.cancelAnimationFrame(this.scrollFrame); this.scrollFrame = null; }
    this.list.setFilters({ search: term, pending, sort: this.sortFilter.value, mealType: category, difficulty, ingredientIds: ingredients });
    this.categorySubject.next(category || (hasCriteria ? 'search' : ''));
    this.retryStats();
  }

  private restoreScroll(): void {
    if (this.restored || this.scrollFrame !== null || !this.navigationReady || !this.pageReady) return;
    this.scrollFrame = this.view?.requestAnimationFrame(() => {
      this.scrollFrame = null;
      if (this.destroyRef.destroyed || !this.pageReady) return;
      if (this.scrollToResults) {
        const container = this.results()?.nativeElement;
        const target = container?.querySelector<HTMLElement>('app-recipe-card') ?? container;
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
    if (!this.auth.canEdit() || !this.showResults()) return;
    void this.recipeService.loadStats().catch(() => this.statsError.set(true));
  }

  loadMore(): void {
    if (this.showResults()) this.list.loadMore();
  }

  showRecipes(status: 'draft' | 'pending' | 'done'): void {
    if (!this.auth.canEdit()) return;
    void this.router.navigate([], { relativeTo: this.route, queryParams: { status }, queryParamsHandling: 'merge' });
  }

  showRecipe(recipe: RecipeCard): void {
    void this.router.navigate(['/recipes', recipe.id]);
  }

  async loadPreferences(): Promise<void> {
    const owner = this.auth.user()?.id, revision = ++this.preferenceRevision;
    if (!owner) return;
    this.preferenceError.set('');
    try { await this.community.load(); if (this.activePreferences(owner, revision)) this.preferencesReady.set(true); }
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




