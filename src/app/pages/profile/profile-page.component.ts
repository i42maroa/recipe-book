import { Component, DestroyRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { map } from 'rxjs';
import { RecipeAnnotationCardComponent } from '../../components/recipe-annotation-card/recipe-annotation-card.component';
import { AuthService } from '../../services/auth.service';
import { CommunityService, Contribution, ProfileIdentity } from '../../services/community.service';
import { isUuid } from '../../utils/uuid.utils';

@Component({ selector: 'app-profile-page', standalone: true, imports: [RouterLink, RecipeAnnotationCardComponent],
  templateUrl: './profile-page.component.html', styleUrl: './profile-page.component.css' })
export class ProfilePageComponent {
  readonly auth = inject(AuthService);
  readonly community = inject(CommunityService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly requestedId = toSignal(this.route.paramMap.pipe(map(params => params.get('id'))), { initialValue: null });
  readonly visiting = computed(() => !!this.requestedId() && this.requestedId() !== this.auth.user()?.id);
  private readonly targetId = computed(() => this.requestedId() ?? this.auth.user()?.id ?? null);
  private readonly viewedProfile = signal<ProfileIdentity | null>(null);
  readonly profile = computed(() => this.visiting() ? this.viewedProfile() : this.community.profile());
  readonly profileLoading = signal(false);
  readonly notFound = signal(false);
  readonly tabs = [{ id: 'profile', label: 'Perfil' }, { id: 'annotations', label: 'Anotaciones' }] as const;
  readonly activeTab = signal<'profile' | 'annotations'>('annotations');
  readonly error = signal('');
  readonly contributions = signal<Contribution[]>([]);
  readonly annotationsLoading = signal(false);
  readonly annotationsBusy = signal(false);
  readonly annotationsError = signal('');
  readonly moreAnnotations = signal(false);
  private readonly destroy = inject(DestroyRef);
  private revision = 0;
  private profileRevision = 0;
  private owner: string | null | undefined;
  private target: string | null = null;
  private scope = '';

  onTabKeydown(event: KeyboardEvent): void {
    const index = this.tabs.findIndex(tab => tab.id === this.activeTab());
    let next: number;
    switch (event.key) {
      case 'ArrowRight': next = (index + 1) % this.tabs.length; break;
      case 'ArrowLeft': next = (index + this.tabs.length - 1) % this.tabs.length; break;
      case 'Home': next = 0; break;
      case 'End': next = this.tabs.length - 1; break;
      default: return;
    }
    event.preventDefault();
    const tab = this.tabs[next];
    this.activeTab.set(tab.id);
    (event.currentTarget as HTMLElement).parentElement?.querySelector<HTMLElement>('#profile-tab-' + tab.id)?.focus();
  }

  constructor() {
    effect(() => {
      const owner = this.auth.user()?.id ?? null;
      const target = this.targetId();
      const allowed = !this.visiting() || this.auth.canEdit();
      const scope = JSON.stringify([owner, target, allowed]);
      if (scope === this.scope) return;
      this.scope = scope; this.owner = owner; this.target = target;
      this.revision++; this.profileRevision++; this.error.set(''); this.contributions.set([]); this.moreAnnotations.set(false);
      this.annotationsError.set(''); this.annotationsLoading.set(false); this.annotationsBusy.set(false);
      this.viewedProfile.set(null); this.notFound.set(false); this.profileLoading.set(false);
      if (!allowed) { untracked(() => { void this.router.navigate(['/profile']); }); return; }
      if (this.requestedId() && !isUuid(this.requestedId())) { this.notFound.set(true); return; }
      if (owner) untracked(() => { void this.load(); void this.loadAnnotations(); });
    });
    this.destroy.onDestroy(() => { this.revision++; this.profileRevision++; });
  }

  async load(): Promise<void> {
    const owner = this.auth.user()?.id, target = this.targetId(), scope = this.scope;
    if (!owner || !target || !this.contextActive(owner, target, scope)) return;
    const revision = ++this.profileRevision;
    const active = () => revision === this.profileRevision && this.contextActive(owner, target, scope);
    this.error.set(''); this.profileLoading.set(true);
    try {
      if (this.visiting()) {
        const profile = await this.community.adminProfile(target);
        if (active()) { this.viewedProfile.set(profile); this.notFound.set(!profile); }
      } else await this.community.loadProfile();
    } catch { if (active()) this.error.set('No se pudo cargar el perfil.'); }
    finally { if (active()) this.profileLoading.set(false); }
  }

  async loadAnnotations(): Promise<void> {
    const owner = this.auth.user()?.id;
    const target = this.targetId();
    if (!owner || !target || !this.contextActive(owner, target, this.scope) || this.notFound() || this.annotationsLoading() || this.annotationsBusy()) return;
    const revision = ++this.revision;
    this.annotationsLoading.set(true); this.annotationsError.set('');
    try {
      const rows = this.visiting() ? await this.community.adminComments(target) : await this.community.comments(undefined, true);
      if (!this.active(owner, revision)) return;
      this.contributions.set(rows); this.moreAnnotations.set(rows.length === 50);
    } catch { if (this.active(owner, revision)) this.annotationsError.set('No se pudieron cargar las anotaciones.'); }
    finally { if (this.active(owner, revision)) this.annotationsLoading.set(false); }
  }

  async loadMoreAnnotations(): Promise<void> {
    const owner = this.auth.user()?.id, revision = this.revision;
    const target = this.targetId();
    if (!owner || !target || !this.contextActive(owner, target, this.scope) || this.annotationsLoading() || this.annotationsBusy() || !this.moreAnnotations()) return;
    this.annotationsBusy.set(true); this.annotationsError.set('');
    try {
      const rows = this.visiting() ? await this.community.adminComments(target, this.contributions().length) : await this.community.comments(undefined, true, this.contributions().length);
      if (!this.active(owner, revision)) return;
      this.contributions.update(current => [...current, ...rows]); this.moreAnnotations.set(rows.length === 50);
    } catch { if (this.active(owner, revision)) this.annotationsError.set('No se pudieron cargar más anotaciones.'); }
    finally { if (this.active(owner, revision)) this.annotationsBusy.set(false); }
  }

  private active(owner: string, revision: number): boolean {
    return !!this.target && this.contextActive(owner, this.target, this.scope) && revision === this.revision;
  }

  private contextActive(owner: string, target: string, scope: string): boolean {
    return !this.destroy.destroyed && owner === this.auth.user()?.id && owner === this.owner && target === this.targetId() && target === this.target && scope === this.scope && (!this.visiting() || this.auth.canEdit());
  }
}
