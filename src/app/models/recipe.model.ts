export type MealType = 'Desayuno' | 'Entrante' | 'Plato' | 'Postre';
export type CuisineType = 'Española' | 'Italiana' | 'Mexicana' | 'Japonesa' | 'China' | 'India' | 'Francesa' | 'Peruana' | 'Árabe' | 'Otra';
export const RECIPE_TOOLS = ['Horno', 'Batidora', 'Sartén', 'Olla'] as const;
export type RecipeTool = typeof RECIPE_TOOLS[number];
export const INGREDIENT_CATEGORIES = ['Verdura', 'Fruta', 'Legumbre', 'Pescado', 'Carne', 'Lacteo', 'Cereal', 'Liquidos', 'FrutosSecos', 'Especia', 'Elaboracion', 'Otro'] as const;
export type IngredientCategory = typeof INGREDIENT_CATEGORIES[number];
export type IngredientBaseUnit = 'g' | 'ml';
export interface IngredientMeasures {
  baseUnit: IngredientBaseUnit;
  unitQuantity: number | null;
}

export interface Ingredient {
  id: string;
  name: string;
  category: IngredientCategory;
  annotations?: string;
  baseUnit?: IngredientBaseUnit;
  unitQuantity?: number | null;
  derivedFromIds?: string[];
  derivedFromAmounts?: Record<string, RecipeIngredientAmount>;
}

export type RecipeIngredientAmount =
  | { kind: 'spoon'; value?: number | null }
  | { kind: 'glass' }
  | { kind: 'specific'; value: number | null; unit: 'ml' | 'g' | 'pieza'; baseUnit?: IngredientBaseUnit; unitQuantity?: number };

export type RecipeDifficulty = 'Fácil' | 'Media' | 'Difícil';
export type RecipeStatus = 'draft' | 'testing' | 'published';
export type RecipeIngredientRole = 'main' | 'secondary' | 'optional';
export interface RecipeIngredientAlternative { ingredientId: string; amount: RecipeIngredientAmount | null }
export interface RecipeStepDetails { title: string; minutes: number | null }

export interface Recipe {
  id: string;
  name: string;
  ingredientIds: string[];
  ingredientAmounts?: Record<string, RecipeIngredientAmount>;
  ingredientRoles?: Record<string, RecipeIngredientRole>;
  ingredientAlternatives?: Record<string, RecipeIngredientAlternative[]>;
  minutes: number | null;
  servings: number | null;
  steps: string[];
  stepDetails?: RecipeStepDetails[];
  pending: boolean;
  status?: RecipeStatus;
  ratingCount?: number;
  version?: string;
  mealTypes: MealType[];
  cuisineTypes?: CuisineType[];
  tools?: RecipeTool[];
  rating: number | null;
  sourceUrl: string;
  annotations?: string;
  fitness?: boolean;
  difficulty?: RecipeDifficulty;
  photos?: RecipePhoto[];
}

export interface RecipeIngredientUsage extends Pick<Recipe, 'id' | 'name' | 'mealTypes'> {
  ingredientAmount: RecipeIngredientAmount | null;
}

export interface RecipePhoto {
  id: string;
  storagePath: string;
  thumbnailStoragePath?: string;
  url: string;
  position: number;
  altText: string | null;
}

