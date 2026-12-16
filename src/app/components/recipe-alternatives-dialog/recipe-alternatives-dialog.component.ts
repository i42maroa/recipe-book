import { DOCUMENT } from '@angular/common';
import { Component, DestroyRef, ElementRef, afterNextRender, computed, effect, inject, input, output, signal, viewChild } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { Recipe, RecipeIngredientAlternative } from '../../models/recipe.model';
import { AuthService } from '../../services/auth.service';
import { IngredientService } from '../../services/ingredient.service';
import { RecipeService } from '../../services/recipe.service';
import { RecipeAlternativeSelection, RecipeAlternativeSelections, recipeAlternativeGroups } from '../../utils/recipe-alternatives.utils';
import { ingredientAmountLabel } from '../../utils/ingredient-measures.utils';
import { lockDialogScroll } from '../../utils/dialog-scroll.utils';
import { IconComponent } from '../shared/icon/icon.component';

@Component({ selector: 'app-recipe-alternatives-dialog', standalone: true, imports: [IconComponent],
  templateUrl: './recipe-alternatives-dialog.component.html', styleUrl: './recipe-alternatives-dialog.component.css' })
export class RecipeAlternativesDialogComponent {
  readonly recipeId = input.required<string>();
  readonly recipe = input<Recipe | null>(null);
  readonly selections = input<RecipeAlternativeSelections>({});
  readonly selectionChanged = output<RecipeAlternativeSelection>();
  readonly restored = output<void>();
  readonly hasSelections = computed(() => Object.keys(this.selections()).length > 0);
  readonly closed = output<void>();
  private readonly recipes = inject(RecipeService);
  readonly ingredients = inject(IngredientService);
  private readonly auth = inject(AuthService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly document = inject(DOCUMENT);
  private readonly dialog = viewChild<ElementRef<HTMLDialogElement>>('dialog');
  private readonly owner = this.auth.user()?.id;
  private revision = 0;
  private readonly catalog = toSignal(this.ingredients.ingredients$, { initialValue: [] });
  readonly loadedRecipe = signal<Recipe | null>(null);
  readonly loading = signal(true);
  readonly error = signal('');
  readonly groups = computed(() => this.loadedRecipe() ? recipeAlternativeGroups(this.loadedRecipe()!, this.catalog()) : []);
  constructor() {
    const previousFocus = this.document.activeElement as HTMLElement | null;
    let release: (() => void) | undefined;
    afterNextRender(() => { release = lockDialogScroll(this.document); this.dialog()?.nativeElement.showModal(); });
    this.destroyRef.onDestroy(() => { this.dialog()?.nativeElement.close(); release?.(); if (previousFocus?.isConnected) previousFocus.focus({ preventScroll: true }); });
    effect(() => { if (this.auth.user()?.id !== this.owner) this.closed.emit(); });
    afterNextRender(() => { void this.load(); });
  }
  async load(): Promise<void> {
    const revision = ++this.revision;
    this.loading.set(true); this.error.set('');
    try {
      const recipe = this.recipe() ?? await this.recipes.loadRecipe(this.recipeId());
      if (this.destroyRef.destroyed || revision !== this.revision) return;
      if (!recipe) throw new Error('La receta ya no está disponible.');
      await this.ingredients.ensureByIds([...recipe.ingredientIds,
        ...Object.values(recipe.ingredientAlternatives ?? {}).flatMap(options => options.map(option => option.ingredientId))]);
      if (this.destroyRef.destroyed || revision !== this.revision) return;
      this.loadedRecipe.set(recipe);
    } catch (error) { if (!this.destroyRef.destroyed && revision === this.revision) this.error.set(error instanceof Error ? error.message : 'No se pudieron cargar las alternativas.'); }
    finally { if (!this.destroyRef.destroyed && revision === this.revision) this.loading.set(false); }
  }
  amountLabel(option: RecipeIngredientAlternative): string | null { return ingredientAmountLabel(option.amount, true, this.ingredients.getById(option.ingredientId)); }

  selectAlternative(originalId: string, ingredientId: string): void {
    const recipe = this.loadedRecipe();
    if (this.loading() || this.error() || !recipe || this.destroyRef.destroyed || !recipe.ingredientIds.includes(originalId) || !this.ingredients.getById(ingredientId)) return;
    if (ingredientId !== originalId && !recipe.ingredientAlternatives?.[originalId]?.some(option => option.ingredientId === ingredientId)) return;
    this.selectionChanged.emit({ recipeId: recipe.id, originalId,
      ingredientId: this.selections()[originalId] === ingredientId ? originalId : ingredientId });
  }

}
