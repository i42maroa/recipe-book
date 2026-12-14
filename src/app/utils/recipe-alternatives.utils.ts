import { RecipeRow } from '../models/database.model';
import { Ingredient, Recipe, RecipeIngredientAlternative } from '../models/recipe.model';
import { mapIngredientAmounts } from './ingredient-amount.utils';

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
