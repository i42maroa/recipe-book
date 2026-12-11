import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { AuthService } from '../services/auth.service';

export const memberGuard: CanActivateFn = async () => {
  const auth = inject(AuthService);
  const router = inject(Router);
  try { await auth.refreshPermission(); } catch { return router.createUrlTree(['/login']); }
  return auth.user() ? true : router.createUrlTree(['/login']);
};
