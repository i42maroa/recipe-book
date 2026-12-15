import { DOCUMENT } from '@angular/common';
import { Injectable, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { environment } from '../../environments/environment';

export interface LoginDialogRequest {
  mode?: 'login' | 'register';
  returnUrl?: string;
  requiresEditor?: boolean;
  error?: string;
}

@Injectable({ providedIn: 'root' })
export class LoginDialogService {
  private readonly router = inject(Router);
  private readonly document = inject(DOCUMENT);
  private readonly current = signal<LoginDialogRequest | null>(null);
  readonly request = this.current.asReadonly();
  readonly navigating = this.router.currentNavigation;
  private readonly storageKey = `laurel:login-return:${environment.supabaseUrl}`;

  open(request: LoginDialogRequest = {}): void {
    const current = this.current();
    if (current) {
      if (request.requiresEditor && !current.requiresEditor) this.current.set({ ...current, requiresEditor: true });
      return;
    }
    this.current.set({ ...request, ...(request.returnUrl ? { returnUrl: this.destination(request.returnUrl) } : {}) });
  }

  close(): void { this.current.set(null); }

  async complete(): Promise<boolean> {
    const request = this.current();
    if (!request) return true;
    if (request.returnUrl && request.returnUrl !== this.router.url) {
      try { if (!await this.router.navigateByUrl(request.returnUrl)) return false; }
      catch { return false; }
    }
    if (this.current() === request) this.close();
    return true;
  }

  rememberReturn(): void {
    const returnUrl = this.destination(this.current()?.returnUrl ?? this.router.url);
    try { this.document.defaultView?.sessionStorage.setItem(this.storageKey, JSON.stringify({ returnUrl, requiresEditor: this.current()?.requiresEditor === true, createdAt: Date.now() })); }
    catch { /* Authentication still works when browser storage is unavailable. */ }
  }

  resume(error?: string): string {
    // Supabase clears the URL hash after accepting tokens. That can trigger a
    // second router navigation to /login before the first redirect completes.
    const existing = this.current();
    let returnUrl = existing?.returnUrl ?? '/recipes';
    let requiresEditor = existing?.requiresEditor === true;
    try {
      const storage = this.document.defaultView?.sessionStorage;
      const raw = storage?.getItem(this.storageKey);
      storage?.removeItem(this.storageKey);
      const saved = raw ? JSON.parse(raw) as { returnUrl?: unknown; requiresEditor?: unknown; createdAt?: unknown } : null;
      if (saved && typeof saved.createdAt === 'number' && saved.createdAt <= Date.now() && Date.now() - saved.createdAt < 30 * 60_000) {
        returnUrl = this.destination(saved.returnUrl);
        requiresEditor = saved.requiresEditor === true;
      }
    } catch { /* Old or unavailable return context falls back to the recipe list. */ }
    this.current.set({ returnUrl, requiresEditor, error: error ?? existing?.error });
    return returnUrl;
  }

  private destination(value: unknown): string {
    if (typeof value !== 'string' || !value.startsWith('/') || value.startsWith('//') || /[\\\u0000-\u001f]/.test(value)) return '/recipes';
    const url = new URL(value, 'https://laurel.invalid');
    return url.origin === 'https://laurel.invalid' && !/^\/login\/?$/.test(url.pathname) ? value : '/recipes';
  }
}
