import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { AuthService } from '../services/auth.service';
import { LoginDialogService } from '../services/login-dialog.service';

/** /login remains the allowlisted Auth callback; it never renders a login page. */
export const loginCallbackGuard: CanActivateFn = async route => {
  const auth = inject(AuthService);
  const login = inject(LoginDialogService);
  const router = inject(Router);
  const failed = route.queryParamMap.has('error') || new URLSearchParams(route.fragment ?? '').has('error');
  // Let the SDK consume the callback before removing its tokens from the URL.
  try { await auth.refreshPermission(); } catch { /* The modal offers retry/sign-in. */ }
  return router.parseUrl(login.resume(failed ? 'No se completó el acceso. Puedes volver a intentarlo.' : undefined));
};
