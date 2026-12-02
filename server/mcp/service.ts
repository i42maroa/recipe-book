import type { SupabaseClient } from '@supabase/supabase-js';
import type { z } from 'zod';
import { createHash } from 'node:crypto';
import { mapIngredientAmounts } from '../../src/app/utils/ingredient-amount.utils';
import { allowedIngredientAmount, measuredAmount } from '../../src/app/utils/ingredient-measures.utils';
import { inventoryFingerprint, validInventory } from '../../src/app/utils/inventory.utils';
import type { InventoryItem, InventoryPlace, InventoryChange } from '../../src/app/models/inventory.model';
import type { Ingredient } from '../../src/app/models/recipe.model';
import type { RecipeRow, IngredientRow } from '../../src/app/models/database.model';
import type { MealSelection } from '../../src/app/models/scheduled-meal.model';
import { createRecipeSchema, searchRecipesSchema, updateRecipeSchema, manageInventoryIngredientSchema, createIngredientSchema, updateIngredientSchema, uuid } from './schemas';
import type { McpConfig } from './config';

export class ToolError extends Error {
  constructor(readonly code: string, message: string) { super(message); }
}

function checked<T>(result: { data: T; error: { code?: string; message: string } | null }): T {
  if (result.error) {
    const code = result.error.code;
    if (code === '42501') throw new ToolError('FORBIDDEN', 'Esta cuenta no tiene permisos para esta operación.');
    if (code === 'PT409' || code === '40001' || code === '23505') throw new ToolError('CONFLICT', 'Los datos han cambiado. Consulta de nuevo antes de guardar.');
    if (code === 'P0002') throw new ToolError('NOT_FOUND', 'La receta o el ingrediente ya no existe.');
    if (code === '23503') throw new ToolError('NOT_FOUND', 'Alguna receta o ingrediente ya no existe. Consulta los datos de nuevo.');
    if (code === '22023' || code === '22P02' || code === '23514') throw new ToolError('VALIDATION', 'Los datos no cumplen las reglas del recetario. Revisa cantidades, fechas y datos seleccionados.');
    // Do not expose SQL internals, infrastructure details or credentials to the model.
    throw new ToolError('DATABASE_ERROR', 'No se pudo completar la operación en Supabase. Si era un guardado, consulta el resultado antes de reintentarlo.');
  }
  return result.data;
}

const summary = 'id,name,minutes,servings,pending,meal_types,rating,fitness,difficulty';
const ingredientSelect = 'id,name,category,base_unit,unit_quantity';
const escapePattern = (value: string) => `%${value.replace(/[\\%_]/g, '\\$&')}%`;
const inventoryVersion = (placeId: string, item: InventoryItem) => createHash('sha256')
  .update(inventoryFingerprint([{ id: placeId, name: '', items: [item] }])).digest('hex');

export class LaurelService {
  constructor(private readonly client: SupabaseClient, private readonly config: McpConfig, private readonly userId?: string) {}

  private async requireEditor(): Promise<void> {
    if (!this.userId) throw new ToolError('UNAUTHENTICATED', 'Conecta tu cuenta de Laurel.');
    if (checked(await this.client.rpc('is_recipe_editor')) !== true) throw new ToolError('FORBIDDEN', 'Necesitas una cuenta autorizada de Laurel.');
  }

  async searchRecipes(input: z.infer<typeof searchRecipesSchema>) {
    const ids = [...new Set(input.ingredientIds)];
    let query = ids.length
      ? this.client.rpc('search_recipes_by_ingredients', { p_ingredient_ids: ids, p_sort: input.sort }, { count: 'exact' }).select(summary)
      : this.client.from('recipes').select(summary, { count: 'exact' });
    if (input.search) query = query.ilike('name', escapePattern(input.search));
    if (input.pending !== 'all') query = query.eq('pending', input.pending === 'pending');
    if (input.mealType) query = query.contains('meal_types', [input.mealType]);
    if (input.difficulty) query = query.eq('difficulty', input.difficulty);
    if (!ids.length) {
      const column = { recent: 'created_at', name: 'name', rating: 'rating', time: 'minutes' }[input.sort];
      query = query.order(column, { ascending: ['name', 'time'].includes(input.sort), nullsFirst: false }).order('id');
    }
    const result = await query.range(input.offset, input.offset + input.limit - 1);
    const items = checked(result) ?? [];
    if (!Array.isArray(items)) throw new ToolError('DATABASE_ERROR', 'La consulta no devolvió una lista de recetas.');
    return { items: items.map((item: { id: string }) => ({ ...item, url: `${this.config.siteUrl}/recipes/${item.id}` })),
      total: result.count, offset: input.offset, limit: input.limit };
  }

  async getRecipe(id: string) {
    const row = checked(await this.client.from('recipes').select(`${summary},updated_at,source_url,annotations,recipe_ingredients!recipe_ingredients_recipe_id_fkey(ingredient_id,amount_kind,amount_value,amount_unit,amount_base_unit,amount_unit_quantity,ingredients!recipe_ingredients_ingredient_id_fkey(${ingredientSelect})),recipe_steps(position,description),recipe_cuisine_types(cuisine_types(name)),recipe_photos(storage_path,position,alt_text)`)
      .eq('id', id).maybeSingle());
    if (!row) throw new ToolError('NOT_FOUND', 'La receta no existe.');
    const amounts = mapIngredientAmounts(row.recipe_ingredients as RecipeRow['recipe_ingredients'], item => item.ingredient_id);
    return { ...row, version: row.updated_at, url: `${this.config.siteUrl}/recipes/${id}`,
      ingredientAmounts: amounts,
      steps: [...row.recipe_steps].sort((a, b) => a.position - b.position).map(step => step.description) };
  }

  async searchIngredients(search: string, offset: number, limit: number) {
    const result = await this.client.from('ingredients').select(ingredientSelect, { count: 'exact' })
      .ilike('name', escapePattern(search)).order('name').order('id').range(offset, offset + limit - 1);
    return { items: checked(result) ?? [], total: result.count, offset, limit };
  }

  async getIngredient(id: string) {
    const row = checked(await this.client.from('ingredients').select(`${ingredientSelect},updated_at,ingredient_components!ingredient_components_parent_ingredient_id_fkey(component_ingredient_id,amount_kind,amount_value,amount_unit,amount_base_unit,amount_unit_quantity)`)
      .eq('id', id).maybeSingle()) as (IngredientRow & { updated_at: string }) | null;
    if (!row) throw new ToolError('NOT_FOUND', 'El ingrediente no existe.');
    const components = row.ingredient_components ?? [];
    return { id: row.id, name: row.name, category: row.category, baseUnit: row.base_unit,
      unitQuantity: row.unit_quantity == null ? null : Number(row.unit_quantity), version: row.updated_at,
      derivedFromIds: components.map(component => component.component_ingredient_id).sort(),
      derivedFromAmounts: mapIngredientAmounts(components, component => component.component_ingredient_id),
      url: `${this.config.siteUrl}/ingredients/${id}` };
  }

  async createIngredient(input: z.infer<typeof createIngredientSchema>) {
    await this.requireEditor();
    const id = checked(await this.client.rpc('save_ingredient', { p_id: null, p_name: input.name,
      p_category: input.category, p_base_unit: input.baseUnit, p_unit_quantity: input.unitQuantity,
      p_components: input.derivedFromIds.map(ingredientId => ({ ingredient_id: ingredientId,
        ...(input.derivedFromAmounts[ingredientId] ?? { kind: 'none' }) })),
    }));
    if (!uuid.safeParse(id).success) throw new ToolError('UNCONFIRMED', 'No se pudo confirmar el alta. Busca el ingrediente antes de reintentarlo.');
    return { id, name: input.name, saved: true, url: `${this.config.siteUrl}/ingredients/${id}` };
  }

  async updateIngredient(input: z.infer<typeof updateIngredientSchema>) {
    await this.requireEditor();
    const response = await this.client.rpc('update_mcp_ingredient', {
      p_id: input.id, p_changes: input.changes, p_expected_version: input.expectedVersion,
    });
    if (response.error?.code === 'PGRST202') throw new ToolError('MIGRATION_REQUIRED',
      'Supabase no encuentra la edición de ingredientes. Aplica 20261201000100_mcp_ingredient_updates.sql y recarga la caché de la API. Consulta el ingrediente antes de volver a guardar.');
    const result = checked(response);
    if (!result || result.id !== input.id || typeof result.version !== 'string') throw new ToolError('UNCONFIRMED', 'No se pudo confirmar la actualización. Consulta el ingrediente antes de reintentarlo.');
    return { id: result.id, version: result.version, saved: true, url: `${this.config.siteUrl}/ingredients/${result.id}` };
  }

  private async readInventory(): Promise<InventoryPlace[]> {
    const response = await this.client.rpc('get_inventory');
    if (response.error?.code === 'PGRST202') throw new ToolError('MIGRATION_REQUIRED',
      'Supabase no encuentra el inventario. Revisa las migraciones de inventario existentes y recarga la caché de la API.');
    const places = checked(response);
    if (!validInventory(places)) throw new ToolError('DATABASE_ERROR', 'El inventario no tiene un formato válido.');
    return places;
  }

  async getInventory() {
    await this.requireEditor();
    const places = await this.readInventory();
    return { places: places.map(place => ({ ...place, items: place.items.map(item => ({ ...item,
      version: inventoryVersion(place.id, item), editableIngredient: item.ingredientId !== null && item.recipeId === null,
    })) })) };
  }

  async manageInventoryIngredient(input: z.infer<typeof manageInventoryIngredientSchema>) {
    await this.requireEditor();
    const places = await this.readInventory();
    const place = places.find(value => value.id.toLowerCase() === input.placeId);
    if (!place) throw new ToolError('NOT_FOUND', 'El lugar no existe en tu inventario. Consulta get_inventory.');
    const located = places.flatMap(value => value.items.map(item => ({ placeId: value.id.toLowerCase(), item })))
      .find(value => value.item.id.toLowerCase() === input.itemId);
    if (located && located.placeId !== input.placeId) throw new ToolError('CONFLICT', 'La entrada está en otro lugar. Consulta get_inventory.');
    const previous = located?.item ?? null;
    if (previous && (previous.ingredientId === null || previous.recipeId !== null)) throw new ToolError('VALIDATION', 'Esta herramienta solo modifica ingredientes del inventario, no productos libres ni recetas preparadas.');
    if (input.action !== 'add') {
      if (!previous) {
        if (input.action === 'remove') return { action: input.action, placeId: input.placeId, itemId: input.itemId, saved: true, alreadyAbsent: true };
        throw new ToolError('NOT_FOUND', 'La entrada ya no existe. Consulta get_inventory.');
      }
      if (inventoryVersion(input.placeId, previous) !== input.expectedVersion) throw new ToolError('CONFLICT', 'La entrada ha cambiado. Consulta get_inventory antes de modificarla.');
    }
    let desired: InventoryItem | null = null;
    if (input.action !== 'remove') {
      const ingredientId = input.action === 'add' ? input.ingredientId! : previous!.ingredientId!;
      let ingredient: Ingredient | undefined;
      // Unrelated edits and removals keep snapshots even if the catalogue ingredient was deleted.
      if (input.action === 'add' || input.amount !== undefined) {
        const row = checked(await this.client.from('ingredients').select(ingredientSelect).eq('id', ingredientId).maybeSingle()) as IngredientRow | null;
        if (!row) throw new ToolError('NOT_FOUND', 'El ingrediente ya no existe. Busca un ingrediente real con search_ingredients.');
        ingredient = { id: row.id, name: row.name, category: row.category, baseUnit: row.base_unit,
          unitQuantity: row.unit_quantity == null ? null : Number(row.unit_quantity) };
      }
      const originalAmount = previous?.ingredientId?.toLowerCase() === ingredientId.toLowerCase() ? previous.amount : null;
      let nextAmount = previous?.amount ?? null;
      if (input.amount !== undefined || input.action === 'add') {
        const requested = input.amount ?? null;
        nextAmount = requested?.kind === 'specific'
          ? measuredAmount(requested.unit, requested.value, ingredient, originalAmount)
          : requested;
        if (!allowedIngredientAmount(nextAmount, ingredient, originalAmount)) throw new ToolError('VALIDATION', 'La cantidad no coincide con las medidas del ingrediente. Consulta search_ingredients.');
      }
      desired = input.action === 'add'
        ? { id: input.itemId, ingredientId: ingredient!.id, name: ingredient!.name, category: ingredient!.category,
          recipeId: null, servings: null, amount: nextAmount, space: input.space!, enteredOn: input.enteredOn!, arrivedOn: input.arrivedOn ?? input.enteredOn! }
        : { ...previous!, amount: nextAmount,
          ...(input.space !== undefined ? { space: input.space } : {}),
          ...(input.enteredOn !== undefined ? { enteredOn: input.enteredOn } : {}),
          ...(input.arrivedOn !== undefined ? { arrivedOn: input.arrivedOn } : {}) };
      if (!validInventory([{ ...place, items: [desired] }])) throw new ToolError('VALIDATION', 'Revisa las cantidades y las fechas de entrada y llegada del ingrediente.');
      if (input.action === 'add' && previous) {
        if (inventoryVersion(input.placeId, previous) !== inventoryVersion(input.placeId, desired)) throw new ToolError('CONFLICT', 'Ese ID ya identifica otra entrada o ha cambiado. Consulta get_inventory.');
        return { action: input.action, placeId: input.placeId, itemId: input.itemId, saved: true, alreadyPresent: true, version: inventoryVersion(input.placeId, previous) };
      }
    }
    const change: InventoryChange = { placeId: input.placeId, itemId: input.itemId,
      before: input.action === 'add' ? null : previous, after: desired };
    const response = await this.client.rpc('apply_inventory_changes', { p_changes: [change] });
    if (response.error?.code === 'PGRST202') throw new ToolError('MIGRATION_REQUIRED',
      'Supabase no encuentra el guardado del inventario. Revisa las migraciones de inventario existentes y recarga la caché de la API.');
    if (checked(response) !== true) throw new ToolError('UNCONFIRMED', 'No se pudo confirmar el cambio. Consulta get_inventory antes de reintentarlo.');
    // No follow-up read can turn a committed write into an apparent failure.
    return { action: input.action, placeId: input.placeId, itemId: input.itemId, saved: true,
      ...(desired ? { version: inventoryVersion(input.placeId, desired) } : {}) };
  }

  async createRecipe(input: z.infer<typeof createRecipeSchema>) {
    await this.requireEditor();
    const ingredients = checked(await this.client.from('ingredients').select(ingredientSelect).in('id', input.ingredientIds)) as IngredientRow[] | null;
    if (!ingredients || ingredients.length !== input.ingredientIds.length) throw new ToolError('NOT_FOUND', 'Busca y selecciona ingredientes existentes antes de guardar.');
    for (const row of ingredients) {
      if (!allowedIngredientAmount(input.ingredientAmounts[row.id] ?? null, { id: row.id, name: row.name, category: row.category,
        baseUnit: row.base_unit, unitQuantity: row.unit_quantity === null ? null : Number(row.unit_quantity) })) {
        throw new ToolError('VALIDATION', `La cantidad de ${row.name} no coincide con sus medidas. Consulta search_ingredients.`);
      }
    }
    // The transaction creates only; the caller cannot supply an existing recipe ID.
    const result = checked(await this.client.rpc('save_recipe_optimized', { p_id: null, p_recipe: input }));
    const id = result?.[0]?.id;
    if (typeof id !== 'string') throw new ToolError('UNCONFIRMED', 'No se pudo confirmar el guardado. Busca la receta antes de reintentarlo.');
    // No follow-up read: a failed read must not turn a committed create into a retry/duplicate.
    return { id, name: input.name, url: `${this.config.siteUrl}/recipes/${id}`, saved: true };
  }

  async getDailyPlan(date: string) {
    await this.requireEditor();
    const result = checked(await this.client.rpc('get_mcp_scheduled_day', { p_date: date }));
    if (!result || !Array.isArray(result.meals) || typeof result.version !== 'string') throw new ToolError('DATABASE_ERROR', 'El plan recibido no es válido.');
    return result;
  }

  async updateRecipe(input: z.infer<typeof updateRecipeSchema>) {
    await this.requireEditor();
    const response = await this.client.rpc('update_mcp_recipe', {
      p_id: input.id, p_changes: input.changes, p_expected_version: input.expectedVersion,
    });
    if (response.error?.code === 'PGRST202') throw new ToolError('MIGRATION_REQUIRED',
      'Supabase no encuentra la función de edición de recetas. Aplica 20261124000100_mcp_recipe_updates.sql y recarga la caché de la API. Consulta la receta antes de volver a guardar.');
    const result = checked(response);
    if (!result || result.id !== input.id || typeof result.version !== 'string') throw new ToolError('UNCONFIRMED', 'No se pudo confirmar la actualización. Consulta la receta antes de reintentarlo.');
    return { id: result.id, version: result.version, saved: true, url: `${this.config.siteUrl}/recipes/${result.id}` };
  }

  async saveDailyPlan(date: string, meals: MealSelection[], expectedVersion: string) {
    await this.requireEditor();
    checked(await this.client.rpc('save_mcp_scheduled_day', { p_date: date, p_meals: meals, p_expected_version: expectedVersion }));
    return { date, saved: true };
  }
}
