import { Routes } from '@angular/router';
import { editorGuard } from './guards/editor.guard';
import { memberGuard } from './guards/member.guard';
import { loginCallbackGuard } from './guards/login-callback.guard';
import type { ShoppingPageComponent } from './pages/shopping/shopping-page.component';

export const routes: Routes = [
  { path: 'collection/favorites', canActivate: [memberGuard], data: { list: 'favorites' }, loadComponent: () => import('./pages/collection/collection-page.component').then(m => m.CollectionPageComponent) },
  { path: 'collection/pending', canActivate: [memberGuard], data: { list: 'pending' }, loadComponent: () => import('./pages/collection/collection-page.component').then(m => m.CollectionPageComponent) },
  { path: 'collection', pathMatch: 'full', canActivate: [memberGuard], loadComponent: () => import('./pages/collection/collection-page.component').then(m => m.CollectionPageComponent) },
  { path: 'profile/edit', canActivate: [memberGuard], loadComponent: () => import('./pages/profile/edit-profile-page.component').then(m => m.EditProfilePageComponent) },
  { path: 'profile/interactions', pathMatch: 'full', redirectTo: 'profile' },
  { path: 'profile/users/:id', canActivate: [editorGuard], loadComponent: () => import('./pages/profile/profile-page.component').then(m => m.ProfilePageComponent) },
  { path: 'profile/users', canActivate: [editorGuard], loadComponent: () => import('./pages/profile/users-page.component').then(m => m.UsersPageComponent) },
  { path: 'profile', pathMatch: 'full', canActivate: [memberGuard], loadComponent: () => import('./pages/profile/profile-page.component').then(m => m.ProfilePageComponent) },
  { path: 'oauth/consent', loadComponent: () => import('./pages/oauth-consent/oauth-consent-page.component').then(m => m.OAuthConsentPageComponent) },
  { path: 'shopping', canActivate: [memberGuard], canDeactivate: [(component: ShoppingPageComponent) => component.canLeave()], loadComponent: () => import('./pages/shopping/shopping-page.component').then(m => m.ShoppingPageComponent) },
  { path: 'login', canActivate: [loginCallbackGuard], children: [] },
  { path: '', pathMatch: 'full', redirectTo: 'recipes' },
  { path: 'recipes/:id', loadComponent: () => import('./pages/recipe-detail/recipe-detail-page.component').then((m) => m.RecipeDetailPageComponent) },
  { path: 'ingredients/:id', loadComponent: () => import('./pages/ingredient-detail/ingredient-detail-page.component').then((m) => m.IngredientDetailPageComponent) },
  { path: 'recipes', pathMatch: 'full', loadComponent: () => import('./pages/recipes/recipes-page.component').then(m => m.RecipesPageComponent) },
  { path: 'ingredients', canActivate: [editorGuard], loadComponent: () => import('./pages/ingredients/ingredients-page.component').then((m) => m.IngredientsPageComponent) },
  { path: '**', loadComponent: () => import('./pages/not-found/not-found-page.component').then((m) => m.NotFoundPageComponent) },
];

