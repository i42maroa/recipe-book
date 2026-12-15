import { Component, DestroyRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { FormsModule } from '@angular/forms';
import { RecipeCardComponent } from '../../components/recipe-card/recipe-card.component';
import { IconComponent } from '../../components/shared/icon/icon.component';
import { SkeletonComponent } from '../../components/shared/skeleton/skeleton.component';
import { RecipeCard } from '../../models/recipe-card.model';
import { AuthService } from '../../services/auth.service';
import { CommunityService } from '../../services/community.service';
import { LoginDialogService } from '../../services/login-dialog.service';
import { RecipeService } from '../../services/recipe.service';
import { SelectFilterComponent } from '../../components/shared/filters/select-filter/select-filter.component';
import { RECIPE_SORT_OPTIONS } from '../../components/shared/filters/recipe-filter-options';

@Component({
  selector: 'app-collection-page', standalone: true,
  imports: [RouterLink, FormsModule, RecipeCardComponent, IconComponent, SkeletonComponent, SelectFilterComponent],
  templateUrl: './collection-page.component.html',
  styleUrl: './collection-page.component.css',
})
export class CollectionPageComponent {
  readonly community = inject(CommunityService);
  private readonly auth = inject(AuthService);
  private readonly recipes = inject(RecipeService);
  private readonly login = inject(LoginDialogService);
  private readonly router = inject(Router);
  private readonly destroy = inject(DestroyRef);
  private readonly route = inject(ActivatedRoute);
  readonly lists = [
    { id: 'favorites', label: 'Favoritos', icon: 'star', singular: 'receta guardada', plural: 'recetas guardadas',
      loading: 'Cargando tus favoritos…', emptyTitle: 'Tu lista de favoritos está vacía', emptyHint: 'Marca la estrella de una receta para guardarla aquí.' },
    { id: 'pending', label: 'Pendientes de hacer', icon: 'pending', singular: 'receta pendiente', plural: 'recetas pendientes',
      loading: 'Cargando tus pendientes…', emptyTitle: 'No tienes recetas pendientes de hacer', emptyHint: 'Marca una receta como pendiente de hacer para guardarla aquí.' },
  ] as const;
  readonly list = this.lists.find(list => list.id === this.route.snapshot.data['list']);
  private owner: string | null | undefined;
  private revision = 0;
  private request: AbortController | undefined;
  private waitingForWrite = false;
  private readonly cards = signal<Record<string, RecipeCard>>({});
  readonly loading = signal(false);
  readonly ready = signal(false);
  readonly busy = signal(false);
  readonly error = signal('');
  readonly sort = signal('recent');
  readonly sortOptions = RECIPE_SORT_OPTIONS;
  readonly favoriteIds = computed(() => this.auth.user()?.id === this.owner && this.owner
    ? this.community.preferences().filter(row => row.favorite).map(row => row.recipe_id) : []);
  readonly pendingIds = computed(() => this.auth.user()?.id === this.owner && this.owner
    ? this.community.preferences().filter(row => row.to_cook).map(row => row.recipe_id) : []);
  readonly selectedIds = computed(() => this.list?.id === 'pending' ? this.pendingIds() : this.favoriteIds());
  readonly entries = computed(() => this.selectedIds().flatMap(id => this.cards()[id] ? [this.cards()[id]] : [])
    .sort((left, right) => {
      let order: number;
      switch (this.sort()) {
        case 'name': order = left.name.localeCompare(right.name, 'es'); break;
        case 'rating': order = (right.rating ?? -1) - (left.rating ?? -1); break;
        case 'time': order = (left.minutes ?? Number.MAX_VALUE) - (right.minutes ?? Number.MAX_VALUE); break;
        default: order = (Date.parse(right.createdAt ?? '') || 0) - (Date.parse(left.createdAt ?? '') || 0);
      }
      return order || left.id.localeCompare(right.id);
    }));

  constructor() {
    effect(() => {
      const owner = this.auth.user()?.id ?? null;
      if (owner === this.owner) return;
      this.owner = owner; this.revision++; this.request?.abort(); this.waitingForWrite = false;
      this.cards.set({}); this.ready.set(false); this.loading.set(false); this.busy.set(false); this.error.set('');
      if (owner) untracked(() => { void this.load(); });
      else untracked(() => {
        this.login.open({ returnUrl: this.list ? '/collection/' + this.list.id : '/collection' });
        void this.router.navigate(['/recipes']);
      });
    });
    effect(() => {
      if (!this.community.busy() && this.waitingForWrite) {
        this.waitingForWrite = false;
        untracked(() => { void this.load(); });
      }
    });
    this.destroy.onDestroy(() => { this.revision++; this.waitingForWrite = false; this.request?.abort(); });
  }

  async load(): Promise<void> {
    const owner = this.auth.user()?.id;
    if (!owner || this.busy()) return;
    if (this.community.busy()) {
      this.waitingForWrite = true; this.loading.set(true); this.ready.set(false); this.error.set('');
      return;
    }
    const revision = ++this.revision;
    this.request?.abort();
    const request = this.request = new AbortController();
    this.loading.set(true); this.ready.set(false); this.error.set('');
    try {
      await this.community.load(true);
      if (!this.active(owner, revision)) return;
      if (this.list) {
        const cards = await this.recipes.getCardsByIds(this.selectedIds(), request.signal);
        if (!this.active(owner, revision)) return;
        this.cards.set(Object.fromEntries(cards.map(card => [card.id, card])));
      }
      this.ready.set(true);
    } catch (error) {
      if (this.active(owner, revision)) this.error.set((error as { message?: string })?.message || 'No se pudo cargar tu colección. Inténtalo de nuevo.');
    } finally { if (this.active(owner, revision)) this.loading.set(false); }
  }

  async removeFavorite(id: string): Promise<void> {
    await this.removePreference(id, 'favorite');
  }

  async removePending(id: string): Promise<void> {
    await this.removePreference(id, 'to_cook');
  }

  private async removePreference(id: string, field: 'favorite' | 'to_cook'): Promise<void> {
    const owner = this.auth.user()?.id, revision = this.revision;
    const ids = field === 'favorite' ? this.favoriteIds() : this.pendingIds();
    if (!owner || this.loading() || !this.ready() || this.busy() || this.community.busy() || !ids.includes(id)) return;
    this.busy.set(true); this.error.set('');
    try { await this.community.setPreference(id, { [field]: false }, this.cards()[id]?.name); }
    catch (error) { if (this.active(owner, revision)) this.error.set((error as { message?: string })?.message || 'No se pudo quitar la receta de la lista.'); }
    finally { if (this.active(owner, revision)) this.busy.set(false); }
  }

  show(recipe: RecipeCard): void { void this.router.navigate(['/recipes', recipe.id]); }

  private active(owner: string, revision: number): boolean {
    return !this.destroy.destroyed && owner === this.auth.user()?.id && owner === this.owner && revision === this.revision;
  }
}
