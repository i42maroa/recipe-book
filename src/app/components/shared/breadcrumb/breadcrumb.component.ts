import { AsyncPipe } from '@angular/common';
import { Component, inject } from '@angular/core';
import { NavigationEnd, Router, RouterLink, UrlTree } from '@angular/router';
import { combineLatest, filter, map, startWith } from 'rxjs';
import { RecipeService } from '../../../services/recipe.service';
import { IngredientService } from '../../../services/ingredient.service';

interface BreadcrumbItem {
  label: string;
  url: string | UrlTree | null;
}

@Component({
  selector: 'app-breadcrumb',
  standalone: true,
  imports: [AsyncPipe, RouterLink],
  templateUrl: './breadcrumb.component.html',
  styleUrl: './breadcrumb.component.css',
})
export class BreadcrumbComponent {
  private readonly router = inject(Router);
  private readonly recipeService = inject(RecipeService);
  private readonly ingredientService = inject(IngredientService);

  readonly items$ = combineLatest([
    this.router.events.pipe(
      filter((event): event is NavigationEnd => event instanceof NavigationEnd),
      startWith(null),
    ),
    this.recipeService.recipes$,
    this.ingredientService.ingredients$,
  ]).pipe(
    map(() => this.itemsForUrl(this.router.url)),
  );

  private itemsForUrl(url: string): BreadcrumbItem[] {
    if (this.router.routerState.snapshot.root.firstChild?.routeConfig?.path === '**') return [{ label: 'Página no encontrada', url: null }];
    const route = this.router.parseUrl(url);
    const segments = (route.root.children['primary']?.segments ?? []).map((segment) => segment.path);
    const recipeParents: BreadcrumbItem[] = [{ label: 'Recetas', url: '/recipes' }];

    if (segments[0] === 'collection') {
      const list = ({ favorites: 'Favoritos', pending: 'Pendientes de hacer' } as Record<string, string>)[segments[1]];
      return list ? [{ label: 'Mi colección', url: '/collection' }, { label: list, url: null }]
        : [{ label: 'Mi colección', url: null }];
    }

    if (segments[0] === 'profile') {
      if (segments[1] === 'users' && segments[2]) return [{ label: 'Mi perfil', url: '/profile' }, { label: 'Usuarios', url: '/profile/users' }, { label: 'Perfil de usuario', url: null }];
      const section = ({ edit: 'Editar perfil', users: 'Usuarios' } as Record<string, string>)[segments[1]];
      return section ? [{ label: 'Mi perfil', url: '/profile' }, { label: section, url: null }] : [{ label: 'Mi perfil', url: null }];
    }
    if (segments[0] === 'shopping') return [{ label: 'Compra', url: null }];

    if (segments[0] === 'recipes' && segments[1]) {
      const recipe = this.recipeService.getById(segments[1]);
      return [
        ...recipeParents,
        { label: recipe?.name ?? 'Receta', url: null },
      ];
    }

    if (segments[0] === 'ingredients' && segments[1]) {
      const ingredient = this.ingredientService.getById(segments[1]);
      const fromRecipeId = route.queryParams['fromRecipeId'];
      if (typeof fromRecipeId === 'string') {
        const parentRecipe = this.recipeService.getById(fromRecipeId);
        if (parentRecipe && ingredient) {
          return [
            ...recipeParents,
            { label: parentRecipe.name, url: this.router.createUrlTree(['/recipes', parentRecipe.id]) },
            { label: ingredient.name, url: null },
          ];
        }
      }
      return [
        { label: 'Ingredientes', url: '/ingredients' },
        { label: ingredient?.name ?? 'Ingrediente', url: null },
      ];
    }

    if (segments[0] === 'ingredients') {
      return [{ label: 'Ingredientes', url: null }];
    }

    return [{ label: 'Recetas', url: null }];
  }
}

