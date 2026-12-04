/** Only retry schema errors for the optional alternatives relation. */
export function missingRecipeAlternatives(error: { code?: string; message?: string; details?: string; hint?: string } | null): boolean {
  return !!error && ['PGRST200', 'PGRST205', '42P01', '42703'].includes(error.code ?? '')
    && [error.message, error.details, error.hint].some(text => text?.includes('recipe_ingredient_alternatives'));
}

export function missingRecipeTools(error: { code?: string; message?: string; details?: string } | null): boolean {
  return !!error && ['42703', 'PGRST204'].includes(error.code ?? '')
    && [error.message, error.details].some(text => typeof text === 'string' && /\btools\b/.test(text) && /\b(?:recipes|search_recipes_by_ingredients|search_recipes_with_all_ingredients)\b/.test(text));
}
