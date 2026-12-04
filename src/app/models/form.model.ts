import { CuisineType, MealType, RecipeDifficulty, RecipeIngredientAmount } from './recipe.model';

export type BaseFormType = 'recipe' | 'ingredient';

export interface RecipeFormValue {
  name: string;
  ingredientIds: string[];
  ingredientAmounts: Record<string, RecipeIngredientAmount>;
  ingredientRoles: Record<string, import('./recipe.model').RecipeIngredientRole>;
  ingredientAlternatives: Record<string, import('./recipe.model').RecipeIngredientAlternative[]>;
  minutes: number | null;
  servings: number | null;
  steps: string[];
  pending: string;
  mealTypes: MealType[];
  cuisineTypes: CuisineType[];
  tools: import('./recipe.model').RecipeTool[];
  rating: number | null;
  sourceUrl: string;
  annotations: string;
  fitness: boolean;
  difficulty: RecipeDifficulty;
  photos: import('./recipe.model').RecipePhoto[];
  photoFiles: File[];
}
