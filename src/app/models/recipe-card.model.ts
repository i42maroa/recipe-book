import { Recipe } from './recipe.model';

/** Display data only. Fetch the full Recipe before reading or editing its details. */
export interface RecipeCard extends Pick<Recipe,
  'id' | 'name' | 'minutes' | 'servings' | 'pending' | 'mealTypes' |
  'cuisineTypes' | 'tools' | 'rating' | 'fitness' | 'difficulty' | 'photos' | 'status' | 'ratingCount'> {
  ingredientCount: number;
  createdAt?: string;
  hasAlternatives?: boolean;
  matchedIngredients?: { id: string; name: string }[];
}
