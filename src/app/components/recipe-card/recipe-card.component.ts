import { mealPhotoClass } from '../../utils/recipe-display.utils';
import { Component, computed, input, output } from '@angular/core';
import { RecipePhoto } from '../../models/recipe.model';
import { RecipeCard } from '../../models/recipe-card.model';
import { MealIconComponent } from '../shared/meal-icon/meal-icon.component';
import { IconComponent } from '../shared/icon/icon.component';
import { DifficultyTonePipe } from '../../pipes/difficulty-tone.pipe';
import { IngredientTagComponent } from '../shared/ingredient-tag/ingredient-tag.component';
import { RecipePhotoDirective } from '../../directives/recipe-photo.directive';
import { RecipePhotoActionsComponent } from '../recipe-photo-actions/recipe-photo-actions.component';

@Component({
  selector: 'app-recipe-card', standalone: true, imports: [MealIconComponent, IconComponent, DifficultyTonePipe, IngredientTagComponent, RecipePhotoDirective, RecipePhotoActionsComponent],
  templateUrl: './recipe-card.component.html',
  styleUrl: './recipe-card.component.css'
})
export class RecipeCardComponent {
  readonly recipe = input.required<RecipeCard>();
  readonly selected = output<RecipeCard>();
  readonly collectionSelected = output<{ recipe: RecipeCard; field: 'favorite' | 'to_cook' }>();
  readonly retryCollections = output<void>();
  readonly showCollections = input(false);
  readonly signedIn = input(false);
  readonly collectionOwner = input('');
  readonly collectionsBusy = input(false);
  readonly collectionsLoading = input(false);
  readonly collectionsUnavailable = input(false);
  readonly collectionsError = input('');
  readonly favorite = input(false);
  readonly pending = input(false);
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
  toggleCollection(field: 'favorite' | 'to_cook'): void {
    if (!this.showCollections() || !this.interactive() || this.disabled() || this.collectionsBusy() || this.collectionsLoading() || this.collectionsUnavailable()) return;
    this.collectionSelected.emit({ recipe: this.recipe(), field });
  }
  photoClass(): string { return mealPhotoClass(this.recipe().mealTypes[0]); }
}
