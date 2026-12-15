import { Component, computed, input, output } from '@angular/core';
import { RecipeDifficulty } from '../../../../models/recipe.model';

@Component({
  selector: 'app-difficulty-slider',
  standalone: true,
  templateUrl: './difficulty-slider.component.html',
  styleUrl: './difficulty-slider.component.css',
})
export class DifficultySliderComponent {
  readonly value = input<RecipeDifficulty | ''>('');
  readonly valueChange = output<RecipeDifficulty | ''>();
  readonly levels = [
    { value: '', label: 'Cualquier dificultad' },
    { value: 'Fácil', label: 'Fácil' },
    { value: 'Media', label: 'Medio' },
    { value: 'Difícil', label: 'Difícil' },
  ] as const;
  readonly level = computed(() => Math.max(0, this.levels.findIndex(level => level.value === this.value())));
  readonly label = computed(() => this.levels[this.level()].label);

  select(index: number): void {
    const level = this.levels[index];
    if (level) this.valueChange.emit(level.value);
  }
}
