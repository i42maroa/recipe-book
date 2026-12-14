import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { AuthService } from '../services/auth.service';
import { LoginDialogService } from '../services/login-dialog.service';

export const editorGuard: CanActivateFn = async (_route, state) => {
  const auth = inject(AuthService);
  const router = inject(Router);
  const login = inject(LoginDialogService);
  try {
    if (await auth.refreshPermission() && auth.user()) return true;
  } catch { /* Access remains closed when session validation fails. */ }
  login.open({ returnUrl: state.url, requiresEditor: true });
  return router.navigated ? false : router.createUrlTree(['/recipes']);
};
