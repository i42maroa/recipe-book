import { RecipeListService } from '../../services/recipe-list.service';
import { RecipeFiltersComponent } from '../../components/shared/filters/recipe-filters/recipe-filters.component';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { RecipeCard } from '../../models/recipe-card.model';
import { LoadingService } from '../../services/loading.service';
import { AuthService } from '../../services/auth.service';
import { CommunityService } from '../../services/community.service';
﻿import { AsyncPipe, DOCUMENT, ViewportScroller } from '@angular/common';
import { Component, DestroyRef, effect, inject, signal, untracked, viewChild } from '@angular/core';
import { FormBuilder } from '@angular/forms';
import { ActivatedRoute, NavigationStart, Router, Scroll } from '@angular/router';
import { Subject, startWith, switchMap, tap } from 'rxjs';
import { RecipeCardComponent } from '../../components/recipe-card/recipe-card.component';
import { ButtonComponent } from '../../components/shared/button/button.component';
import { MealType, RecipeDifficulty } from '../../models/recipe.model';
import { RecipeService } from '../../services/recipe.service';
import { FormService } from '../../services/form.service';
import { IconComponent } from '../../components/shared/icon/icon.component';
import { controlValues, isCompleteSearch } from '../../utils/search.utils';
import { recipeFilterChanges } from '../../utils/recipe-filters.utils';
import { SkeletonComponent } from '../../components/shared/skeleton/skeleton.component';

@Component({
  selector: 'app-recipes-page',
  standalone: true,
  imports: [AsyncPipe, RecipeCardComponent, ButtonComponent, IconComponent, SkeletonComponent, RecipeFiltersComponent],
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
  private scrollFrame: number | null = null;
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly fb = inject(FormBuilder);
  readonly auth = inject(AuthService);
  readonly community = inject(CommunityService);
  readonly preferencesReady = signal(false);
  readonly preferenceError = signal('');
  private preferenceOwner: string | null | undefined;
  private preferenceRevision = 0;
  readonly forms = inject(FormService);
  readonly loading = inject(LoadingService);
  readonly statsError = signal(false);
  readonly pageSize = this.recipeService.pageSize;

  readonly search = this.fb.nonNullable.control(this.list.searchInput);
  readonly ingredientFilter = this.fb.nonNullable.control<string[]>(this.list.filters.ingredientIds ?? []);
  private readonly filterPanel = viewChild(RecipeFiltersComponent);
  get hasFilters(): boolean {
    const filters = this.list.filters;
    return !!(filters.search || (this.auth.canEdit() && filters.pending !== 'all') || filters.mealType || filters.difficulty || filters.ingredientIds?.length);
  }
  readonly statusFilter = this.fb.nonNullable.control(this.auth.canEdit() ? this.route.snapshot.queryParamMap.get('status') ?? this.list.filters.pending : 'done');
  readonly sortFilter = this.fb.nonNullable.control(this.list.filters.sort);
  readonly mealTypeFilter = this.fb.nonNullable.control<MealType | ''>(this.list.filters.mealType);
  readonly difficultyFilter = this.fb.nonNullable.control<RecipeDifficulty | ''>(this.list.filters.difficulty);
  
  readonly stats$ = this.recipeService.stats$;
  readonly statusStats = [
    { value: 'draft', label: 'Creadas', icon: 'edit', tone: 'stat-blue' },
    { value: 'pending', label: 'Por probar', icon: 'pending', tone: 'stat-peach' },
    { value: 'done', label: 'Hechas', icon: 'check', tone: 'stat-green' },
  ] as const;
  private readonly filtersReset = new Subject<void>();
  private readonly filters$ = this.filtersReset.pipe(
    startWith(undefined),
    switchMap(() => recipeFilterChanges({
      search: this.search, sort: this.sortFilter, mealType: this.mealTypeFilter,
      difficulty: this.difficultyFilter, ingredientIds: this.ingredientFilter,
    }, {
      pending: controlValues(this.statusFilter),
      initialSearch: isCompleteSearch(this.search.value) ? this.search.value.trim() : this.list.filters.search,
      ignoreIncomplete: true,
    })),
  );
  readonly page$ = this.list.page$.pipe(tap((page) => {
    this.pageReady = !page.loading && (!page.error || page.items.length > 0);
    this.restoreScroll();
  }));

  constructor() {
    effect(() => {
      const owner = this.auth.user()?.id ?? null;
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
        untracked(() => { this.statusFilter.setValue(this.auth.canEdit() ? 'all' : 'done'); this.retryStats(); });
      }
    });
    this.search.valueChanges.pipe(takeUntilDestroyed()).subscribe(value => { this.list.searchInput = value; });
    this.filters$.pipe(takeUntilDestroyed()).subscribe((filters) => this.list.setFilters(filters));
    this.router.events.pipe(takeUntilDestroyed()).subscribe((event) => {
      if (event instanceof NavigationStart) this.list.scrollPosition = this.viewport.getScrollPosition();
      if (event instanceof Scroll) { this.navigationReady = true; this.restoreScroll(); }
    });
    this.destroyRef.onDestroy(() => {
      if (this.scrollFrame !== null) this.view?.cancelAnimationFrame(this.scrollFrame);
    });
    this.retryStats();
  }

  private restoreScroll(): void {
    if (this.restored || this.scrollFrame !== null || !this.navigationReady || !this.pageReady) return;
    this.scrollFrame = this.view?.requestAnimationFrame(() => {
      this.scrollFrame = null;
      if (this.destroyRef.destroyed || !this.pageReady) return;
      this.viewport.scrollToPosition(this.list.scrollPosition);
      this.restored = true;
    }) ?? null;
  }

  retryStats(): void {
    this.statsError.set(false);
    if (!this.auth.canEdit()) return;
    void this.recipeService.loadStats().catch(() => this.statsError.set(true));
  }

  loadMore(): void {
    this.list.loadMore();
  }

  showRecipes(status: 'draft' | 'pending' | 'done'): void {
    if (!this.auth.canEdit()) return;
    this.search.setValue('', { emitEvent: false });
    this.list.searchInput = '';
    this.statusFilter.setValue(status, { emitEvent: false });
    this.mealTypeFilter.setValue('', { emitEvent: false });
    this.difficultyFilter.setValue('', { emitEvent: false });
    this.ingredientFilter.setValue([], { emitEvent: false });
    this.filterPanel()?.clearIngredientSearch();
    // Restart once to avoid intermediate requests and stale search debounces.
    this.filtersReset.next();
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
    if (!this.auth.user()) { await this.router.navigate(['/login']); return; }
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




