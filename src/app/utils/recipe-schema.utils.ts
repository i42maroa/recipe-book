/** Only retry schema errors for the optional alternatives relation. */
export function missingRecipeAlternatives(error: { code?: string; message?: string; details?: string; hint?: string } | null): boolean {
  return !!error && ['PGRST200', 'PGRST205', '42P01', '42703'].includes(error.code ?? '')
    && [error.message, error.details, error.hint].some(text => text?.includes('recipe_ingredient_alternatives'));
}
