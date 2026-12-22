import { AuthService } from './auth.service';
import { Injectable, effect, inject, signal } from '@angular/core';
import { BehaviorSubject } from 'rxjs';
import { Router } from '@angular/router';
import { Ingredient, Recipe } from '../models/recipe.model';
import { BaseFormType, RecipeFormSection, RecipeFormValue } from '../models/form.model';
import { NotificationService } from './notification.service';
import { RecipeSaveError, RecipeService } from './recipe.service';

export interface FormDialogState {
  formType: BaseFormType;
  recipeToEdit: Recipe | null;
  ingredientToEdit: Ingredient | null;
  recipeSection: RecipeFormSection;
}

@Injectable({ providedIn: 'root' })
export class FormService {
  readonly saving = signal(false);
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  private readonly dialogSubject = new BehaviorSubject<FormDialogState | null>(null);
  readonly dialog$ = this.dialogSubject.asObservable();

  constructor(
    private readonly recipes: RecipeService,
    private readonly notifications: NotificationService,
  ) {
    effect(() => { if (!this.auth.canEdit()) this.dialogSubject.next(null); });
  }

  openForm(formType: BaseFormType, item?: Recipe | Ingredient, recipeSection: RecipeFormSection = 'details'): void {
    if (!this.auth.canEdit() || this.saving()) return;
    this.dialogSubject.next({
      formType,
      recipeSection,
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
    const { photos, photoFiles } = value;
    const details = { name: value.name.trim(), mealTypes: value.mealTypes, cuisineTypes: value.cuisineTypes,
      difficulty: value.difficulty, minutes: value.minutes, servings: value.servings, sourceUrl: value.sourceUrl, fitness: value.fitness };
    const photoChanges = { originalPhotos: state?.recipeToEdit?.photos ?? [], retainedPhotos: photos, files: photoFiles };
    let recoveredDraft = false;
    try {
      if (state.recipeToEdit) {
        const changes = state.recipeSection === 'ingredients'
          ? { ingredientIds: value.ingredientIds, ingredientAmounts: value.ingredientAmounts, ingredientRoles: value.ingredientRoles, ingredientAlternatives: value.ingredientAlternatives }
          : state.recipeSection === 'preparation' ? { steps: value.steps, stepDetails: value.stepDetails, tools: value.tools } : details;
        if (state.recipeSection === 'photos') await this.recipes.updatePhotos(state.recipeToEdit, photoChanges);
        else {
          const id = await this.recipes.updateSection(state.recipeToEdit, changes);
          recoveredDraft = state.recipeToEdit.status === 'testing' && this.recipes.getById(id)?.status === 'draft';
        }
      } else {
        const id = await this.recipes.create({ ...details, status: 'draft', pending: true, rating: null,
          ingredientIds: [], steps: [], annotations: '' });
        void this.router.navigate(['/recipes', id]);
      }
      this.notifications.success(recoveredDraft ? 'Cambios guardados como borrador. Completa la receta antes de pasarla a Por probar.'
        : wasEditing ? 'Receta actualizada.' : 'Tu receta ya está guardada. ¡Que aproveche!');
      this.dialogSubject.next(null);
    } catch (error) {
      if (error instanceof RecipeSaveError) {
        const savedRecipe = this.recipes.getById(error.recipeId);
        if (savedRecipe) this.dialogSubject.next({ ...state, formType: 'recipe', recipeToEdit: savedRecipe, ingredientToEdit: null });
      }
      const message = (error as { message?: unknown } | null)?.message;
      this.notifications.error(typeof message === 'string' && message.trim() ? message : 'No se pudo guardar la receta.');
    } finally { this.saving.set(false); }
  }
}

