import { Injectable, effect, inject } from '@angular/core';
import { Subject } from 'rxjs';
import { MealSelection, MealSlot, PortionMode, RecipeSummary, ScheduledMeal, ScheduledRecipeAddition } from '../models/scheduled-meal.model';
import { calendarWeek, dateNumber, shiftDate, validateDay } from '../utils/scheduled-meal.utils';
import { AuthService } from './auth.service';
import { SupabaseService } from './supabase.service';
import { RecipeIngredientChoices } from '../models/recipe.model';
import { missingRecipeAlternatives } from '../utils/recipe-schema.utils';

@Injectable({ providedIn: 'root' })
export class ScheduledMealService {
  private readonly changesSubject = new Subject<void>();
  readonly changes$ = this.changesSubject.asObservable();
  private readonly auth = inject(AuthService);
  private readonly supabase = inject(SupabaseService);
  private cacheOwner: string | undefined;
  private generation = 0;
  private alternativesAvailable = true;
  private readonly days = new Map<string, { meals: ScheduledMeal[]; expires: number }>();

  constructor() { effect(() => { this.syncOwner(); }); }

  private syncOwner(): string | undefined {
    const owner = this.auth.canEdit() ? this.auth.user()?.id : undefined;
    if (owner !== this.cacheOwner) { this.days.clear(); this.generation++; this.cacheOwner = owner; }
    return owner;
  }
  private remember(date: string, meals: ScheduledMeal[]): void {
    this.days.delete(date);
    this.days.set(date, { meals: structuredClone(meals), expires: Date.now() + 300_000 });
    while (this.days.size > 56) this.days.delete(this.days.keys().next().value!);
  }

  getWeek(start: string, signal?: AbortSignal): Promise<ScheduledMeal[]> {
    if (!Number.isFinite(dateNumber(start))) return Promise.reject(new Error('La fecha no es válida.'));
    return this.getRange(start, shiftDate(start, 6), signal);
  }

  getDay(date: string, signal?: AbortSignal, force = false): Promise<ScheduledMeal[]> { return this.getRange(date, date, signal, force); }

  private async getRange(start: string, end: string, signal?: AbortSignal, force = false): Promise<ScheduledMeal[]> {
    if (!Number.isFinite(dateNumber(start)) || !Number.isFinite(dateNumber(end))) throw new Error('La fecha no es válida.');
    const owner = this.syncOwner();
    await this.auth.requireEditor();
    if (!owner || this.syncOwner() !== owner) throw new Error('La sesión ha cambiado.');
    const generation = this.generation;
    signal?.throwIfAborted();
    const dates = calendarWeek(start).map(day => day.date).filter(date => date <= end);
    if (!force && dates.every(date => (this.days.get(date)?.expires ?? 0) > Date.now())) {
      return structuredClone(dates.flatMap(date => this.days.get(date)!.meals));
    }
    let query = this.supabase.requireClient().from('scheduled_meals')
      .select('meal_date,slot,servings,recipes').eq('owner_id', owner).gte('meal_date', start).lte('meal_date', end)
      .order('meal_date').order('slot');
    if (signal) query = query.abortSignal(signal);
    const { data, error } = await query.returns<{ meal_date: string; slot: ScheduledMeal['slot']; servings: number; recipes: ScheduledMeal['recipes'] }[]>();
    if (error) throw error;
    if (this.auth.user()?.id !== owner || !this.auth.canEdit()) throw new Error('La sesión ha cambiado.');
    signal?.throwIfAborted();
    const meals = (data ?? []).map(row => ({ date: row.meal_date, slot: row.slot, servings: row.servings, recipes: row.recipes }));
    if (generation === this.generation) for (const date of dates) this.remember(date, meals.filter(meal => meal.date === date));
    return meals;
  }

  async saveDay(date: string, meals: MealSelection[]): Promise<void> {
    const snapshot = structuredClone(meals);
    const validation = validateDay(date, snapshot);
    if (validation) throw new Error(validation);
    const owner = this.syncOwner();
    await this.auth.requireEditor();
    if (!owner || this.syncOwner() !== owner) throw new Error('La sesión ha cambiado.');
    this.invalidateDate(date);
    try {
      const { error } = await this.supabase.requireClient().rpc('save_scheduled_day', { p_date: date, p_meals: snapshot });
      if (error) throw error;
      if (this.auth.user()?.id !== owner || !this.auth.canEdit()) throw new Error('La sesión ha cambiado.');
    } finally {
      // A read started during the write must not restore stale meals, even if
      // the server committed the write but its response was lost.
      if (this.auth.user()?.id === owner && this.auth.canEdit() && this.cacheOwner === owner) this.invalidateDate(date);
    }
    this.remember(date, snapshot.filter(meal => meal.recipes.length).map(meal => ({ ...meal, date })));
  }

  async addRecipe(date: string, slot: MealSlot, servings: number, recipeId: string, mode: PortionMode, ingredientChoices: RecipeIngredientChoices = {}): Promise<ScheduledRecipeAddition> {
    const choices = structuredClone(ingredientChoices);
    const validation = validateDay(date, [{ slot, servings, recipes: [{ recipeId, mode, ...(Object.keys(choices).length ? { ingredientChoices: choices } : {}) }] }]);
    if (validation) throw new Error(validation);
    const owner = this.syncOwner();
    await this.auth.requireEditor();
    if (!owner || this.syncOwner() !== owner) throw new Error('La sesión ha cambiado.');
    this.invalidateDate(date);
    try {
      const { data, error } = await this.supabase.requireClient().rpc('add_scheduled_recipe', {
        p_date: date, p_slot: slot, p_servings: servings, p_recipe_id: recipeId, p_mode: mode,
        ...(Object.keys(choices).length ? { p_ingredient_choices: choices } : {}),
      });
      if (this.auth.user()?.id !== owner || !this.auth.canEdit()) throw new Error('La sesión ha cambiado.');
      if (error) {
        if (['PGRST202', '42883'].includes(error.code)) throw new Error('Falta actualizar Planificación en Supabase. Aplica la migración 20261026000300_add_scheduled_recipe.sql.');
        throw error;
      }
      const result = data as ScheduledRecipeAddition | null;
      const meal = result?.meal;
      if (typeof result?.added !== 'boolean' || !meal || meal.date !== date || meal.slot !== slot
        || !Array.isArray(meal.recipes) || meal.recipes.some(item => !item || typeof item.recipeId !== 'string')
        || validateDay(date, [meal]) || !meal.recipes.some(item => item.recipeId.toLowerCase() === recipeId.toLowerCase())) {
        throw new Error('No se pudo confirmar que la receta esté planificada. Vuelve a intentarlo.');
      }
      return structuredClone(result);
    } finally {
      // The response contains one slot, so never cache it as if it were the whole day.
      // Also invalidate reads started during the write, including a lost response.
      if (this.auth.user()?.id === owner && this.auth.canEdit() && this.cacheOwner === owner) this.invalidateDate(date);
    }
  }

  private invalidateDate(date: string): void {
    this.generation++;
    this.days.delete(date);
    this.changesSubject.next();
  }

  async recipeSummaries(ids: string[], signal?: AbortSignal): Promise<Record<string, RecipeSummary>> {
    const result: Record<string, RecipeSummary> = {};
    for (let offset = 0; offset < ids.length; offset += 100) {
      signal?.throwIfAborted();
      const withAlternatives = this.alternativesAvailable;
      let query = this.supabase.requireClient().from('recipes').select('id,name,servings,meal_types,pending' + (withAlternatives ? ',recipe_ingredient_alternatives!recipe_ingredient_alternatives_recipe_id_fkey(count)' : ''))
        .in('id', ids.slice(offset, offset + 100));
      if (signal) query = query.abortSignal(signal);
      const { data, error } = await query.returns<(Omit<RecipeSummary, 'mealTypes'> & { meal_types: RecipeSummary['mealTypes'] | null; recipe_ingredient_alternatives?: { count: number }[] })[]>();
      if (error && withAlternatives && missingRecipeAlternatives(error)) {
        this.alternativesAvailable = false;
        return this.recipeSummaries(ids, signal);
      }
      if (error) throw error;
      for (const row of data ?? []) result[row.id] = { id: row.id, name: row.name, servings: row.servings, mealTypes: row.meal_types ?? [], pending: row.pending, hasAlternatives: !!row.recipe_ingredient_alternatives?.[0]?.count };
    }
    return result;
  }
}
