import { RecipeRow } from '../models/database.model';
import { Ingredient, Recipe, RecipeIngredientAlternative, RecipeIngredientChoices } from '../models/recipe.model';
import { mapIngredientAmounts } from './ingredient-amount.utils';
import { validIngredientAmount } from './ingredient-measures.utils';
import { isUuid } from './uuid.utils';

export function mapRecipeAlternatives(rows: NonNullable<RecipeRow['recipe_ingredient_alternatives']>): NonNullable<Recipe['ingredientAlternatives']> {
  const result: NonNullable<Recipe['ingredientAlternatives']> = {};
  for (const row of [...rows].sort((a, b) => a.position - b.position)) {
    (result[row.ingredient_id] ??= []).push({ ingredientId: row.alternative_ingredient_id,
      amount: mapIngredientAmounts([row], () => row.alternative_ingredient_id)[row.alternative_ingredient_id] ?? null });
  }
  return result;
}

export function recipeAlternativeGroups(recipe: Recipe, ingredients: Ingredient[], choices: RecipeIngredientChoices = {}) {
  const byId = new Map(ingredients.map(ingredient => [ingredient.id, ingredient]));
  return recipe.ingredientIds.flatMap(id => {
    const alternatives = [...(recipe.ingredientAlternatives?.[id] ?? [])];
    const selected = choices[id];
    if (selected && !alternatives.some(option => option.ingredientId === selected.ingredientId)) alternatives.push(selected);
    if (!alternatives.length) return [];
    const option = (value: RecipeIngredientAlternative) => ({ ...value, name: byId.get(value.ingredientId)?.name ?? 'Ingrediente no disponible' });
    return [{ id, name: byId.get(id)?.name ?? 'Ingrediente no disponible',
      options: [option({ ingredientId: id, amount: recipe.ingredientAmounts?.[id] ?? null }), ...alternatives.map(option)] }];
  });
}

export function validRecipeChoices(value: unknown): value is RecipeIngredientChoices {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  return Object.entries(value).every(([baseId, choice]) => isUuid(baseId) && choice && typeof choice === 'object'
    && isUuid(choice.ingredientId) && choice.ingredientId.toLowerCase() !== baseId.toLowerCase()
    && (choice.amount === null || validIngredientAmount(choice.amount)));
}
