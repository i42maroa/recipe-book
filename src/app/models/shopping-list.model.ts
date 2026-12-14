import type { Ingredient, RecipeIngredientAmount } from './recipe.model';

export interface ShoppingItem extends Pick<Ingredient, 'id' | 'name' | 'category'> {
  occurrences: number;
  amounts?: RecipeIngredientAmount[];
  unquantified?: number;
  notes?: string[];
}
