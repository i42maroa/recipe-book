import { DOCUMENT } from '@angular/common';
import { Component, ElementRef, HostListener, effect, inject, input, output, signal, viewChild } from '@angular/core';
import { IconComponent } from '../shared/icon/icon.component';

type CollectionField = 'favorite' | 'to_cook';

@Component({
  selector: 'app-recipe-photo-actions',
  standalone: true,
  imports: [IconComponent],
  templateUrl: './recipe-photo-actions.component.html',
  styleUrl: './recipe-photo-actions.component.css',
})
export class RecipePhotoActionsComponent {
  readonly identity = input.required<string>();
  readonly menuId = input('recipe-collections');
  readonly showShare = input(true);
  readonly allowCollections = input(false);
  readonly signedIn = input(false);
  readonly favorite = input(false);
  readonly pending = input(false);
  readonly busy = input(false);
  readonly loading = input(false);
  readonly unavailable = input(false);
  readonly sharing = input(false);
  readonly error = input('');
  readonly collectionSelected = output<CollectionField>();
  readonly shareRequested = output<void>();
  readonly retryRequested = output<void>();
  readonly menuOpen = signal(false);
  private readonly menu = viewChild<ElementRef<HTMLElement>>('menu');
  private readonly trigger = viewChild<ElementRef<HTMLButtonElement>>('trigger');
  private readonly document = inject(DOCUMENT);

  constructor() {
    effect(() => {
      this.identity();
      this.menu()?.nativeElement.hidePopover();
    });
  }

  beforeToggle(event: Event): void {
    if ((event as ToggleEvent).newState === 'open') this.positionMenu();
  }

  onToggle(event: Event): void {
    const open = (event as ToggleEvent).newState === 'open';
    this.menuOpen.set(open);
    if (open) {
      this.positionMenu();
      this.menu()?.nativeElement.querySelector<HTMLElement>('[role="menuitemcheckbox"]')?.focus({ preventScroll: true });
    }
  }

  select(field: CollectionField): void {
    if (this.busy() || this.loading() || this.unavailable()) return;
    if (!this.signedIn()) this.menu()?.nativeElement.hidePopover();
    this.collectionSelected.emit(field);
  }

  onKeydown(event: KeyboardEvent): void {
    const items = [...(this.menu()?.nativeElement.querySelectorAll<HTMLElement>('[role="menuitemcheckbox"]') ?? [])];
    const index = items.indexOf(this.document.activeElement as HTMLElement);
    let target: number;
    switch (event.key) {
      case 'ArrowDown': target = (index + 1) % items.length; break;
      case 'ArrowUp': target = (index + items.length - 1) % items.length; break;
      case 'Home': target = 0; break;
      case 'End': target = items.length - 1; break;
      default: return;
    }
    event.preventDefault();
    items[target]?.focus();
  }

  @HostListener('window:resize')
  @HostListener('window:scroll')
  reposition(): void {
    if (this.menuOpen()) this.positionMenu();
  }

  private positionMenu(): void {
    const menu = this.menu()?.nativeElement, trigger = this.trigger()?.nativeElement;
    const viewport = this.document.defaultView;
    if (!menu || !trigger || !viewport) return;
    const bounds = trigger.getBoundingClientRect();
    const width = Math.min(256, viewport.innerWidth - 24);
    menu.style.width = `${width}px`;
    menu.style.left = `${Math.max(12, Math.min(bounds.right - width, viewport.innerWidth - width - 12))}px`;
    menu.style.top = `${Math.max(12, Math.min(bounds.bottom + 8, viewport.innerHeight - (menu.offsetHeight || 180) - 12))}px`;
  }
}
