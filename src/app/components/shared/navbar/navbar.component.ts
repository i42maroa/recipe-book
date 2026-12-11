import { Component, ElementRef, effect, inject, signal, untracked, viewChild } from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router, RouterLink, RouterLinkActive } from '@angular/router';
import { combineLatest, filter, map, startWith } from 'rxjs';
import { Ingredient, Recipe } from '../../../models/recipe.model';
import { AuthService } from '../../../services/auth.service';
import { CommunityService } from '../../../services/community.service';
import { FormService } from '../../../services/form.service';
import { IngredientService } from '../../../services/ingredient.service';
import { NotificationService } from '../../../services/notification.service';
import { RecipeService } from '../../../services/recipe.service';
import { RecipeDetailActionsService } from '../../../services/recipe-detail-actions.service';
import { IconComponent } from '../icon/icon.component';
import { UserSessionComponent } from '../user-session/user-session.component';

type Detail = { kind: 'recipe'; item: Recipe } | { kind: 'ingredient'; item: Ingredient };

@Component({
  selector: 'app-navbar',
  standalone: true,
  imports: [RouterLink, RouterLinkActive, IconComponent, UserSessionComponent],
  templateUrl: './navbar.component.html',
  styleUrl: './navbar.component.css',
})
export class NavbarComponent {
  readonly auth = inject(AuthService);
  readonly community = inject(CommunityService);
  readonly recipeActions = inject(RecipeDetailActionsService);
  private readonly router = inject(Router);
  private readonly recipes = inject(RecipeService);
  private readonly ingredients = inject(IngredientService);
  private readonly forms = inject(FormService);
  private readonly notifications = inject(NotificationService);
  private readonly toggle = viewChild<ElementRef<HTMLButtonElement>>('menuToggle');
  private readonly sidebar = viewChild<ElementRef<HTMLElement>>('sidebar');
  readonly menuOpen = signal(false);
  readonly deleting = signal(false);
  readonly signingOut = signal(false);
  private readonly currentPath = toSignal(this.router.events.pipe(
    filter(event => event instanceof NavigationEnd), startWith(null),
    map(() => this.router.parseUrl(this.router.url).root.children['primary']?.segments.map(segment => segment.path).join('/') ?? ''),
  ), { initialValue: '' });
  readonly isProfilePage = toSignal(this.router.events.pipe(
    filter(event => event instanceof NavigationEnd), startWith(null),
    map(() => this.router.parseUrl(this.router.url).root.children['primary']?.segments[0]?.path === 'profile'),
  ), { initialValue: false });
  readonly isPlannerPage = toSignal(this.router.events.pipe(
    filter(event => event instanceof NavigationEnd), startWith(null),
    map(() => ['planner', 'planner/day', 'planner/week'].includes(this.router.parseUrl(this.router.url).root.children['primary']?.segments.map(segment => segment.path).join('/') ?? '')),
  ), { initialValue: false });
  readonly detail = toSignal(combineLatest([
    this.router.events.pipe(filter((event) => event instanceof NavigationEnd), startWith(null)),
    this.recipes.recipes$,
    this.ingredients.ingredients$,
  ]).pipe(map(([, recipes, ingredients]): Detail | null => {
    const route = this.router.parseUrl(this.router.url);
    const segments = route.root.children['primary']?.segments ?? [];
    if (segments.length !== 2) return null;
    const [section, id] = segments.map((segment) => segment.path);
    if (section === 'recipes') {
      const item = recipes.find((recipe) => recipe.id === id);
      return item ? { kind: 'recipe', item } : null;
    }
    if (section === 'ingredients') {
      const item = ingredients.find((ingredient) => ingredient.id === id);
      return item ? { kind: 'ingredient', item } : null;
    }
    return null;
  })), { initialValue: null });

  constructor() {
    effect(() => {
      const profile = this.community.profile(), owner = this.auth.user()?.id, path = this.currentPath();
      if (owner && profile?.id === owner && profile.needsUsername && !['login', 'oauth/consent'].includes(path)) {
        void this.router.navigate(['/login'], { replaceUrl: true });
      }
    });
    effect(() => {
      const owner = this.auth.user()?.id;
      if (owner) untracked(() => { void this.community.loadProfile().catch(() => undefined); });
    });
    this.router.events.pipe(
      filter((event) => event instanceof NavigationEnd), takeUntilDestroyed(),
    ).subscribe(() => this.closeMenu());
  }

  closeMenu(restoreFocus = false): void {
    this.menuOpen.set(false);
    if (restoreFocus) this.toggle()?.nativeElement.focus();
  }

  async signOut(): Promise<void> {
    if (this.signingOut()) return;
    this.signingOut.set(true);
    try {
      await this.auth.signOut();
      this.closeMenu(); this.notifications.success('Sesión cerrada.');
      void this.router.navigate(['/recipes']);
    } catch { this.notifications.error('No se pudo cerrar la sesión. Inténtalo de nuevo.'); }
    finally { this.signingOut.set(false); }
  }

  containFocus(event: Event): void {
    if (!(event instanceof KeyboardEvent) || !this.menuOpen() || !window.matchMedia('(max-width: 1120px)').matches) return;
    const controls = this.sidebar()?.nativeElement.querySelectorAll<HTMLElement>('a[href], button:not([disabled]), select:not([disabled])');
    if (!controls?.length) return;
    const first = controls[0];
    const last = controls[controls.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }

  edit(detail: Detail): void {
    this.closeMenu(true);
    this.forms.openForm(detail.kind, detail.item);
  }


  plan(recipe: Recipe): void {
    if (!this.auth.canEdit() || this.deleting() || this.recipeActions.busy() || this.recipeActions.recipeId() !== recipe.id) return;
    this.closeMenu(true);
    this.recipeActions.requestPlanning(recipe.id);
  }

  interact(recipe: Recipe, action: 'rating' | 'annotation' | 'pending'): void {
    if (!this.auth.user() || (recipe.status !== 'published' && !(action === 'annotation' && this.auth.canEdit())) || this.deleting() || this.recipeActions.busy() || this.recipeActions.recipeId() !== recipe.id) return;
    if (action !== 'annotation' && !this.recipeActions.preferencesReady()) return;
    if (action === 'annotation' && !this.recipeActions.annotationReady()) return;
    this.closeMenu(true);
    if (action === 'rating') this.recipeActions.requestRating(recipe.id);
    else if (action === 'annotation') this.recipeActions.requestAnnotation(recipe.id);
    else this.recipeActions.requestPending(recipe.id);
  }

  async remove(detail: Detail): Promise<void> {
    if (!this.auth.canEdit() || this.deleting()) return;
    const label = detail.kind === 'recipe' ? 'la receta' : 'el ingrediente';
    if (!window.confirm(`¿Quieres eliminar ${label} «${detail.item.name}»?`)) return;
    this.deleting.set(true);
    try {
      if (detail.kind === 'recipe') {
        await this.recipes.remove(detail.item.id);
        this.notifications.success('Receta eliminada.');
      } else if (!await this.ingredients.remove(detail.item.id)) return;
      this.closeMenu(true);
      await this.router.navigate([detail.kind === 'recipe' ? '/recipes' : '/ingredients']);
    } catch (error) {
      this.notifications.error(error instanceof Error ? error.message : 'No se pudo eliminar el elemento.');
    } finally {
      this.deleting.set(false);
    }
  }
}


