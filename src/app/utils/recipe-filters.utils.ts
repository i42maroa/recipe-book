import { Observable, combineLatest, distinctUntilChanged, filter, map, of } from 'rxjs';
import { MealType, RecipeDifficulty } from '../models/recipe.model';
import type { RecipeFilters } from '../services/recipe.service';
import { ValueSource, controlValues, isCompleteSearch, recipeSearch } from './search.utils';

export type RecipeTimeFilter = '' | 'under-15' | 'under-30' | 'under-45' | 'over-60' | 'under-120';

export const RECIPE_TIME_FILTER_LABELS: Record<RecipeTimeFilter, string> = {
  '': 'Sin tiempo máximo',
  'under-15': 'Hasta 15 min',
  'under-30': 'Hasta 30 min',
  'under-45': 'Hasta 45 min',
  'over-60': 'Hasta 1 hora',
  'under-120': 'Hasta 2 horas',
};

// Preserve the existing URL values while treating every clock choice as an inclusive maximum.
export const RECIPE_TIME_FILTER_MAX_MINUTES: Record<Exclude<RecipeTimeFilter, ''>, number> = {
  'under-15': 15,
  'under-30': 30,
  'under-45': 45,
  'over-60': 60,
  'under-120': 120,
};

export function parseRecipeTimeFilter(value: string | null): RecipeTimeFilter {
  return value === 'under-15' || value === 'under-30' || value === 'under-45' || value === 'over-60' || value === 'under-120' ? value : '';
}

interface RecipeFilterControls {
  search: ValueSource<string>;
  sort: ValueSource<string>;
  mealType: ValueSource<MealType | ''>;
  difficulty: ValueSource<RecipeDifficulty | ''>;
  ingredientIds: ValueSource<string[]>;
}

/** One canonical key for equality and cache lookups, independent of tag order. */
export function recipeFilterKey(filters: RecipeFilters): string {
  const mealTypes = [...new Set(Array.isArray(filters.mealType) ? filters.mealType : filters.mealType ? [filters.mealType] : [])].sort();
  return JSON.stringify([filters.search.trim(), filters.pending, filters.sort, mealTypes, filters.difficulty,
    [...new Set(filters.ingredientIds ?? [])].sort(), filters.time ?? '']);
}

export function recipeFilterChanges(controls: RecipeFilterControls, options: {
  pending?: Observable<string>; initialSearch?: string; ignoreIncomplete?: boolean; deduplicate?: boolean;
} = {}): Observable<RecipeFilters> {
  let search = recipeSearch(controls.search, options.initialSearch);
  if (options.ignoreIncomplete) search = search.pipe(filter(isCompleteSearch));
  const changes = combineLatest([
    search, options.pending ?? of('all'), controlValues(controls.sort), controlValues(controls.mealType),
    controlValues(controls.difficulty), controlValues(controls.ingredientIds),
  ]).pipe(
    map(([search, pending, sort, mealType, difficulty, ingredientIds]) => ({
      search, pending, sort, mealType, difficulty, ingredientIds: [...new Set(ingredientIds)],
    })),
  );
  // Pickers clear stale selectable results immediately on typing, so even a
  // return to the previous term must emit again to restore those results.
  return options.deduplicate === false ? changes : changes.pipe(distinctUntilChanged((a, b) => recipeFilterKey(a) === recipeFilterKey(b)));
}

export const RECIPE_BROWSE_TIME_OPTIONS = [
  { value: 'under-15', label: '15 min' }, { value: 'under-30', label: '30 min' },
  { value: 'over-60', label: '1 h' }, { value: 'under-120', label: '2 h' },
] as const;
