import type { Ingredient, RecipeIngredientAmount, RecipeIngredientRole } from './recipe.model';

export interface RecipeShoppingIngredient { ingredient: Ingredient; amount: RecipeIngredientAmount | null }
export interface RecipeShoppingChoice extends RecipeShoppingIngredient { originalId: string; role?: RecipeIngredientRole }
export interface RecipeShoppingPreview {
  recipeId: string;
  ownerId: string;
  recipeName: string;
  servings: number | null;
  rows: RecipeShoppingChoice[];
}

export interface ShoppingItem extends Pick<Ingredient, 'id' | 'name' | 'category'> {
  occurrences: number;
  amounts?: RecipeIngredientAmount[];
  unquantified?: number;
  notes?: string[];
}
