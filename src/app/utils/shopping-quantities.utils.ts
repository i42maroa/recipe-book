import { RecipeIngredientAmount } from '../models/recipe.model';
import { ShoppingItem } from '../models/shopping-list.model';
import { ingredientAmountLabel, positiveQuantity, SPICE_SPOON_GRAMS, validIngredientAmount } from './ingredient-measures.utils';

const round = (value: number): number => Number(value.toPrecision(12));
const amountKey = (amount: RecipeIngredientAmount): string => amount.kind === 'specific'
  ? `${amount.unit}:${amount.baseUnit ?? ''}:${amount.unitQuantity ?? ''}` : amount.kind;

export function combineShoppingAmounts(amounts: RecipeIngredientAmount[]): RecipeIngredientAmount[] {
  const totals = new Map<string, RecipeIngredientAmount>();
  for (const amount of amounts) {
    if (!validIngredientAmount(amount) || amount.kind === 'glass') throw new Error('Revisa las cantidades de la compra.');
    const normalized: RecipeIngredientAmount = amount.kind === 'spoon'
      ? { kind: 'specific', unit: 'g', value: (amount.value ?? 1) * SPICE_SPOON_GRAMS } : { ...amount };
    const key = amountKey(normalized); const previous = totals.get(key);
    if (previous?.kind === 'specific' && normalized.kind === 'specific') previous.value = round(previous.value! + normalized.value!);
    else totals.set(key, normalized);
  }
  if ([...totals.values()].some(amount => amount.kind === 'specific' && !positiveQuantity(amount.value))) throw new Error('La cantidad calculada está fuera de rango.');
  return [...totals.values()];
}

export function shoppingUnknownCount(item: ShoppingItem): number { return item.unquantified ?? (item.amounts?.length ? 0 : 1); }
export function shoppingDefaultQuantity(item: ShoppingItem): ShoppingItem {
  if (item.amounts?.length && !shoppingUnknownCount(item)) return item;
  return { ...item, amounts: [...(item.amounts ?? []), { kind: 'specific', unit: 'pieza', value: 1 }], unquantified: 0 };
}
export function shoppingQuantityLabel(item: ShoppingItem): string {
  item = shoppingDefaultQuantity(item);
  const parts = (item.amounts ?? []).map(amount => ingredientAmountLabel(amount, true)).filter(Boolean);
  if (shoppingUnknownCount(item)) parts.push('Cantidad por indicar');
  return parts.join(' + ') || 'Cantidad por indicar';
}
