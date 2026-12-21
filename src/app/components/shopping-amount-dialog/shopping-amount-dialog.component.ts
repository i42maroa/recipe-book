import { DOCUMENT } from '@angular/common';
import { Component, DestroyRef, ElementRef, OnInit, afterNextRender, inject, input, output, signal, viewChild } from '@angular/core';
import { FormControl, ReactiveFormsModule } from '@angular/forms';
import { Ingredient, RecipeIngredientAmount } from '../../models/recipe.model';
import { ShoppingItem } from '../../models/shopping-list.model';
import { validIngredientAmount } from '../../utils/ingredient-measures.utils';
import { lockDialogScroll } from '../../utils/dialog-scroll.utils';
import { shoppingDefaultQuantity } from '../../utils/shopping-quantities.utils';
import { IngredientAmountComponent } from '../shared/ingredient-amount/ingredient-amount.component';
import { IconComponent } from '../shared/icon/icon.component';

@Component({
  selector: 'app-shopping-amount-dialog', standalone: true,
  imports: [ReactiveFormsModule, IngredientAmountComponent, IconComponent],
  templateUrl: './shopping-amount-dialog.component.html', styleUrl: './shopping-amount-dialog.component.css',
})
export class ShoppingAmountDialogComponent implements OnInit {
  readonly item = input.required<ShoppingItem>();
  readonly ingredient = input<Ingredient | undefined>();
  readonly busy = input(false);
  readonly confirmed = output<(RecipeIngredientAmount | null)[]>();
  readonly removed = output<void>();
  readonly closed = output<void>();
  readonly amounts = signal<FormControl<RecipeIngredientAmount | null>[]>([]);
  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');
  constructor() {
    const document = inject(DOCUMENT); const previousFocus = document.activeElement as HTMLElement | null;
    const unlock = lockDialogScroll(document);
    afterNextRender(() => this.dialog().nativeElement.showModal());
    inject(DestroyRef).onDestroy(() => { this.dialog().nativeElement.close(); unlock(); if (previousFocus?.isConnected) previousFocus.focus(); });
  }
  ngOnInit(): void { this.amounts.set(shoppingDefaultQuantity(this.item()).amounts!.map(amount => new FormControl<RecipeIngredientAmount | null>(structuredClone(amount)))); }
  valid(): boolean { return this.amounts().every(control => validIngredientAmount(control.value) && control.value?.kind !== 'glass'); }
  confirm(): void { if (!this.busy() && this.valid()) this.confirmed.emit(this.amounts().map(control => structuredClone(control.value))); }
}
