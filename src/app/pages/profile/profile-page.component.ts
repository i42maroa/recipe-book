import { Component, DestroyRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { FormsModule } from '@angular/forms';
import { map } from 'rxjs';
import { IconComponent } from '../../components/shared/icon/icon.component';
import { SelectFilterComponent } from '../../components/shared/filters/select-filter/select-filter.component';
import { AuthService } from '../../services/auth.service';
import { CommunityService, Contribution, ProfileIdentity, ProfileRating, ProfileRatingsSort } from '../../services/community.service';
import { isUuid } from '../../utils/uuid.utils';

type ProfileTab = 'profile' | 'annotations' | 'ratings';

@Component({ selector: 'app-profile-page', standalone: true, imports: [RouterLink, FormsModule, IconComponent, SelectFilterComponent],
  templateUrl: './profile-page.component.html', styleUrls: ['./profile-page.component.css', './profile-home.component.css'] })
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
  readonly isAdmin = computed(() => this.visiting() ? this.profile()?.role === 'admin' : !!this.auth.user() && this.auth.canEdit());
  readonly initials = computed(() => (this.profile()?.displayName.trim() || this.profile()?.username || '')
    .split(/\s+/).filter(Boolean).slice(0, 2).map(part => Array.from(part)[0]).join('').toLocaleUpperCase('es') || 'L');
  readonly profileLoading = signal(false);
  readonly notFound = signal(false);
  readonly tabs = computed(() => [
    { id: 'profile', label: 'Perfil' }, { id: 'annotations', label: 'Anotaciones' },
    ...(!this.visiting() ? [{ id: 'ratings', label: 'Valoraciones' } as const] : []),
  ] satisfies { id: ProfileTab; label: string }[]);
  readonly activeTab = signal<ProfileTab>('annotations');
  readonly error = signal('');
  readonly contributions = signal<Contribution[]>([]);
  readonly annotationsLoading = signal(false);
  readonly annotationsBusy = signal(false);
  readonly annotationsError = signal('');
  readonly moreAnnotations = signal(false);
  readonly ratings = signal<ProfileRating[]>([]);
  readonly ratingsLoading = signal(false);
  readonly ratingsError = signal('');
  readonly moreRatings = signal(false);
  readonly ratingsSort = signal<ProfileRatingsSort>('recent');
  readonly ratingsSortOptions = [
    { value: 'recent', label: 'Fecha: más recientes' },
    { value: 'rating', label: 'Nota: mayor a menor' },
  ];
  private ratingsLoaded = false;
  private ratingsRevision = 0;
  private readonly destroy = inject(DestroyRef);
  private revision = 0;
  private profileRevision = 0;
  private owner: string | null | undefined;
  private target: string | null = null;
  private scope = '';

  selectTab(tab: ProfileTab): void {
    if (!this.tabs().some(item => item.id === tab)) return;
    this.activeTab.set(tab);
    if (tab === 'ratings' && !this.ratingsLoaded) void this.loadRatings();
  }

  setRatingsSort(value: string): void {
    if ((value !== 'recent' && value !== 'rating') || value === this.ratingsSort()) return;
    this.ratingsSort.set(value);
    this.ratingsRevision++; this.ratingsLoaded = false;
    this.ratings.set([]); this.moreRatings.set(false); this.ratingsError.set(''); this.ratingsLoading.set(false);
    if (this.activeTab() === 'ratings') void this.loadRatings();
  }

  onTabKeydown(event: KeyboardEvent): void {
    const tabs = this.tabs();
    const index = tabs.findIndex(tab => tab.id === this.activeTab());
    let next: number;
    switch (event.key) {
      case 'ArrowRight': next = (index + 1) % tabs.length; break;
      case 'ArrowLeft': next = (index + tabs.length - 1) % tabs.length; break;
      case 'Home': next = 0; break;
      case 'End': next = tabs.length - 1; break;
      default: return;
    }
    event.preventDefault();
    const tab = tabs[next];
    this.selectTab(tab.id);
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
      this.ratingsRevision++; this.ratings.set([]); this.ratingsLoaded = false;
      this.ratingsSort.set('recent');
      this.ratingsLoading.set(false); this.ratingsError.set(''); this.moreRatings.set(false);
      if (this.visiting() && untracked(this.activeTab) === 'ratings') this.activeTab.set('annotations');
      this.viewedProfile.set(null); this.notFound.set(false); this.profileLoading.set(false);
      if (!allowed) { untracked(() => { void this.router.navigate(['/profile']); }); return; }
      if (this.requestedId() && !isUuid(this.requestedId())) { this.notFound.set(true); return; }
      if (owner) untracked(() => {
        void this.load(); void this.loadAnnotations();
        if (this.activeTab() === 'ratings') void this.loadRatings();
      });
    });
    this.destroy.onDestroy(() => { this.revision++; this.profileRevision++; this.ratingsRevision++; });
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

  async loadRatings(append = false): Promise<void> {
    const owner = this.auth.user()?.id, target = this.targetId(), scope = this.scope;
    if (!owner || !target || this.visiting() || !this.contextActive(owner, target, scope)
      || this.notFound() || this.ratingsLoading() || (append && !this.moreRatings())) return;
    const revision = ++this.ratingsRevision;
    const active = () => revision === this.ratingsRevision && this.contextActive(owner, target, scope);
    this.ratingsLoading.set(true); this.ratingsError.set('');
    try {
      const rows = await this.community.ratings(append ? this.ratings().length : 0, this.ratingsSort());
      if (!active()) return;
      this.ratings.update(current => append ? [...current, ...rows] : rows);
      this.moreRatings.set(rows.length === 50); this.ratingsLoaded = true;
    } catch { if (active()) this.ratingsError.set('No se pudieron cargar las valoraciones.'); }
    finally { if (active()) this.ratingsLoading.set(false); }
  }

  private active(owner: string, revision: number): boolean {
    return !!this.target && this.contextActive(owner, this.target, this.scope) && revision === this.revision;
  }

  private contextActive(owner: string, target: string, scope: string): boolean {
    return !this.destroy.destroyed && owner === this.auth.user()?.id && owner === this.owner && target === this.targetId() && target === this.target && scope === this.scope && (!this.visiting() || this.auth.canEdit());
  }
}
