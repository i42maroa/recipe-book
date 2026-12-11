import { AuthService } from './auth.service';
import { Injectable, effect, inject, signal } from '@angular/core';
import { BehaviorSubject } from 'rxjs';
import { Ingredient, Recipe } from '../models/recipe.model';
import { BaseFormType, RecipeFormValue } from '../models/form.model';
import { NotificationService } from './notification.service';
import { RecipeSaveError, RecipeService } from './recipe.service';

export interface FormDialogState {
  formType: BaseFormType;
  recipeToEdit: Recipe | null;
  ingredientToEdit: Ingredient | null;
}

@Injectable({ providedIn: 'root' })
export class FormService {
  readonly saving = signal(false);
  private readonly auth = inject(AuthService);
  private readonly dialogSubject = new BehaviorSubject<FormDialogState | null>(null);
  readonly dialog$ = this.dialogSubject.asObservable();

  constructor(
    private readonly recipes: RecipeService,
    private readonly notifications: NotificationService,
  ) {
    effect(() => { if (!this.auth.canEdit()) this.dialogSubject.next(null); });
  }

  openForm(formType: BaseFormType, item?: Recipe | Ingredient): void {
    if (!this.auth.canEdit() || this.saving()) return;
    this.dialogSubject.next({
      formType,
      recipeToEdit: formType === 'recipe' && item && 'ingredientIds' in item ? item : null,
      ingredientToEdit: formType === 'ingredient' && item && 'category' in item ? item : null,
    });
  }

  close(): void {
    if (this.saving()) return;
    this.dialogSubject.next(null);
  }

  async saveRecipe(value: RecipeFormValue): Promise<void> {
    const state = this.dialogSubject.value;
    if (!state || this.saving()) return;
    this.saving.set(true);
    const wasEditing = !!state?.recipeToEdit;
    const { photos, photoFiles, ...recipeValue } = value;
    const status = value.pending as import('../models/recipe.model').RecipeStatus;
    const pending = status !== 'published';
    const recipe = { ...recipeValue, status, pending, rating: null };
    const photoChanges = { originalPhotos: state?.recipeToEdit?.photos ?? [], retainedPhotos: photos, files: photoFiles };
    try {
      if (state?.recipeToEdit) await this.recipes.update(state.recipeToEdit.id, recipe, photoChanges);
      else await this.recipes.create(recipe, photoChanges);
      this.notifications.success(wasEditing ? 'Receta actualizada.' : 'Tu receta ya está guardada. ¡Que aproveche!');
      this.dialogSubject.next(null);
    } catch (error) {
      if (error instanceof RecipeSaveError) {
        const savedRecipe = this.recipes.getById(error.recipeId);
        if (savedRecipe) this.dialogSubject.next({ formType: 'recipe', recipeToEdit: savedRecipe, ingredientToEdit: null });
      }
      this.notifications.error(error instanceof Error ? error.message : 'No se pudo guardar la receta.');
    } finally { this.saving.set(false); }
  }
}

