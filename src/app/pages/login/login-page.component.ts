import { Component, DestroyRef, Input, computed, effect, inject, signal, untracked } from '@angular/core';
import { FormBuilder, FormControl, ReactiveFormsModule, Validators } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { ButtonComponent } from '../../components/shared/button/button.component';
import { IconComponent } from '../../components/shared/icon/icon.component';
import { MealIconComponent } from '../../components/shared/meal-icon/meal-icon.component';
import { AuthService } from '../../services/auth.service';
import { CommunityService } from '../../services/community.service';

@Component({
  selector: 'app-login-page',
  standalone: true,
  imports: [ReactiveFormsModule, RouterLink, ButtonComponent, IconComponent, MealIconComponent],
  templateUrl: './login-page.component.html',
  styleUrl: './login-page.component.css',
})
export class LoginPageComponent {
  @Input() authorizationId?: string;
  readonly auth = inject(AuthService);
  readonly community = inject(CommunityService);
  private readonly destroy = inject(DestroyRef);
  private readonly fb = inject(FormBuilder);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  readonly busy = signal(false);
  readonly registering = signal(false);
  readonly notice = signal('');
  readonly displayName = new FormControl('', { nonNullable: true });
  readonly username = new FormControl('', { nonNullable: true, validators: [Validators.required, Validators.pattern(/^@?[a-zA-Z0-9_]{3,40}$/)] });
  readonly error = signal('');
  readonly profileLoading = signal(false);
  readonly profileError = signal('');
  readonly needsUsername = computed(() => this.community.profile()?.id === this.auth.user()?.id && !!this.community.profile()?.needsUsername);
  readonly form = this.fb.nonNullable.group({
    email: ['', [Validators.required, Validators.email]],
    password: ['', Validators.required],
  });

  constructor() {
    const callback = this.route.snapshot;
    const fragment = new URLSearchParams(callback.fragment ?? '');
    if (callback.queryParamMap.has('error') || fragment.has('error')) {
      this.error.set('No se completó el acceso con Google. Puedes volver a intentarlo.');
    }
    let profileOwner: string | undefined;
    effect(() => {
      const owner = this.auth.user()?.id;
      if (owner === profileOwner) return;
      profileOwner = owner; this.profileError.set(''); this.profileLoading.set(!!owner); this.error.set(''); this.busy.set(false);
      this.username.reset();
      if (owner) untracked(() => { void this.loadAccount(); });
    });
    effect(() => {
      const owner = this.auth.user()?.id;
      if (owner && this.community.profile()?.id === owner && !this.needsUsername() && !this.profileLoading() && !this.profileError() && callback.routeConfig?.path === 'login') {
        void this.router.navigate(['/recipes'], { replaceUrl: true });
      }
    });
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
    try { await this.auth.signInWithGoogle(this.authorizationId); }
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
