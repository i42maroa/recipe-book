import { Component, DestroyRef, effect, inject, signal, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';
import { RecipeAnnotationCardComponent } from '../../components/recipe-annotation-card/recipe-annotation-card.component';
import { AuthService } from '../../services/auth.service';
import { CommunityService, Contribution } from '../../services/community.service';

@Component({ selector: 'app-profile-page', standalone: true, imports: [RouterLink, RecipeAnnotationCardComponent],
  templateUrl: './profile-page.component.html', styleUrl: './profile-page.component.css' })
export class ProfilePageComponent {
  readonly auth = inject(AuthService);
  readonly community = inject(CommunityService);
  readonly error = signal('');
  readonly contributions = signal<Contribution[]>([]);
  readonly annotationsLoading = signal(false);
  readonly annotationsBusy = signal(false);
  readonly annotationsError = signal('');
  readonly moreAnnotations = signal(false);
  private readonly destroy = inject(DestroyRef);
  private revision = 0;
  private owner: string | null | undefined;

  constructor() {
    effect(() => {
      const owner = this.auth.user()?.id ?? null;
      if (owner === this.owner) return;
      this.owner = owner;
      this.revision++; this.error.set(''); this.contributions.set([]); this.moreAnnotations.set(false);
      this.annotationsError.set(''); this.annotationsLoading.set(false); this.annotationsBusy.set(false);
      if (owner) untracked(() => { void this.load(); void this.loadAnnotations(); });
    });
    this.destroy.onDestroy(() => { this.revision++; });
  }

  async load(): Promise<void> {
    const owner = this.auth.user()?.id;
    try { await this.community.loadProfile(); }
    catch { if (owner === this.auth.user()?.id) this.error.set('No se pudo cargar tu perfil.'); }
  }

  async loadAnnotations(): Promise<void> {
    const owner = this.auth.user()?.id;
    if (!owner || this.annotationsLoading() || this.annotationsBusy()) return;
    const revision = ++this.revision;
    this.annotationsLoading.set(true); this.annotationsError.set('');
    try {
      const rows = await this.community.comments(undefined, true);
      if (!this.active(owner, revision)) return;
      this.contributions.set(rows); this.moreAnnotations.set(rows.length === 50);
    } catch { if (this.active(owner, revision)) this.annotationsError.set('No se pudieron cargar tus anotaciones.'); }
    finally { if (this.active(owner, revision)) this.annotationsLoading.set(false); }
  }

  async loadMoreAnnotations(): Promise<void> {
    const owner = this.auth.user()?.id, revision = this.revision;
    if (!owner || this.annotationsLoading() || this.annotationsBusy() || !this.moreAnnotations()) return;
    this.annotationsBusy.set(true); this.annotationsError.set('');
    try {
      const rows = await this.community.comments(undefined, true, this.contributions().length);
      if (!this.active(owner, revision)) return;
      this.contributions.update(current => [...current, ...rows]); this.moreAnnotations.set(rows.length === 50);
    } catch { if (this.active(owner, revision)) this.annotationsError.set('No se pudieron cargar más anotaciones.'); }
    finally { if (this.active(owner, revision)) this.annotationsBusy.set(false); }
  }

  private active(owner: string, revision: number): boolean {
    return !this.destroy.destroyed && owner === this.auth.user()?.id && owner === this.owner && revision === this.revision;
  }
}
