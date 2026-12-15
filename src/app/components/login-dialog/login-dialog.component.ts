import { Component, DestroyRef, ElementRef, afterNextRender, computed, effect, inject, signal, untracked, viewChild } from '@angular/core';
import { FormBuilder, FormControl, ReactiveFormsModule, Validators } from '@angular/forms';
import { DOCUMENT } from '@angular/common';
import { RouterLink } from '@angular/router';
import { LoginDialogService } from '../../services/login-dialog.service';
import { lockDialogScroll } from '../../utils/dialog-scroll.utils';
import { ButtonComponent } from '../shared/button/button.component';
import { IconComponent } from '../shared/icon/icon.component';
import { MealIconComponent } from '../shared/meal-icon/meal-icon.component';
import { AuthService } from '../../services/auth.service';
import { CommunityService } from '../../services/community.service';

@Component({
  selector: 'app-login-dialog',
  standalone: true,
  imports: [ReactiveFormsModule, RouterLink, ButtonComponent, IconComponent, MealIconComponent],
  templateUrl: './login-dialog.component.html',
  styleUrl: './login-dialog.component.css',
})
export class LoginDialogComponent {
  readonly login = inject(LoginDialogService);
  private readonly document = inject(DOCUMENT);
  private readonly dialog = viewChild<ElementRef<HTMLDialogElement>>('dialog');
  private completing = false;
  readonly auth = inject(AuthService);
  readonly community = inject(CommunityService);
  private readonly destroy = inject(DestroyRef);
  private readonly fb = inject(FormBuilder);
  readonly busy = signal(false);
  readonly registering = signal(this.login.request()?.mode === 'register');
  readonly notice = signal('');
  readonly displayName = new FormControl('', { nonNullable: true });
  readonly username = new FormControl('', { nonNullable: true, validators: [Validators.required, Validators.pattern(/^@?[a-zA-Z0-9_]{3,40}$/)] });
  readonly error = signal(this.login.request()?.error ?? '');
  readonly profileLoading = signal(false);
  readonly profileError = signal('');
  readonly needsUsername = computed(() => this.community.profile()?.id === this.auth.user()?.id && !!this.community.profile()?.needsUsername);
  readonly form = this.fb.nonNullable.group({
    email: ['', [Validators.required, Validators.email]],
    password: ['', Validators.required],
  });

  constructor() {
    const previousFocus = this.document.activeElement as HTMLElement | null;
    let release: (() => void) | undefined;
    afterNextRender(() => { release = lockDialogScroll(this.document); this.dialog()?.nativeElement.showModal(); });
    this.destroy.onDestroy(() => {
      this.dialog()?.nativeElement.close(); release?.();
      if (previousFocus?.isConnected) previousFocus.focus({ preventScroll: true });
    });
    let profileOwner: string | null | undefined;
    effect(() => {
      const owner = this.auth.user()?.id ?? null;
      if (owner === profileOwner) return;
      const initial = profileOwner === undefined;
      profileOwner = owner; this.profileError.set(''); this.profileLoading.set(!!owner); this.busy.set(false);
      if (!initial) this.error.set('');
      this.username.reset();
      if (owner) untracked(() => { void this.loadAccount(); });
    });
    effect(() => {
      const owner = this.auth.user()?.id;
      if (owner && this.community.profile()?.id === owner && !this.needsUsername() && !this.profileLoading() && !this.profileError() && !this.busy() && !this.error() && !this.login.navigating() && (!this.login.request()?.requiresEditor || this.auth.canEdit())) {
        untracked(() => { void this.finish(); });
      }
    });
  }

  close(event?: Event): void {
    event?.preventDefault();
    if (!this.busy()) this.login.close();
  }

  async finish(): Promise<void> {
    if (this.completing) return;
    this.completing = true;
    const completed = await this.login.complete();
    if (!completed && !this.destroy.destroyed) this.error.set('No se pudo abrir la pantalla solicitada. Puedes volver a intentarlo.');
    this.completing = false;
  }

  async loadAccount(): Promise<void> {
    const owner = this.auth.user()?.id;
    if (!owner) return;
    this.profileLoading.set(true); this.profileError.set('');
    try { await this.community.loadProfile(); }
    catch { if (!this.destroy.destroyed && this.auth.user()?.id === owner) this.profileError.set('No se pudo cargar tu perfil. Inténtalo de nuevo.'); }
    finally { if (!this.destroy.destroyed && this.auth.user()?.id === owner) this.profileLoading.set(false); }
  }

  async chooseUsername(): Promise<void> {
    const owner = this.auth.user()?.id, profile = this.community.profile();
    if (this.busy() || !this.needsUsername() || !owner || profile?.id !== owner) return;
    if (this.username.invalid) { this.username.markAsTouched(); return; }
    this.busy.set(true); this.error.set('');
    try { await this.community.saveProfile(profile.displayName, this.username.value); }
    catch (error) { if (!this.destroy.destroyed && this.auth.user()?.id === owner) this.error.set((error as { message?: string })?.message || 'No se pudo guardar el usuario.'); }
    finally { if (!this.destroy.destroyed && this.auth.user()?.id === owner) this.busy.set(false); }
  }

  async signInWithGoogle(): Promise<void> {
    if (this.busy()) return;
    this.busy.set(true);
    this.error.set('');
    try { this.login.rememberReturn(); await this.auth.signInWithGoogle(); }
    catch (error) {
      this.error.set(error instanceof Error ? error.message : 'No se pudo iniciar sesión con Google.');
    } finally { this.busy.set(false); }
  }

  async signIn(): Promise<void> {
    if (this.busy()) return;
    if (this.form.invalid || (this.registering() && this.username.invalid)) { this.form.markAllAsTouched(); this.username.markAsTouched(); return; }
    this.busy.set(true);
    this.error.set('');
    try {
      const { email, password } = this.form.getRawValue();
      if (this.registering()) {
        this.login.rememberReturn();
        await this.auth.signUp(email.trim(), password, this.displayName.value, this.username.value);
        this.notice.set('Registro solicitado. Revisa tu correo para confirmar la cuenta y después inicia sesión.');
      } else await this.auth.signIn(email.trim(), password);
      this.form.controls.password.reset();
    } catch (error) {
      this.error.set(error instanceof Error ? error.message : 'No se pudo iniciar sesión.');
    } finally { this.busy.set(false); }
  }

  async signOut(): Promise<void> {
    this.busy.set(true);
    this.error.set('');
    try { await this.auth.signOut(); }
    catch { this.error.set('No se pudo cerrar la sesión. Inténtalo de nuevo.'); }
    finally { this.busy.set(false); }
  }

  async refreshPermission(): Promise<void> {
    this.busy.set(true);
    this.error.set('');
    try { await this.auth.refreshPermission(); }
    catch { this.error.set('No se pudieron comprobar los permisos.'); }
    finally { this.busy.set(false); }
  }
}
