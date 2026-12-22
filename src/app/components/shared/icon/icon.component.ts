import { Component, input } from '@angular/core';

export type IconName = 'filters' | 'recipes' | 'collection' | 'ingredients' | 'shopping' | 'search' | 'chevron-down' | 'clock' | 'person' | 'star' | 'check' | 'warning' | 'close' | 'pending' | 'arrow-right' | 'arrow-up-right' | 'command' | 'sparkle' | 'plus' | 'share' | 'share-up' | 'bookmark' | 'bookmark-filled' | 'folder' | 'logout' | 'edit' | 'trash' | 'swap' | 'oven' | 'blender' | 'pan' | 'pot';

@Component({
  selector: 'app-icon',
  standalone: true,
  templateUrl: './icon.component.html',
  styleUrl: './icon.component.css',
})
export class IconComponent {
  readonly name = input.required<IconName>();
  iconUrl(): string { return `/assets/icons/ui/${this.name()}.svg`; }
}
