import { RecipeRow } from '../models/database.model';
import { Ingredient, Recipe, RecipeIngredientAlternative } from '../models/recipe.model';
import { mapIngredientAmounts } from './ingredient-amount.utils';
import { groupRecipeIngredients } from './recipe-ingredients.utils';

export interface RecipeAlternativeSelection { recipeId: string; originalId: string; ingredientId: string }
export type RecipeAlternativeSelections = Record<string, string>;

/** Project substitutions into display rows without changing the saved recipe or catalogue. */
export function recipeIngredientDisplayGroups(recipe: Recipe, ingredients: Ingredient[], selections: RecipeAlternativeSelections) {
  const byId = new Map(ingredients.map(ingredient => [ingredient.id, ingredient]));
  const originalIds = new Set(recipe.ingredientIds);
  const originals = ingredients.filter(ingredient => originalIds.has(ingredient.id));
  return groupRecipeIngredients(originals, recipe.ingredientRoles).map(group => ({
    ...group,
    ingredients: group.ingredients.map(original => {
      const alternative = recipe.ingredientAlternatives?.[original.id]?.find(option => option.ingredientId === selections[original.id] && byId.has(option.ingredientId));
      return { originalId: original.id, originalName: original.name, ingredient: alternative ? byId.get(alternative.ingredientId)! : original,
        amount: alternative ? alternative.amount : recipe.ingredientAmounts?.[original.id] ?? null, substituted: !!alternative };
    }).sort((a, b) => a.ingredient.name.localeCompare(b.ingredient.name, 'es')),
  }));
}

export function mapRecipeAlternatives(rows: NonNullable<RecipeRow['recipe_ingredient_alternatives']>): NonNullable<Recipe['ingredientAlternatives']> {
  const result: NonNullable<Recipe['ingredientAlternatives']> = {};
  for (const row of [...rows].sort((a, b) => a.position - b.position)) {
    (result[row.ingredient_id] ??= []).push({ ingredientId: row.alternative_ingredient_id,
      amount: mapIngredientAmounts([row], () => row.alternative_ingredient_id)[row.alternative_ingredient_id] ?? null });
  }
  return result;
}

export function recipeAlternativeGroups(recipe: Recipe, ingredients: Ingredient[]) {
  const byId = new Map(ingredients.map(ingredient => [ingredient.id, ingredient]));
  return recipe.ingredientIds.flatMap(id => {
    const alternatives = [...(recipe.ingredientAlternatives?.[id] ?? [])];
    if (!alternatives.length) return [];
    const option = (value: RecipeIngredientAlternative) => ({ ...value, name: byId.get(value.ingredientId)?.name ?? 'Ingrediente no disponible' });
    return [{ id, name: byId.get(id)?.name ?? 'Ingrediente no disponible',
      options: [option({ ingredientId: id, amount: recipe.ingredientAmounts?.[id] ?? null }), ...alternatives.map(option)] }];
  });
}
