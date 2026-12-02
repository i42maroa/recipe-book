import { DOCUMENT } from '@angular/common';
import { Component, DestroyRef, ElementRef, afterNextRender, computed, effect, inject, input, output, signal, viewChild } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { Recipe, RecipeIngredientAlternative, RecipeIngredientChoices } from '../../models/recipe.model';
import { AuthService } from '../../services/auth.service';
import { IngredientService } from '../../services/ingredient.service';
import { RecipeService } from '../../services/recipe.service';
import { recipeAlternativeGroups } from '../../utils/recipe-alternatives.utils';
import { ingredientAmountLabel } from '../../utils/ingredient-measures.utils';
import { lockDialogScroll } from '../../utils/dialog-scroll.utils';
import { IconComponent } from '../shared/icon/icon.component';

@Component({ selector: 'app-recipe-alternatives-dialog', standalone: true, imports: [IconComponent],
  templateUrl: './recipe-alternatives-dialog.component.html', styleUrl: './recipe-alternatives-dialog.component.css' })
export class RecipeAlternativesDialogComponent {
  readonly recipeId = input.required<string>();
  readonly recipe = input<Recipe | null>(null);
  readonly selectable = input(false);
  readonly choices = input<RecipeIngredientChoices>({});
  readonly closed = output<void>();
  readonly applied = output<RecipeIngredientChoices>();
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
  readonly draft = signal<RecipeIngredientChoices>({});
  readonly loading = signal(true);
  readonly error = signal('');
  readonly groups = computed(() => this.loadedRecipe() ? recipeAlternativeGroups(this.loadedRecipe()!, this.catalog(), this.choices()) : []);
  constructor() {
    const previousFocus = this.document.activeElement as HTMLElement | null;
    let release: (() => void) | undefined;
    afterNextRender(() => { release = lockDialogScroll(this.document); this.dialog()?.nativeElement.showModal(); });
    this.destroyRef.onDestroy(() => { this.dialog()?.nativeElement.close(); release?.(); if (previousFocus?.isConnected) previousFocus.focus({ preventScroll: true }); });
    effect(() => { if (this.auth.user()?.id !== this.owner || this.selectable() && !this.auth.canEdit()) this.closed.emit(); });
    afterNextRender(() => { this.draft.set(structuredClone(this.choices())); void this.load(); });
  }
  async load(): Promise<void> {
    const revision = ++this.revision;
    this.loading.set(true); this.error.set('');
    try {
      const [recipe] = await Promise.all([this.recipe() ?? this.recipes.loadRecipe(this.recipeId()), this.ingredients.ensureLoaded()]);
      if (this.destroyRef.destroyed || revision !== this.revision) return;
      if (!recipe) throw new Error('La receta ya no está disponible.');
      this.loadedRecipe.set(recipe);
    } catch (error) { if (!this.destroyRef.destroyed && revision === this.revision) this.error.set(error instanceof Error ? error.message : 'No se pudieron cargar las alternativas.'); }
    finally { if (!this.destroyRef.destroyed && revision === this.revision) this.loading.set(false); }
  }
  amountLabel(option: RecipeIngredientAlternative): string | null { return ingredientAmountLabel(option.amount, true, this.ingredients.getById(option.ingredientId)); }
  selected(baseId: string, optionId: string): boolean { return (this.draft()[baseId]?.ingredientId ?? baseId) === optionId; }
  choose(baseId: string, option: RecipeIngredientAlternative): void {
    if (!this.selectable() || this.loading()) return;
    this.draft.update(values => { const next = { ...values }; if (baseId === option.ingredientId) delete next[baseId]; else next[baseId] = { ingredientId: option.ingredientId, amount: structuredClone(option.amount) }; return next; });
  }
  apply(): void { if (this.selectable() && !this.loading() && !this.error() && this.auth.canEdit() && this.auth.user()?.id === this.owner) this.applied.emit(structuredClone(this.draft())); }
}
