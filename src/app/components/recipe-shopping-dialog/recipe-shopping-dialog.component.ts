import { DOCUMENT } from '@angular/common';
import { Component, DestroyRef, ElementRef, OnInit, afterNextRender, computed, inject, input, output, signal, viewChild } from '@angular/core';
import { RecipeShoppingChoice } from '../../models/shopping-list.model';
import { ingredientAmountLabel, measuredAmount } from '../../utils/ingredient-measures.utils';
import { lockDialogScroll } from '../../utils/dialog-scroll.utils';
import { RECIPE_INGREDIENT_ROLES } from '../../utils/recipe-ingredients.utils';
import { IconComponent } from '../shared/icon/icon.component';

@Component({
  selector: 'app-recipe-shopping-dialog', standalone: true, imports: [IconComponent],
  templateUrl: './recipe-shopping-dialog.component.html', styleUrl: './recipe-shopping-dialog.component.css',
})
export class RecipeShoppingDialogComponent implements OnInit {
  readonly rows = input.required<RecipeShoppingChoice[]>();
  readonly recipeName = input.required<string>();
  readonly servings = input<number | null>(null);
  readonly initialSelection = input<string[] | null>(null);
  readonly busy = input(false);
  readonly savePending = input(false);
  readonly error = input('');
  readonly confirmed = output<string[]>();
  readonly closed = output<void>();
  readonly selected = signal<Set<string>>(new Set());
  readonly selectedCount = computed(() => this.rows().filter(row => this.selected().has(row.originalId)).length);
  readonly groups = computed(() => RECIPE_INGREDIENT_ROLES.map(option => ({
    role: option.value, label: option.groupLabel,
    rows: this.rows().filter(row => (row.role ?? 'main') === option.value),
  })).filter(group => group.rows.length));
  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');

  constructor() {
    const document = inject(DOCUMENT), previousFocus = document.activeElement as HTMLElement | null;
    let unlock: (() => void) | undefined;
    afterNextRender(() => { unlock = lockDialogScroll(document); this.dialog().nativeElement.showModal(); });
    inject(DestroyRef).onDestroy(() => {
      this.dialog().nativeElement.close(); unlock?.();
      if (previousFocus?.isConnected) previousFocus.focus({ preventScroll: true });
    });
  }

  ngOnInit(): void { this.selected.set(new Set(this.initialSelection() ?? this.rows().map(row => row.originalId))); }

  toggle(originalId: string, checked: boolean): void {
    if (this.busy() || this.savePending() || !this.rows().some(row => row.originalId === originalId)) return;
    this.selected.update(current => {
      const next = new Set(current);
      if (checked) next.add(originalId); else next.delete(originalId);
      return next;
    });
  }

  amountLabel(row: RecipeShoppingChoice): string {
    return ingredientAmountLabel(row.amount ?? measuredAmount('pieza', 1, row.ingredient), true, row.ingredient) ?? '1 unidad';
  }

  confirm(): void {
    if (!this.busy() && this.selectedCount()) this.confirmed.emit(this.rows().filter(row => this.selected().has(row.originalId)).map(row => row.originalId));
  }

  close(): void { if (!this.busy()) this.closed.emit(); }
}
