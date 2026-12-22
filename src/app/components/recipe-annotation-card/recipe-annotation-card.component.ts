import { Component, input, output } from '@angular/core';
import type { Contribution } from '../../services/community.service';
import { IconComponent } from '../shared/icon/icon.component';

@Component({ selector: 'app-recipe-annotation-card', standalone: true, imports: [IconComponent],
  templateUrl: './recipe-annotation-card.component.html', styleUrl: './recipe-annotation-card.component.css' })
export class RecipeAnnotationCardComponent {
  readonly annotation = input.required<Contribution>();
  readonly showAuthor = input(true);
  readonly showAdviceLabel = input(false);
  readonly recipeName = input('');
  readonly editable = input(false);
  readonly editDisabled = input(false);
  readonly editRequested = output<void>();
}
