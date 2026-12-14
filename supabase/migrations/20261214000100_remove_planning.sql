-- Retire all meal planning, including the archived plans.
-- Existing recipes, ingredients, profiles and personal interactions are preserved.
begin;

drop function if exists public.shopping_ingredients_from_plan(date, date);
drop function if exists public.shopping_plan_amounts(date, date);
drop function if exists public.get_mcp_scheduled_day(date);
drop function if exists public.save_mcp_scheduled_day(date, jsonb, text);
drop function if exists public.add_scheduled_recipe(date, text, integer, uuid, text, jsonb);
drop function if exists public.add_scheduled_recipe(date, text, integer, uuid, text);
drop function if exists public.save_scheduled_day(date, jsonb);

drop table if exists public.scheduled_meals;
drop table if exists public.meal_plans;

drop function if exists public.touch_meal_plan();
drop function if exists public.unique_meal_plan_recipes(jsonb);
drop function if exists public.valid_meal_plan_entries(jsonb, integer);
drop function if exists public.valid_scheduled_recipes(jsonb);
drop function if exists public.check_recipe_choices(uuid, jsonb, jsonb);
drop function if exists public.valid_recipe_choices(jsonb);

notify pgrst, 'reload schema';
commit;
