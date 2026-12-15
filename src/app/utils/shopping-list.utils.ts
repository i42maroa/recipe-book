import { INGREDIENT_CATEGORIES, type Ingredient, type IngredientCategory } from '../models/recipe.model';
import type { RecipeShoppingIngredient, ShoppingItem } from '../models/shopping-list.model';
import { ingredientCategoryLabel } from './recipe-display.utils';
import { isUuid } from './uuid.utils';
import { canonicalAmount, measuredAmount, validIngredientAmount } from './ingredient-measures.utils';
import { combineShoppingAmounts, shoppingDefaultQuantity, shoppingQuantityLabel } from './shopping-quantities.utils';

const categories = new Set<string>(INGREDIENT_CATEGORIES);

export function validShoppingItems(value: unknown): value is ShoppingItem[] {
  if (!Array.isArray(value)) return false;
  const ids = new Set<string>();
  for (const item of value) {
    if (!item || typeof item !== 'object' || !isUuid(item.id) || typeof item.name !== 'string' || !item.name.trim()
      || !categories.has(item.category) || !Number.isInteger(item.occurrences) || item.occurrences < 1 || item.occurrences > 2147483647) return false;
    if (item.amounts !== undefined && (!Array.isArray(item.amounts) || item.amounts.length > 32 || item.amounts.some((amount: unknown) => !amount || !validIngredientAmount(amount)))) return false;
    if (item.unquantified !== undefined && (!Number.isSafeInteger(item.unquantified) || item.unquantified < 0)) return false;
    if (item.notes !== undefined && (!Array.isArray(item.notes) || item.notes.some((note: unknown) => typeof note !== 'string' || note.length > 500))) return false;
    const id = item.id.toLowerCase();
    if (ids.has(id)) return false;
    ids.add(id);
  }
  return true;
}

export function shoppingFingerprint(items: ShoppingItem[]): string {
  return JSON.stringify(items.map(item => [item.id.toLowerCase(), item.name, item.category, item.occurrences,
    item.amounts?.map(canonicalAmount), item.unquantified, item.notes])
    .sort((a, b) => String(a[0]).localeCompare(String(b[0]))));
}

export function addManualShoppingItems(items: ShoppingItem[], ingredients: Ingredient[]): ShoppingItem[] {
  const next = new Map(items.map(item => [item.id.toLowerCase(), { ...item }]));
  for (const ingredient of ingredients) {
    const id = ingredient.id.toLowerCase();
    if (!next.has(id)) next.set(id, { id, name: ingredient.name, category: ingredient.category, occurrences: 1 });
  }
  return [...next.values()];
}

export function addRecipeShoppingItems(items: ShoppingItem[], ingredients: RecipeShoppingIngredient[]): ShoppingItem[] {
  const next = new Map(structuredClone(items).map(item => [item.id.toLowerCase(), item]));
  for (const { ingredient, amount } of ingredients) {
    const id = ingredient.id.toLowerCase(), previous = next.get(id);
    const existing = previous ? shoppingDefaultQuantity(previous).amounts ?? [] : [];
    const amounts = [...existing, amount ?? measuredAmount('pieza', 1, ingredient)];
    next.set(id, { ...previous, id, name: ingredient.name, category: ingredient.category,
      occurrences: (previous?.occurrences ?? 0) + 1, unquantified: 0,
      amounts: [...combineShoppingAmounts(amounts.filter(value => value.kind !== 'glass')),
        ...amounts.filter(value => value.kind === 'glass')],
    });
  }
  const result = [...next.values()];
  if (!validShoppingItems(result)) throw new Error('No se pudieron añadir los ingredientes. Revisa las cantidades de la compra.');
  return result;
}

export function shoppingGroups(items: ShoppingItem[]): { category: IngredientCategory; label: string; items: ShoppingItem[] }[] {
  const groups = new Map<IngredientCategory, ShoppingItem[]>();
  for (const item of items) {
    const group = groups.get(item.category);
    if (group) group.push(item);
    else groups.set(item.category, [item]);
  }
  return [...groups].map(([category, items]) => ({ category, label: ingredientCategoryLabel(category),
    items: [...items].sort((a, b) => a.name.localeCompare(b.name, 'es')),
  })).sort((a, b) => a.label.localeCompare(b.label, 'es'));
}

export function shoppingShareText(items: ShoppingItem[]): string {
  return ['Lista de la compra · Laurel', ...shoppingGroups(items).map(group =>
    `\n${group.label}\n${group.items.map(item => `• ${item.name} · ${shoppingQuantityLabel(item)}`).join('\n')}`)].join('\n');
}
