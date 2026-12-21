import { DOCUMENT } from '@angular/common';
import { Component, DestroyRef, ElementRef, afterNextRender, computed, inject, input, output, viewChild } from '@angular/core';
import { lockDialogScroll } from '../../utils/dialog-scroll.utils';
import { IconComponent } from '../shared/icon/icon.component';

@Component({
  selector: 'app-recipe-rating-dialog', standalone: true, imports: [IconComponent],
  templateUrl: './recipe-rating-dialog.component.html', styleUrl: './recipe-rating-dialog.component.css',
})
export class RecipeRatingDialogComponent {
  readonly recipeName = input.required<string>();
  readonly value = input(0);
  readonly busy = input(false);
  readonly error = input('');
  readonly valueChanged = output<number>();
  readonly confirmed = output<void>();
  readonly closed = output<void>();
  readonly options = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
  readonly valid = computed(() => Number.isInteger(this.value()) && this.value() >= 1 && this.value() <= 10);
  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');

  constructor() {
    const document = inject(DOCUMENT), previousFocus = document.activeElement as HTMLElement | null;
    let unlock: (() => void) | undefined;
    afterNextRender(() => {
      unlock = lockDialogScroll(document);
      const dialog = this.dialog().nativeElement;
      dialog.showModal();
      dialog.querySelector<HTMLButtonElement>(`[data-score="${this.valid() ? this.value() : 1}"]`)?.focus();
    });
    inject(DestroyRef).onDestroy(() => {
      this.dialog().nativeElement.close(); unlock?.();
      if (previousFocus?.isConnected) previousFocus.focus({ preventScroll: true });
    });
  }

  select(value: number): void { if (!this.busy() && this.options.includes(value)) this.valueChanged.emit(value); }
  confirm(): void { if (!this.busy() && this.valid()) this.confirmed.emit(); }
  close(): void { if (!this.busy()) this.closed.emit(); }
}
