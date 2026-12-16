import { recipeToolIcon, cuisineFlag, mealPhotoClass } from '../../utils/recipe-display.utils';
import { Component, computed, input, output } from '@angular/core';
import { CuisineType, RecipePhoto } from '../../models/recipe.model';
import { RecipeCard } from '../../models/recipe-card.model';
import { MealIconComponent } from '../shared/meal-icon/meal-icon.component';
import { IconComponent } from '../shared/icon/icon.component';
import { DifficultyTonePipe } from '../../pipes/difficulty-tone.pipe';
import { IngredientTagComponent } from '../shared/ingredient-tag/ingredient-tag.component';
import { RecipePhotoDirective } from '../../directives/recipe-photo.directive';

@Component({
  selector: 'app-recipe-card', standalone: true, imports: [MealIconComponent, IconComponent, DifficultyTonePipe, IngredientTagComponent, RecipePhotoDirective],
  templateUrl: './recipe-card.component.html',
  styleUrl: './recipe-card.component.css'
})
export class RecipeCardComponent {
  readonly toolIcon = recipeToolIcon;
  readonly recipe = input.required<RecipeCard>();
  readonly selected = output<RecipeCard>();
  readonly favoriteToggled = output<RecipeCard>();
  readonly showFavorite = input(false);
  readonly favorite = input(false);
  readonly favoriteDisabled = input(false);
  readonly pendingToggled = output<RecipeCard>();
  readonly showPending = input(false);
  readonly pending = input(false);
  readonly pendingDisabled = input(false);
  readonly priority = input(false);
  readonly showPhoto = input(true);
  readonly disabled = input(false);
  readonly interactive = input(true);
  readonly ingredientFilterIds = input<string[]>([]);
  readonly matchedIngredients = computed(() => {
    const ingredients = new Map((this.recipe().matchedIngredients ?? []).map(ingredient => [ingredient.id.toLowerCase(), ingredient]));
    return [...new Set(this.ingredientFilterIds().map(id => id.toLowerCase()))]
      .flatMap(id => ingredients.has(id) ? [ingredients.get(id)!] : []);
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
  toggleFavorite(event: Event): void {
    event.stopPropagation(); event.preventDefault();
    if (this.showFavorite() && !this.disabled() && !this.favoriteDisabled()) this.favoriteToggled.emit(this.recipe());
  }
  photoClass(): string { return mealPhotoClass(this.recipe().mealTypes[0]); }
  togglePending(event: Event): void {
    event.stopPropagation(); event.preventDefault();
    if (this.showPending() && !this.disabled() && !this.pendingDisabled()) this.pendingToggled.emit(this.recipe());
  }
}

