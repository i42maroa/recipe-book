import { DOCUMENT } from '@angular/common';
import { Component, DestroyRef, ElementRef, afterNextRender, effect, inject, input, untracked, viewChild } from '@angular/core';
import { Router } from '@angular/router';
import { AuthService } from '../../services/auth.service';
import { CommunityService, RecipeRatingPrompt } from '../../services/community.service';
import { lockDialogScroll } from '../../utils/dialog-scroll.utils';

@Component({ selector: 'app-recipe-rating-prompt', standalone: true,
  templateUrl: './recipe-rating-prompt.component.html', styleUrl: './recipe-rating-prompt.component.css' })
export class RecipeRatingPromptComponent {
  readonly prompt = input.required<RecipeRatingPrompt>();
  private readonly community = inject(CommunityService);
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  private readonly document = inject(DOCUMENT);
  private readonly dialog = viewChild<ElementRef<HTMLDialogElement>>('dialog');

  constructor() {
    const previousFocus = this.document.activeElement as HTMLElement | null;
    const releaseScroll = lockDialogScroll(this.document);
    afterNextRender(() => { if (this.auth.user()?.id === this.prompt().ownerId) this.dialog()?.nativeElement.showModal(); });
    inject(DestroyRef).onDestroy(() => {
      this.dialog()?.nativeElement.close(); releaseScroll();
      if (previousFocus?.isConnected) previousFocus.focus({ preventScroll: true });
    });
    effect(() => {
      const prompt = this.prompt();
      if (this.auth.user()?.id !== prompt.ownerId) untracked(() => this.community.dismissRatingPrompt(prompt));
    });
  }

  reply(rate: boolean, event?: Event): void {
    event?.preventDefault();
    const prompt = this.prompt();
    if (this.community.ratingPrompt() !== prompt) return;
    this.community.dismissRatingPrompt(prompt);
    if (rate && this.auth.user()?.id === prompt.ownerId) {
      const segments = this.router.parseUrl(this.router.url).root.children['primary']?.segments;
      const sameRecipe = segments?.length === 2 && segments[0].path === 'recipes' && segments[1].path === prompt.recipeId;
      void this.router.navigate(['/recipes', prompt.recipeId], { queryParams: { rate: '1' }, queryParamsHandling: sameRecipe ? 'merge' : undefined, replaceUrl: sameRecipe });
    }
  }
}
