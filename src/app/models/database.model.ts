import { CuisineType, IngredientCategory, MealType, RecipeDifficulty } from './recipe.model';

export interface AmountRow {
  amount_kind: 'none' | 'spoon' | 'glass' | 'specific';
  amount_value: number | string | null;
  amount_unit: 'ml' | 'g' | 'pieza' | null;
  amount_base_unit?: 'g' | 'ml' | null;
  amount_unit_quantity?: number | string | null;
}

export interface IngredientRow {
  id: string;
  name: string;
  category: IngredientCategory;
  annotations?: string | null;
  base_unit?: 'g' | 'ml';
  unit_quantity?: number | string | null;
  ingredient_components: (AmountRow & { component_ingredient_id: string })[];
}

export interface RecipeRow {
  id: string;
  name: string;
  minutes: number | null;
  servings: number | null;
  pending: boolean;
  status?: import('./recipe.model').RecipeStatus;
  rating_count?: number;
  updated_at?: string;
  meal_types: MealType[] | null;
  tools?: import('./recipe.model').RecipeTool[] | null;
  rating: number | null;
  source_url: string | null;
  annotations: string | null;
  fitness: boolean;
  difficulty: RecipeDifficulty | null;
  recipe_ingredients: (AmountRow & { ingredient_id: string; role?: import('./recipe.model').RecipeIngredientRole })[];
  recipe_ingredient_alternatives?: (AmountRow & { ingredient_id: string; alternative_ingredient_id: string; position: number; ingredients?: { name: string } | null })[];
  recipe_steps: { position: number; description: string; title?: string; minutes?: number | null }[];
  recipe_cuisine_types: { cuisine_types: { name: CuisineType } | null }[];
  recipe_photos: { id: string; storage_path: string; thumbnail_storage_path?: string | null; position: number; alt_text: string | null }[];
}

export interface RecipeCardRow extends Pick<RecipeRow,
  'id' | 'name' | 'minutes' | 'servings' | 'pending' | 'meal_types' |
  'rating' | 'fitness' | 'difficulty' | 'recipe_cuisine_types' | 'recipe_photos' | 'tools' | 'status' | 'rating_count' | 'updated_at'> {
  recipe_ingredients: { count: number }[];
  created_at?: string;
  matched_ingredients?: { ingredient_id: string; ingredients: { name: string } | null }[];
  recipe_ingredient_alternatives?: { alternative_ingredient_id: string; ingredients?: { name: string } | null }[];
  alternative_count?: { count: number }[];
}
