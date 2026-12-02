import { Ingredient, RecipeIngredientRole } from '../models/recipe.model';

export const RECIPE_INGREDIENT_ROLES: { value: RecipeIngredientRole; label: string; groupLabel: string }[] = [
  { value: 'main', label: 'Principal', groupLabel: 'Principales' },
  { value: 'secondary', label: 'Secundario', groupLabel: 'Secundarios' },
  { value: 'optional', label: 'Opcional', groupLabel: 'Opcionales' },
];

export function recipeIngredientRole(roles: Record<string, RecipeIngredientRole> | undefined, id: string): RecipeIngredientRole {
  return roles?.[id] ?? roles?.[id.toLowerCase()] ?? 'main';
}

export function groupRecipeIngredients(ingredients: Ingredient[], roles?: Record<string, RecipeIngredientRole>): {
  role: RecipeIngredientRole; label: string; ingredients: Ingredient[];
}[] {
  return RECIPE_INGREDIENT_ROLES.map(option => ({ role: option.value, label: option.groupLabel,
    ingredients: ingredients.filter(ingredient => recipeIngredientRole(roles, ingredient.id) === option.value)
      .sort((a, b) => a.name.localeCompare(b.name, 'es')),
  })).filter(group => group.ingredients.length);
}

export function mapRecipeIngredientRoles(rows: { ingredient_id: string; role?: RecipeIngredientRole }[]): Record<string, RecipeIngredientRole> {
  return Object.fromEntries(rows.map(row => [row.ingredient_id, row.role ?? 'main']));
}
