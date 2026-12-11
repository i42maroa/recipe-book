import { Component, DestroyRef, effect, inject, signal, untracked } from '@angular/core';
import { FormControl, ReactiveFormsModule, Validators } from '@angular/forms';
import { AuthService } from '../../services/auth.service';
import { CommunityService } from '../../services/community.service';

@Component({ selector: 'app-edit-profile-page', standalone: true, imports: [ReactiveFormsModule],
  templateUrl: './edit-profile-page.component.html', styleUrl: './profile-page.component.css' })
export class EditProfilePageComponent {
  readonly community = inject(CommunityService);
  private readonly auth = inject(AuthService);
  private readonly destroy = inject(DestroyRef);
  private revision = 0;
  private owner: string | null | undefined;
  readonly name = new FormControl('', { nonNullable: true, validators: [Validators.required, Validators.maxLength(80)] });
  readonly username = new FormControl('', { nonNullable: true, validators: [Validators.required, Validators.pattern(/^[a-zA-Z0-9_]{3,40}$/)] });
  readonly loading = signal(false);
  readonly saving = signal(false);
  readonly error = signal('');
  readonly notice = signal('');

  constructor() {
    effect(() => {
      const owner = this.auth.user()?.id ?? null;
      if (owner === this.owner) return;
      this.owner = owner;
      this.revision++; this.name.reset(); this.username.reset(); this.loading.set(false); this.saving.set(false); this.error.set(''); this.notice.set('');
      if (owner) untracked(() => { void this.load(); });
    });
  }

  async load(): Promise<void> {
    const owner = this.auth.user()?.id, revision = ++this.revision;
    this.loading.set(true); this.error.set('');
    try {
      await this.community.loadProfile(true);
      if (!this.active(owner, revision)) return;
      this.name.setValue(this.community.profile()?.displayName ?? '');
      this.username.setValue(this.community.profile()?.username ?? '');
      this.name.markAsPristine(); this.username.markAsPristine();
    } catch (error) { if (this.active(owner, revision)) this.error.set((error as { message?: string })?.message || 'No se pudo cargar el perfil.'); }
    finally { if (this.active(owner, revision)) this.loading.set(false); }
  }

  async save(): Promise<void> {
    if (this.loading() || this.saving()) return;
    this.name.markAsTouched(); this.username.markAsTouched();
    if (this.name.invalid || this.username.invalid) return;
    const owner = this.auth.user()?.id, revision = this.revision;
    this.saving.set(true); this.error.set(''); this.notice.set('');
    try {
      await this.community.saveProfile(this.name.value, this.username.value);
      if (this.active(owner, revision)) {
        this.name.setValue(this.community.profile()?.displayName ?? '');
        this.username.setValue(this.community.profile()?.username ?? '');
        this.name.markAsPristine(); this.username.markAsPristine(); this.notice.set('Perfil actualizado.');
      }
    } catch (error) { if (this.active(owner, revision)) this.error.set((error as { message?: string })?.message || 'No se pudo guardar el perfil.'); }
    finally { if (this.active(owner, revision)) this.saving.set(false); }
  }

  private active(owner: string | undefined, revision: number): boolean {
    return !this.destroy.destroyed && !!owner && owner === this.auth.user()?.id && revision === this.revision;
  }
}
