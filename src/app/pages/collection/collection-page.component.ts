import { Component, DestroyRef, effect, inject, signal, untracked } from '@angular/core';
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
  templateUrl: './collection-page.component.html', styleUrl: './collection-page.component.css',
})
export class CollectionPageComponent {
  readonly community = inject(CommunityService);
  readonly auth = inject(AuthService);
  private readonly recipes = inject(RecipeService);
  private readonly login = inject(LoginDialogService);
  private readonly router = inject(Router);
  private readonly destroy = inject(DestroyRef);
  private readonly route = inject(ActivatedRoute);
  readonly lists = [
    { id: 'favorites', label: 'Favoritos', icon: 'star', singular: 'receta guardada', plural: 'recetas guardadas',
      loading: 'Cargando tus favoritos…', emptyTitle: 'Tu lista de favoritos está vacía', emptyHint: 'Usa el botón de colecciones de una receta para guardarla aquí.' },
    { id: 'pending', label: 'Pendientes de hacer', icon: 'pending', singular: 'receta pendiente', plural: 'recetas pendientes',
      loading: 'Cargando tus pendientes…', emptyTitle: 'No tienes recetas pendientes de hacer', emptyHint: 'Marca una receta como pendiente de hacer para guardarla aquí.' },
  ] as const;
  readonly list = this.lists.find(list => list.id === this.route.snapshot.data['list']);
  private owner: string | null | undefined;
  private revision = 0;
  private request: AbortController | undefined;
  private nextOffset = 0;
  private waitingForWrite = false;
  readonly counts = signal({ favorites: 0, pending: 0 });
  readonly entries = signal<RecipeCard[]>([]);
  readonly total = signal(0);
  readonly loading = signal(false);
  readonly ready = signal(false);
  readonly busy = signal(false);
  readonly error = signal('');
  readonly sort = signal('recent');
  readonly sortOptions = RECIPE_SORT_OPTIONS;

  constructor() {
    effect(() => {
      const owner = this.auth.user()?.id ?? null;
      if (owner === this.owner) return;
      this.owner = owner; this.revision++; this.request?.abort();
      this.waitingForWrite = false;
      this.entries.set([]); this.counts.set({ favorites: 0, pending: 0 }); this.total.set(0);
      this.ready.set(false); this.loading.set(false); this.busy.set(false); this.error.set('');
      if (owner) untracked(() => { void this.load(); });
      else untracked(() => {
        this.login.open({ returnUrl: this.list ? '/collection/' + this.list.id : '/collection' });
        void this.router.navigate(['/recipes']);
      });
    });
    effect(() => {
      if (!this.community.busy() && this.waitingForWrite) {
        this.waitingForWrite = false; untracked(() => { void this.load(); });
      }
    });
    this.destroy.onDestroy(() => { this.revision++; this.request?.abort(); });
  }

  setSort(sort: string): void {
    if (this.sort() === sort || this.busy()) return;
    this.sort.set(sort); void this.load();
  }

  async load(append = false): Promise<void> {
    const owner = this.auth.user()?.id;
    if (!owner || this.busy() || (append && this.loading())) return;
    if (this.community.busy()) { this.waitingForWrite = true; this.loading.set(true); return; }
    const revision = ++this.revision;
    this.request?.abort();
    const request = this.request = new AbortController();
    this.loading.set(true); this.error.set('');
    if (!append) this.ready.set(false);
    try {
      if (this.list) {
        const batch = await this.recipes.getCollectionBatch(this.list.id, this.sort(), append ? this.nextOffset : 0,
          request.signal, append ? this.total() : undefined);
        if (!this.active(owner, revision)) return;
        await this.community.loadPreferences(batch.items.map(card => card.id), true);
        if (!this.active(owner, revision)) return;
        const cards = new Map((append ? this.entries() : []).map(card => [card.id, card]));
        batch.items.forEach(card => cards.set(card.id, card));
        this.entries.set([...cards.values()]); this.total.set(batch.total);
        this.nextOffset = batch.offset + batch.items.length;
        if (!batch.items.length) this.total.set(Math.min(batch.total, this.nextOffset));
      } else {
        const counts = await this.community.collectionCounts(request.signal);
        if (!this.active(owner, revision)) return;
        this.counts.set(counts);
      }
      this.ready.set(true);
    } catch (error) {
      if (this.active(owner, revision)) this.error.set((error as { message?: string })?.message || 'No se pudo cargar tu colección. Inténtalo de nuevo.');
    } finally { if (this.active(owner, revision)) this.loading.set(false); }
  }

  hasMore(): boolean { return this.nextOffset < this.total(); }
  loadMore(): void { if (this.hasMore()) void this.load(true); }
  async removeFavorite(id: string): Promise<void> { await this.savePreference(id, 'favorite'); }
  async removePending(id: string): Promise<void> { await this.savePreference(id, 'to_cook'); }

  async togglePreference(id: string, field: 'favorite' | 'to_cook'): Promise<void> {
    await this.savePreference(id, field, !this.community.preference(id)[field]);
  }

  private async savePreference(id: string, field: 'favorite' | 'to_cook', value = false): Promise<void> {
    const owner = this.auth.user()?.id, revision = this.revision;
    const card = this.entries().find(card => card.id === id);
    if (!owner || !card || this.loading() || !this.ready() || this.busy() || this.community.busy()) return;
    this.busy.set(true); this.error.set('');
    try {
      await this.community.setPreference(id, { [field]: value }, card.name);
      if (!this.active(owner, revision)) return;
      if (!value && field === (this.list?.id === 'favorites' ? 'favorite' : 'to_cook')) {
        this.entries.update(cards => cards.filter(card => card.id !== id));
        this.nextOffset = Math.max(0, this.nextOffset - 1); this.total.update(total => Math.max(0, total - 1));
      }
    } catch (error) {
      if (this.active(owner, revision)) this.error.set((error as { message?: string })?.message || 'No se pudo quitar la receta de la lista.');
    } finally { if (this.active(owner, revision)) this.busy.set(false); }
  }

  show(recipe: RecipeCard): void { void this.router.navigate(['/recipes', recipe.id]); }
  private active(owner: string, revision: number): boolean {
    return !this.destroy.destroyed && owner === this.auth.user()?.id && owner === this.owner && revision === this.revision;
  }
}
