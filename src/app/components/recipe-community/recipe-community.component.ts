import { DOCUMENT } from '@angular/common';
import { Component, DestroyRef, ElementRef, computed, effect, inject, input, signal, untracked, viewChild } from '@angular/core';
import { FormControl, ReactiveFormsModule, Validators } from '@angular/forms';
import { AuthService } from '../../services/auth.service';
import { CommunityService, Contribution } from '../../services/community.service';
import { NotificationService } from '../../services/notification.service';
import { lockDialogScroll } from '../../utils/dialog-scroll.utils';
import { IconComponent } from '../shared/icon/icon.component';
import { RecipeAnnotationCardComponent } from '../recipe-annotation-card/recipe-annotation-card.component';

@Component({ selector: 'app-recipe-community', standalone: true, imports: [ReactiveFormsModule, IconComponent, RecipeAnnotationCardComponent],
  templateUrl: './recipe-community.component.html', styleUrl: './recipe-community.component.css' })
export class RecipeCommunityComponent {
  readonly recipeId = input.required<string>();
  readonly auth = inject(AuthService);
  private readonly community = inject(CommunityService);
  private readonly notifications = inject(NotificationService);
  private readonly destroy = inject(DestroyRef);
  private readonly document = inject(DOCUMENT);
  private readonly dialog = viewChild<ElementRef<HTMLDialogElement>>('annotationDialog');
  private readonly textarea = viewChild<ElementRef<HTMLTextAreaElement>>('annotationText');
  private releaseScroll: (() => void) | undefined;
  private previousFocus: HTMLElement | null = null;
  private scope = '';
  private contextRevision = 0;
  private commentsRevision = 0;
  private ownRevision = 0;
  readonly ownComment = signal<Contribution | null>(null);
  readonly ownReady = signal(false);
  readonly ownError = signal('');
  readonly comments = signal<Contribution[]>([]);
  readonly displayedComments = computed(() => {
    const own = this.ownComment();
    return own ? [own, ...this.comments().filter(comment => comment.id !== own.id)] : this.comments();
  });
  readonly error = signal('');
  readonly saveError = signal('');
  readonly busy = signal(false);
  readonly loading = signal(false);
  readonly more = signal(false);
  readonly dialogOpen = signal(false);
  readonly editing = signal<string | undefined>(undefined);
  readonly text = new FormControl('', { nonNullable: true, validators: [Validators.required, Validators.maxLength(20000)] });

  constructor() {
    effect(() => {
      const scope = this.recipeId() + ':' + (this.auth.user()?.id ?? '');
      if (scope === this.scope) return;
      this.scope = scope; this.contextRevision++;
      this.busy.set(false); this.comments.set([]); this.more.set(false); this.ownComment.set(null); this.ownReady.set(false); this.ownError.set('');
      untracked(() => { this.closeDialog(); void this.loadComments(); if (this.auth.user()) void this.loadOwnComment(); });
    });
    this.destroy.onDestroy(() => this.closeDialog());
  }

  private active(revision: number): boolean { return !this.destroy.destroyed && revision === this.contextRevision; }

  async loadComments(append = false): Promise<void> {
    const revision = ++this.commentsRevision, context = this.contextRevision;
    this.error.set(''); this.loading.set(true);
    try {
      const rows = await this.community.comments(this.recipeId(), false, append ? this.comments().length : 0);
      if (this.active(context) && revision === this.commentsRevision) {
        this.comments.update(current => append ? [...current, ...rows] : rows); this.more.set(rows.length === 50);
      }
    } catch { if (this.active(context) && revision === this.commentsRevision) this.error.set('No se pudieron cargar las anotaciones.'); }
    finally { if (this.active(context) && revision === this.commentsRevision) this.loading.set(false); }
  }

  async loadOwnComment(): Promise<void> {
    const revision = ++this.ownRevision, context = this.contextRevision, owner = this.auth.user()?.id;
    if (!owner) return;
    this.ownReady.set(false); this.ownError.set('');
    try {
      const comment = await this.community.ownComment(this.recipeId());
      if (this.active(context) && revision === this.ownRevision && this.auth.user()?.id === owner) { this.ownComment.set(comment); this.ownReady.set(true); }
    } catch { if (this.active(context) && revision === this.ownRevision && this.auth.user()?.id === owner) this.ownError.set('No se pudo cargar tu anotación.'); }
  }

  open(): void {
    const comment = this.ownComment();
    if (!this.auth.user() || !this.ownReady() || this.busy() || (comment && (comment.owner_id !== this.auth.user()?.id || comment.recipe_id !== this.recipeId()))) return;
    const dialog = this.dialog()?.nativeElement;
    if (!dialog || dialog.open) return;
    this.editing.set(comment?.id); this.text.reset(comment?.body ?? ''); this.saveError.set('');
    this.previousFocus = this.document.activeElement as HTMLElement | null;
    this.releaseScroll = lockDialogScroll(this.document);
    dialog.showModal(); this.dialogOpen.set(true); this.textarea()?.nativeElement.focus();
  }

  close(event?: Event): void {
    event?.preventDefault();
    if (!this.busy()) this.closeDialog();
  }

  private closeDialog(): void {
    this.dialog()?.nativeElement.close(); this.dialogOpen.set(false);
    this.releaseScroll?.(); this.releaseScroll = undefined;
    this.editing.set(undefined); this.text.reset(); this.saveError.set('');
    if (this.previousFocus?.isConnected) this.previousFocus.focus({ preventScroll: true });
    this.previousFocus = null;
  }

  async submit(): Promise<void> {
    if (this.busy() || !this.dialogOpen() || !this.auth.user()) return;
    if (this.text.invalid || !this.text.value.trim()) { this.text.markAsTouched(); return; }
    const context = this.contextRevision, owner = this.auth.user()?.id;
    this.busy.set(true); this.saveError.set('');
    try {
      await this.community.saveComment(this.recipeId(), this.text.value, this.editing());
      if (!this.active(context) || this.auth.user()?.id !== owner) return;
      this.closeDialog(); this.notifications.success('Anotación guardada.'); await Promise.all([this.loadComments(), this.loadOwnComment()]);
    } catch (error) { if (this.active(context) && this.auth.user()?.id === owner) this.saveError.set((error as { message?: string })?.message || 'No se pudo guardar la anotación.'); }
    finally { if (this.active(context) && this.auth.user()?.id === owner) this.busy.set(false); }
  }

  async remove(): Promise<void> {
    const id = this.editing(), comment = this.ownComment();
    if (this.busy() || !this.dialogOpen() || !id || !comment || id !== comment.id || comment.owner_id !== this.auth.user()?.id) return;
    const context = this.contextRevision, owner = this.auth.user()?.id;
    this.busy.set(true); this.saveError.set('');
    try {
      await this.community.deleteComment(id);
      if (this.active(context) && this.auth.user()?.id === owner) {
        this.closeDialog(); this.notifications.success('Anotación eliminada.'); await Promise.all([this.loadComments(), this.loadOwnComment()]);
      }
    } catch (error) { if (this.active(context) && this.auth.user()?.id === owner) this.saveError.set((error as { message?: string })?.message || 'No se pudo eliminar la anotación.'); }
    finally { if (this.active(context) && this.auth.user()?.id === owner) this.busy.set(false); }
  }
}
