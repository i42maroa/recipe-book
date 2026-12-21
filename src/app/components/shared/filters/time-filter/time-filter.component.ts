import { Component, computed, input, output } from '@angular/core';
import { RecipeTimeFilter, RECIPE_TIME_FILTER_LABELS } from '../../../../utils/recipe-filters.utils';

@Component({
  selector: 'app-time-filter',
  standalone: true,
  templateUrl: './time-filter.component.html',
  styleUrl: './time-filter.component.css',
})
export class TimeFilterComponent {
  readonly value = input<RecipeTimeFilter>('');
  readonly valueChange = output<RecipeTimeFilter>();
  readonly noMaximumLabel = RECIPE_TIME_FILTER_LABELS[''];
  readonly options = [
    { value: 'under-15', marker: '15', label: RECIPE_TIME_FILTER_LABELS['under-15'], angle: 90 },
    { value: 'under-30', marker: '30', label: RECIPE_TIME_FILTER_LABELS['under-30'], angle: 180 },
    { value: 'under-45', marker: '45', label: RECIPE_TIME_FILTER_LABELS['under-45'], angle: 270 },
    { value: 'over-60', marker: '1 h', label: RECIPE_TIME_FILTER_LABELS['over-60'], angle: 360 },
  ] as const;
  readonly selected = computed(() => this.options.find(option => option.value === this.value()));

  select(value: RecipeTimeFilter): void {
    this.valueChange.emit(this.value() === value ? '' : value);
  }
}
