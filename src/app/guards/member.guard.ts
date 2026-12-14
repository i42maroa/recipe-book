import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { AuthService } from '../services/auth.service';
import { LoginDialogService } from '../services/login-dialog.service';

export const memberGuard: CanActivateFn = async (_route, state) => {
  const auth = inject(AuthService);
  const router = inject(Router);
  const login = inject(LoginDialogService);
  try { await auth.refreshPermission(); if (auth.user()) return true; }
  catch { /* Keep the current screen and offer sign-in again. */ }
  login.open({ returnUrl: state.url });
  return router.navigated ? false : router.createUrlTree(['/recipes']);
};
