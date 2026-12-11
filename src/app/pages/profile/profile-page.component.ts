import { Component, effect, inject, signal, untracked } from '@angular/core';
import { AuthService } from '../../services/auth.service';
import { CommunityService } from '../../services/community.service';

@Component({ selector: 'app-profile-page', standalone: true,
  templateUrl: './profile-page.component.html', styleUrl: './profile-page.component.css' })
export class ProfilePageComponent {
  readonly auth = inject(AuthService);
  readonly community = inject(CommunityService);
  readonly error = signal('');
  private owner: string | null | undefined;

  constructor() {
    effect(() => {
      const owner = this.auth.user()?.id ?? null;
      if (owner === this.owner) return;
      this.owner = owner;
      this.error.set('');
      if (owner) untracked(() => { void this.load(); });
    });
  }

  async load(): Promise<void> {
    const owner = this.auth.user()?.id;
    try { await this.community.loadProfile(); }
    catch { if (owner === this.auth.user()?.id) this.error.set('No se pudo cargar tu perfil.'); }
  }
}
