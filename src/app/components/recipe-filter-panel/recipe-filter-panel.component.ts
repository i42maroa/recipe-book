import { DOCUMENT } from '@angular/common';
import { Component, DestroyRef, ElementRef, HostListener, computed, inject, input, output, signal, viewChild } from '@angular/core';
import { RecipeDifficulty } from '../../models/recipe.model';
import { RECIPE_DIFFICULTIES } from '../shared/filters/recipe-filter-options';
import { RECIPE_BROWSE_TIME_OPTIONS, RecipeTimeFilter } from '../../utils/recipe-filters.utils';
import { IconComponent } from '../shared/icon/icon.component';
import { lockDialogScroll } from '../../utils/dialog-scroll.utils';

@Component({
  selector: 'app-recipe-filter-panel', standalone: true, imports: [IconComponent],
  templateUrl: './recipe-filter-panel.component.html', styleUrl: './recipe-filter-panel.component.css',
})
export class RecipeFilterPanelComponent {
  readonly time = input<RecipeTimeFilter>('');
  readonly difficulty = input<RecipeDifficulty | ''>('');
  readonly applied = output<{ time: RecipeTimeFilter; difficulty: RecipeDifficulty | '' }>();
  readonly draftTime = signal<RecipeTimeFilter>('');
  readonly draftDifficulty = signal<RecipeDifficulty | ''>('');
  readonly open = signal(false);
  readonly count = computed(() => Number(!!this.time()) + Number(!!this.difficulty()));
  readonly draftCount = computed(() => Number(!!this.draftTime()) + Number(!!this.draftDifficulty()));
  readonly timeOptions = RECIPE_BROWSE_TIME_OPTIONS;
  readonly difficulties = RECIPE_DIFFICULTIES;
  private readonly trigger = viewChild<ElementRef<HTMLButtonElement>>('trigger');
  private readonly panel = viewChild<ElementRef<HTMLDialogElement>>('panel');
  private readonly document = inject(DOCUMENT);

  private unlockScroll: (() => void) | undefined;

  constructor() {
    inject(DestroyRef).onDestroy(() => {
      this.panel()?.nativeElement.close(); this.unlockScroll?.();
    });
  }
  show(): void {
    const dialog = this.panel()?.nativeElement;
    if (!dialog || dialog.open) return;
    this.draftTime.set(this.time()); this.draftDifficulty.set(this.difficulty());
    dialog.showModal();
    this.unlockScroll = lockDialogScroll(this.document);
    this.open.set(true);
    dialog.querySelector<HTMLElement>('.close-filters')?.focus({ preventScroll: true });
  }
  clear(): void { this.draftTime.set(''); this.draftDifficulty.set(''); }
  close(): void {
    this.panel()?.nativeElement.close(); this.onClosed();
  }
  onClosed(): void {
    if (this.panel()?.nativeElement.open) return;
    this.unlockScroll?.(); this.unlockScroll = undefined;
    this.open.set(false);
    if (this.trigger()?.nativeElement.isConnected) this.trigger()?.nativeElement.focus({ preventScroll: true });
  }
  onDialogClick(event: MouseEvent): void {
    const dialog = this.panel()?.nativeElement;
    if (!dialog || event.target !== dialog) return;
    const bounds = dialog.getBoundingClientRect();
    if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) this.close();
  }
  apply(): void {
    const filters = { time: this.draftTime(), difficulty: this.draftDifficulty() };
    this.close(); this.applied.emit(filters);
  }
  @HostListener('window:resize')
  onResize(): void {
    if (this.document.defaultView && this.document.defaultView.innerWidth > 760 && this.open()) this.close();
  }
}
