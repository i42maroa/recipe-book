import { Injectable, signal } from '@angular/core';
import { Subject } from 'rxjs';

/** Only the mounted, loaded recipe detail can receive contextual navbar actions. */
@Injectable({ providedIn: 'root' })
export class RecipeDetailActionsService {
  readonly recipeId = signal<string | null>(null);
  readonly busy = signal(false);
  readonly preferencesReady = signal(false);
  readonly annotationReady = signal(false);
  readonly hasAnnotation = signal(false);
  private readonly rating = new Subject<string>();
  readonly rating$ = this.rating.asObservable();
  private readonly annotation = new Subject<string>();
  readonly annotation$ = this.annotation.asObservable();
  private readonly pending = new Subject<string>();
  readonly pending$ = this.pending.asObservable();
  private readonly planning = new Subject<string>();
  readonly planning$ = this.planning.asObservable();

  requestPlanning(id: string): void {
    if (this.recipeId() === id && !this.busy()) this.planning.next(id);
  }
  requestRating(id: string): void {
    if (this.recipeId() === id && !this.busy() && this.preferencesReady()) this.rating.next(id);
  }
  requestAnnotation(id: string): void {
    if (this.recipeId() === id && !this.busy() && this.annotationReady()) this.annotation.next(id);
  }
  requestPending(id: string): void {
    if (this.recipeId() === id && !this.busy() && this.preferencesReady()) this.pending.next(id);
  }
}
