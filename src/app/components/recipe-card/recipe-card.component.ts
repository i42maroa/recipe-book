import { recipeToolIcon, cuisineFlag, mealPhotoClass } from '../../utils/recipe-display.utils';
import { Component, computed, input, output } from '@angular/core';
import { CuisineType, RecipePhoto, RecipeIngredientChoices } from '../../models/recipe.model';
import { RecipeCard } from '../../models/recipe-card.model';
import { MealIconComponent } from '../shared/meal-icon/meal-icon.component';
import { IconComponent } from '../shared/icon/icon.component';
import { DifficultyTonePipe } from '../../pipes/difficulty-tone.pipe';
import { IngredientTagComponent } from '../shared/ingredient-tag/ingredient-tag.component';

@Component({
  selector: 'app-recipe-card', standalone: true, imports: [MealIconComponent, IconComponent, DifficultyTonePipe, IngredientTagComponent],
  templateUrl: './recipe-card.component.html',
  styleUrl: './recipe-card.component.css'
})
export class RecipeCardComponent {
  readonly toolIcon = recipeToolIcon;
  readonly recipe = input.required<RecipeCard>();
  readonly selected = output<RecipeCard>();
  readonly priority = input(false);
  readonly compact = input(false);
  readonly showPhoto = input(true);
  readonly disabled = input(false);
  readonly interactive = input(true);
  readonly ingredientFilterIds = input<string[]>([]);
  readonly inventoryIngredientIds = input<string[] | null>(null);
  readonly ingredientChoices = input<RecipeIngredientChoices | null>(null);
  private readonly ingredientOptions = computed(() => (this.recipe().ingredients ?? []).map(ingredient => {
    const choices = this.ingredientChoices();
    if (choices === null) return ingredient;
    const choice = choices[ingredient.id];
    return choice ? { id: choice.ingredientId, name: ingredient.alternatives?.find(option => option.id === choice.ingredientId)?.name ?? 'Alternativa elegida', alternatives: [] }
      : { ...ingredient, alternatives: [] };
  }));
  readonly matchedIngredients = computed(() => {
    const inventoryIds = this.inventoryIngredientIds();
    if (inventoryIds !== null) {
      const available = new Set(inventoryIds.map(id => id.toLowerCase()));
      return this.ingredientOptions().flatMap(ingredient => {
        if (available.has(ingredient.id.toLowerCase())) return [ingredient];
        const alternative = ingredient.alternatives?.find(option => available.has(option.id.toLowerCase()));
        return alternative ? [{ ...alternative, name: alternative.name + ' (por ' + ingredient.name + ')' }] : [];
      });
    }
    const source = inventoryIds === null ? this.recipe().matchedIngredients : this.recipe().ingredients;
    const ingredients = new Map((source ?? []).map(ingredient => [ingredient.id.toLowerCase(), ingredient]));
    return [...new Set((inventoryIds ?? this.ingredientFilterIds()).map(id => id.toLowerCase()))]
      .flatMap(id => ingredients.has(id) ? [ingredients.get(id)!] : []);
  });
  readonly missingIngredients = computed(() => {
    const inventoryIds = this.inventoryIngredientIds();
    if (inventoryIds === null) return [];
    const available = new Set(inventoryIds.map(id => id.toLowerCase()));
    const ingredients = new Map(this.ingredientOptions().map(ingredient => [ingredient.id.toLowerCase(), ingredient]));
    return [...ingredients.values()].filter(ingredient => !available.has(ingredient.id.toLowerCase()) && !ingredient.alternatives?.some(option => available.has(option.id.toLowerCase())));
  });
  activePhotoIndex = 0;
  currentPhoto(): RecipePhoto | undefined {
    const photos = this.recipe().photos ?? [];
    return photos.length ? photos[this.activePhotoIndex % photos.length] : undefined;
  }
  changePhoto(direction: number, event: Event): void {
    event.stopPropagation();
    if (event instanceof KeyboardEvent) event.preventDefault();
    const count = this.recipe().photos?.length ?? 0;
    if (count) this.activePhotoIndex = (this.activePhotoIndex + direction + count) % count;
  }
  selectCard(event: Event): void {
    if (!this.interactive()) return;
    if (event instanceof KeyboardEvent) {
      event.preventDefault();
      event.stopPropagation();
    }
    if (!this.disabled()) this.selected.emit(this.recipe());
  }
  cuisineFlag(cuisine: CuisineType): string { return cuisineFlag(cuisine); }
  photoClass(): string { return mealPhotoClass(this.recipe().mealTypes[0]); }
}

