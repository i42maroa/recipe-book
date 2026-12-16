import { ChangeDetectorRef, DestroyRef, Directive, ElementRef, HostListener, Input, OnChanges, Renderer2, inject } from '@angular/core';
import { RecipePhoto } from '../models/recipe.model';
import { RecipePhotoService } from '../services/recipe-photo.service';

/** Recover an expired Storage token once for the currently displayed photo. */
@Directive({ selector: 'img[appRecipePhoto]', standalone: true })
export class RecipePhotoDirective implements OnChanges {
  @Input({ required: true }) appRecipePhoto!: RecipePhoto;
  @Input() photoThumbnail = false;
  private readonly photos = inject(RecipePhotoService);
  private readonly element = inject<ElementRef<HTMLImageElement>>(ElementRef);
  private readonly renderer = inject(Renderer2);
  private readonly changes = inject(ChangeDetectorRef);
  private readonly destroy = inject(DestroyRef);
  private revision = 0;
  private retried = false;

  ngOnChanges(): void { this.revision++; this.retried = false; }

  @HostListener('error')
  async recover(): Promise<void> {
    const photo = this.appRecipePhoto;
    if (this.retried || this.destroy.destroyed || !photo?.url) return;
    const rejectedUrl = photo.url;
    if (this.element.nativeElement.getAttribute('src') !== rejectedUrl) return;
    const path = this.photoThumbnail ? photo.thumbnailStoragePath ?? photo.storagePath : photo.storagePath;
    const revision = this.revision;
    this.retried = true;
    try {
      const url = await this.photos.renewSignedUrl(path, rejectedUrl);
      if (this.destroy.destroyed || revision !== this.revision || this.appRecipePhoto !== photo || photo.url !== rejectedUrl || url === rejectedUrl) return;
      photo.url = url;
      this.renderer.setProperty(this.element.nativeElement, 'src', url);
      this.changes.markForCheck();
    } catch { /* Missing files and denied access keep their alt text, without a retry loop. */ }
  }
}
