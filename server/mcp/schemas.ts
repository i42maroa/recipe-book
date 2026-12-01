import { z } from 'zod';
import { validateDay } from '../../src/app/utils/scheduled-meal.utils';
import { INGREDIENT_CATEGORIES } from '../../src/app/models/recipe.model';

export const uuid = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i, 'UUID no válido.').transform(value => value.toLowerCase());
const text = z.string().trim().min(1).max(200);
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(value => {
  const time = Date.parse(`${value}T00:00:00Z`);
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value && value >= '1900-01-01';
}, 'Fecha no válida. Usa YYYY-MM-DD.');
const mealType = z.enum(['Desayuno', 'Entrante', 'Plato', 'Postre']);
const difficulty = z.enum(['Fácil', 'Media', 'Difícil']);
const paging = { offset: z.number().int().min(0).max(10000).default(0), limit: z.number().int().min(1).max(50).default(20) };

export const searchRecipesSchema = z.object({
  search: z.string().trim().max(200).default(''), pending: z.enum(['all', 'pending', 'done']).default('all'),
  sort: z.enum(['recent', 'name', 'rating', 'time']).default('recent'),
  mealType: mealType.optional(), difficulty: difficulty.optional(),
  ingredientIds: z.array(uuid).max(20).default([]).describe('IDs reales de ingredientes. Coincidencia con al menos uno; ordena por número de coincidencias.'),
  ...paging,
}).strict();
export const getRecipeSchema = z.object({ id: uuid }).strict();
export const searchIngredientsSchema = z.object({ search: z.string().trim().min(2).max(200), ...paging }).strict();
export const getInventorySchema = z.object({}).strict();
const amount = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('spoon'), value: z.number().positive().default(1) }).strict(),
  z.object({ kind: z.literal('specific'), value: z.number().positive(), unit: z.enum(['g', 'ml', 'pieza']) }).strict(),
]);
export const getIngredientSchema = z.object({ id: uuid }).strict();
const ingredientFields = {
  name: text,
  category: z.enum(INGREDIENT_CATEGORIES),
  baseUnit: z.enum(['g', 'ml']),
  unitQuantity: z.number().positive().nullable().describe('Contenido de una unidad en la medida base. null desactiva las unidades.'),
  derivedFromIds: z.array(uuid).max(100).describe('IDs reales de componentes. La lista reemplaza todos los componentes.'),
  derivedFromAmounts: z.record(uuid, amount.nullable()).describe('Cantidades de componentes. null elimina una cantidad; las omitidas se conservan al editar.'),
};
const ingredientChangesSchema = z.object(ingredientFields).partial().strict();
function validateIngredientChanges(input: z.infer<typeof ingredientChangesSchema>, context: z.RefinementCtx): void {
  if (input.category === 'Especia' && input.baseUnit === 'ml') context.addIssue({ code: 'custom', message: 'Las especias utilizan gramos.' });
  if (input.derivedFromIds && new Set(input.derivedFromIds).size !== input.derivedFromIds.length) context.addIssue({ code: 'custom', message: 'No repitas componentes.' });
  if (input.derivedFromIds && Object.keys(input.derivedFromAmounts ?? {}).some(id => !input.derivedFromIds!.includes(id))) context.addIssue({ code: 'custom', message: 'Hay cantidades de componentes no incluidos.' });
}
export const createIngredientSchema = z.object({ ...ingredientFields,
  unitQuantity: ingredientFields.unitQuantity.default(null),
  derivedFromIds: ingredientFields.derivedFromIds.default([]),
  derivedFromAmounts: ingredientFields.derivedFromAmounts.default({}),
}).strict().superRefine(validateIngredientChanges);
export const updateIngredientSchema = z.object({
  id: uuid,
  expectedVersion: z.iso.datetime({ offset: true }).describe('Copia exactamente version de get_ingredient, sin redondear la fecha.'),
  changes: ingredientChangesSchema.superRefine((changes, context) => {
    if (!Object.keys(changes).length) context.addIssue({ code: 'custom', message: 'Indica algún cambio.' });
    validateIngredientChanges(changes, context);
  }),
}).strict().superRefine((input, context) => {
  if (input.changes.derivedFromIds?.includes(input.id) || Object.keys(input.changes.derivedFromAmounts ?? {}).includes(input.id)) context.addIssue({ code: 'custom', message: 'Un ingrediente no puede ser componente de sí mismo.' });
});
export const manageInventoryIngredientSchema = z.object({
  action: z.enum(['add', 'update', 'remove']),
  placeId: uuid.describe('ID real de un lugar obtenido con get_inventory.'),
  itemId: uuid.describe('ID real de la entrada para update/remove. Para add, un UUID nuevo y estable: reutilízalo si se pierde la respuesta.'),
  ingredientId: uuid.optional().describe('Solo para add: ID existente obtenido con search_ingredients.'),
  expectedVersion: z.string().regex(/^[0-9a-f]{64}$/).optional().describe('Obligatoria para update/remove: copia version de la entrada devuelta por get_inventory.'),
  amount: amount.nullable().optional().describe('Cantidad total que queda, no incremento. null deja sin cantidad. Omitirla en update conserva la actual.'),
  space: z.enum(['pantry', 'freezer']).optional(),
  enteredOn: date.optional().describe('Fecha de entrada original, YYYY-MM-DD. Obligatoria para add.'),
  arrivedOn: date.optional().describe('Fecha de llegada al espacio actual, igual o posterior a enteredOn. En add, se usa enteredOn si se omite.'),
}).strict().superRefine((input, context) => {
  const fields = ['amount', 'space', 'enteredOn', 'arrivedOn'] as const;
  if (input.action === 'add') {
    if (!input.ingredientId || !input.enteredOn || !input.space) context.addIssue({ code: 'custom', message: 'Para añadir indica ingrediente, espacio y fecha de entrada.' });
    if (input.expectedVersion !== undefined) context.addIssue({ code: 'custom', message: 'El alta no utiliza una versión anterior.' });
  } else {
    if (!input.expectedVersion) context.addIssue({ code: 'custom', message: 'Consulta el inventario y copia la versión de la entrada.' });
    if (input.ingredientId !== undefined) context.addIssue({ code: 'custom', message: 'Esta operación no cambia el ingrediente del catálogo.' });
    if (input.action === 'update' && !fields.some(field => input[field] !== undefined)) context.addIssue({ code: 'custom', message: 'Indica algún cambio en la entrada.' });
    if (input.action === 'remove' && fields.some(field => input[field] !== undefined)) context.addIssue({ code: 'custom', message: 'La eliminación solo utiliza los IDs y la versión.' });
  }
  if (input.enteredOn && input.arrivedOn && input.arrivedOn < input.enteredOn) context.addIssue({ code: 'custom', message: 'La llegada no puede ser anterior a la entrada.' });
});
const recipeFields = {
  name: text, ingredientIds: z.array(uuid).min(1).max(100),
  ingredientAmounts: z.record(uuid, amount),
  minutes: z.number().int().positive().max(100000).nullable(),
  servings: z.number().int().positive().max(10000).nullable(),
  steps: z.array(z.string().trim().min(1).max(10000)).max(100),
  pending: z.boolean(), mealTypes: z.array(mealType).max(4),
  cuisineTypes: z.array(z.enum(['Española', 'Italiana', 'Mexicana', 'Japonesa', 'China', 'India', 'Francesa', 'Peruana', 'Árabe', 'Otra'])).max(10),
  rating: z.number().int().min(1).max(10).nullable(),
  sourceUrl: z.union([z.literal(''), z.url().refine(value => ['https:', 'http:'].includes(new URL(value).protocol))]),
  annotations: z.string().max(20000), fitness: z.boolean(), difficulty,
};
export const createRecipeSchema = z.object({ ...recipeFields,
  ingredientAmounts: recipeFields.ingredientAmounts.default({}), minutes: recipeFields.minutes.default(null),
  servings: recipeFields.servings.default(2), steps: recipeFields.steps.default([]), pending: recipeFields.pending.default(true),
  mealTypes: recipeFields.mealTypes.default([]), cuisineTypes: recipeFields.cuisineTypes.default([]),
  rating: recipeFields.rating.default(null), sourceUrl: recipeFields.sourceUrl.default(''),
  annotations: recipeFields.annotations.default(''), fitness: recipeFields.fitness.default(false), difficulty: difficulty.optional(),
}).strict().superRefine((recipe, context) => {
  if (new Set(recipe.ingredientIds).size !== recipe.ingredientIds.length) context.addIssue({ code: 'custom', message: 'No repitas ingredientes.' });
  if (Object.keys(recipe.ingredientAmounts).some(id => !recipe.ingredientIds.includes(id))) context.addIssue({ code: 'custom', message: 'Hay cantidades de ingredientes no incluidos.' });
  if (recipe.pending && recipe.rating !== null) context.addIssue({ code: 'custom', message: 'Una receta pendiente no puede tener valoración.' });
});
export const updateRecipeSchema = z.object({
  id: uuid,
  expectedVersion: z.iso.datetime({ offset: true }).describe('Copia exactamente version de get_recipe; no conviertas ni redondees la fecha.'),
  changes: z.object({ ...recipeFields, difficulty: difficulty.nullable(),
    ingredientAmounts: z.record(uuid, amount.nullable()).describe('Solo las cantidades que cambian. null elimina una cantidad; las omitidas se conservan.'),
  }).partial().strict().superRefine((changes, context) => {
    if (!Object.keys(changes).length) context.addIssue({ code: 'custom', message: 'Indica algún cambio.' });
    if (changes.ingredientIds && new Set(changes.ingredientIds).size !== changes.ingredientIds.length) context.addIssue({ code: 'custom', message: 'No repitas ingredientes.' });
    if (changes.ingredientIds && Object.keys(changes.ingredientAmounts ?? {}).some(id => !changes.ingredientIds!.includes(id))) context.addIssue({ code: 'custom', message: 'Hay cantidades de ingredientes no incluidos.' });
    if (changes.pending === true && changes.rating != null) context.addIssue({ code: 'custom', message: 'Una receta pendiente no puede tener valoración.' });
  }),
}).strict();
export const getDailyPlanSchema = z.object({ date }).strict();
export const saveDailyPlanSchema = z.object({
  date,
  expectedVersion: z.string().regex(/^[0-9a-f]{32}$/).describe('Versión devuelta por get_daily_plan. Evita sobrescribir cambios posteriores.'),
  meals: z.array(z.object({
    slot: z.enum(['breakfast', 'lunch', 'dinner']), servings: z.number().int().min(1).max(100),
    recipes: z.array(z.object({ recipeId: uuid, mode: z.enum(['scale', 'leftovers']).default('scale') }).strict()).max(5),
  }).strict()).max(3),
}).strict().superRefine((day, context) => {
  const message = validateDay(day.date, day.meals);
  if (message) context.addIssue({ code: 'custom', message });
});
