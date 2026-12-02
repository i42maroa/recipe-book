import { Component, DestroyRef, inject, input, output } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormControl, ReactiveFormsModule } from '@angular/forms';
import { RecipeIngredientAlternative, RecipeIngredientAmount } from '../../models/recipe.model';
import { IngredientService } from '../../services/ingredient.service';
import { IngredientFilterComponent } from '../shared/filters/ingredient-filter/ingredient-filter.component';
import { IngredientAmountComponent } from '../shared/ingredient-amount/ingredient-amount.component';

@Component({ selector: 'app-ingredient-alternatives-editor', standalone: true,
  imports: [ReactiveFormsModule, IngredientFilterComponent, IngredientAmountComponent],
  templateUrl: './ingredient-alternatives-editor.component.html', styleUrl: './ingredient-alternatives-editor.component.css' })
export class IngredientAlternativesEditorComponent {
  readonly ingredientId = input.required<string>();
  readonly alternatives = input<RecipeIngredientAlternative[]>([]);
  readonly disabled = input(false);
  readonly changed = output<RecipeIngredientAlternative[]>();
  readonly ingredients = inject(IngredientService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly controls = new Map<string, FormControl<RecipeIngredientAmount | null>>();
  selectedIds(): string[] { return [this.ingredientId(), ...this.alternatives().map(item => item.ingredientId)]; }
  select(ids: string[]): void {
    if (this.disabled()) return;
    this.changed.emit([...new Set(ids)].filter(id => id !== this.ingredientId()).map(id => this.alternatives().find(item => item.ingredientId === id) ?? { ingredientId: id, amount: null }));
  }
  remove(id: string): void {
    if (this.disabled()) return;
    this.controls.delete(id); this.changed.emit(this.alternatives().filter(item => item.ingredientId !== id));
  }
  amountControl(id: string): FormControl<RecipeIngredientAmount | null> {
    let control = this.controls.get(id);
    if (!control) {
      control = new FormControl(this.alternatives().find(item => item.ingredientId === id)?.amount ?? null);
      this.controls.set(id, control); const current = control;
      control.valueChanges.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(amount => {
        if (!this.disabled() && this.controls.get(id) === current) this.changed.emit(this.alternatives().map(item => item.ingredientId === id ? { ...item, amount } : item));
      });
    }
    return control;
  }
}
