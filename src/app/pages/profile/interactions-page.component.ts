import { Component, DestroyRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { RecipeCardComponent } from '../../components/recipe-card/recipe-card.component';
import { RecipeAnnotationCardComponent } from '../../components/recipe-annotation-card/recipe-annotation-card.component';
import { RecipeCard } from '../../models/recipe-card.model';
import { AuthService } from '../../services/auth.service';
import { CommunityService, Contribution } from '../../services/community.service';
import { RecipeService } from '../../services/recipe.service';

type InteractionTab = 'favorite' | 'to_cook' | 'comments';

@Component({ selector: 'app-interactions-page', standalone: true, imports: [RouterLink, RecipeCardComponent, RecipeAnnotationCardComponent],
  templateUrl: './interactions-page.component.html', styleUrl: './profile-page.component.css' })
export class InteractionsPageComponent {
  readonly community = inject(CommunityService);
  private readonly auth = inject(AuthService);
  private readonly recipes = inject(RecipeService);
  private readonly router = inject(Router);
  private readonly destroy = inject(DestroyRef);
  private revision = 0;
  private owner: string | null | undefined;
  readonly tabs = [{ value: 'favorite', label: 'Favoritas' }, { value: 'to_cook', label: 'Pendientes' }, { value: 'comments', label: 'Anotaciones' }] as const;
  readonly tab = signal<InteractionTab>('favorite');
  readonly cards = signal<Record<string, RecipeCard>>({});
  readonly contributions = signal<Contribution[]>([]);
  readonly moreComments = signal(false);
  readonly loading = signal(false);
  readonly busy = signal(false);
  readonly error = signal('');
  readonly selected = computed(() => this.community.preferences()
    .filter(row => this.tab() === 'favorite' ? row.favorite : this.tab() === 'to_cook' && row.to_cook)
    .flatMap(preference => this.cards()[preference.recipe_id] ? [{ preference, card: this.cards()[preference.recipe_id] }] : []));

  constructor() {
    effect(() => {
      const owner = this.auth.user()?.id ?? null;
      if (owner === this.owner) return;
      this.owner = owner;
      this.revision++; this.busy.set(false); this.loading.set(false); this.error.set(''); this.cards.set({}); this.contributions.set([]); this.moreComments.set(false);
      if (owner) untracked(() => { void this.load(); });
    });
  }

  async load(): Promise<void> {
    const revision = ++this.revision, owner = this.auth.user()?.id;
    this.loading.set(true); this.error.set('');
    try {
      await this.community.load(true);
      if (!this.active(owner, revision)) return;
      const ids = this.community.preferences().filter(row => row.favorite || row.to_cook).map(row => row.recipe_id);
      const [cards, comments] = await Promise.all([this.recipes.getCardsByIds(ids), this.community.comments(undefined, true)]);
      if (!this.active(owner, revision)) return;
      this.cards.set(Object.fromEntries(cards.map(card => [card.id, card]))); this.contributions.set(comments); this.moreComments.set(comments.length === 50);
    } catch (error) { if (this.active(owner, revision)) this.error.set((error as { message?: string })?.message || 'No se pudieron cargar tus interacciones.'); }
    finally { if (this.active(owner, revision)) this.loading.set(false); }
  }

  async togglePreference(id: string, field: 'favorite' | 'to_cook'): Promise<void> {
    const value = !this.community.preference(id)[field];
    await this.run(() => this.community.setPreference(id, { [field]: value }, this.cards()[id]?.name));
  }
  show(card: RecipeCard): void { void this.router.navigate(['/recipes', card.id]); }
  async loadMoreComments(): Promise<void> {
    await this.run(async active => { const rows = await this.community.comments(undefined, true, this.contributions().length);
      if (active()) { this.contributions.update(current => [...current, ...rows]); this.moreComments.set(rows.length === 50); } });
  }
  tabKeydown(event: KeyboardEvent): void {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const index = this.tabs.findIndex(tab => tab.value === this.tab());
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? 2 : (index + (event.key === 'ArrowRight' ? 1 : -1) + 3) % 3;
    this.tab.set(this.tabs[next].value);
    (event.currentTarget as HTMLElement).parentElement?.querySelector<HTMLButtonElement>('#interactions-tab-' + this.tab())?.focus();
  }
  private active(owner: string | undefined, revision: number): boolean {
    return !this.destroy.destroyed && !!owner && owner === this.auth.user()?.id && revision === this.revision;
  }
  private async run(operation: (active: () => boolean) => Promise<void>): Promise<void> {
    if (this.busy() || this.community.busy()) return;
    const owner = this.auth.user()?.id, revision = this.revision;
    this.busy.set(true); this.error.set('');
    const active = (): boolean => this.active(owner, revision);
    try { await operation(active); } catch (error) { if (active()) this.error.set((error as { message?: string })?.message || 'No se pudo guardar el cambio.'); }
    finally { if (active()) this.busy.set(false); }
  }
}
