import { AuthService } from './auth.service';
import { Injectable, inject } from '@angular/core';
import { RecipePhoto } from '../models/recipe.model';
import { SupabaseService } from './supabase.service';
import { NotificationService } from './notification.service';

const BUCKET = 'recipe-photos';
const MAX_PHOTOS = 3;

export interface RecipePhotoChanges {
  originalPhotos: RecipePhoto[];
  retainedPhotos: RecipePhoto[];
  files: File[];
}

@Injectable({ providedIn: 'root' })
export class RecipePhotoService {
  private readonly auth = inject(AuthService);
  private readonly notifications = inject(NotificationService);
  private cleanupRequest: Promise<boolean> | undefined;
  private readonly urlCache = new Map<string, { url: string; expires: number }>();
  private readonly urlRequests = new Map<string, Promise<Map<string, string>>>();
  private urlAudience = '';
  constructor(private readonly supabase: SupabaseService) {}

  async signedUrls(paths: string[]): Promise<Map<string, string>> {
    const audience = this.audience();
    if (audience !== this.urlAudience) {
      this.urlAudience = audience; this.urlCache.clear(); this.urlRequests.clear();
    }
    const result = new Map<string, string>();
    const missing: string[] = [];
    for (const path of new Set(paths)) {
      const cached = this.urlCache.get(path);
      if (cached && cached.expires > Date.now()) result.set(path, cached.url);
      else { this.urlCache.delete(path); missing.push(path); }
    }
    const key = audience + ':' + JSON.stringify(missing.sort());
    if (missing.length) {
      let request = this.urlRequests.get(key);
      if (!request) {
        request = this.fetchSignedUrls(missing, audience).finally(() => { if (this.urlRequests.get(key) === request) this.urlRequests.delete(key); });
        this.urlRequests.set(key, request);
      }
      for (const [path, url] of await request) result.set(path, url);
    }
    if (audience !== this.audience()) throw new Error('La sesión ha cambiado.');
    return result;
  }

  private audience(): string { return (this.auth.user?.()?.id ?? 'public') + ':' + (this.auth.canEdit?.() ?? false); }

  /** Discard only the rejected token; a concurrent image may already have renewed it. */
  async renewSignedUrl(path: string, rejectedUrl: string): Promise<string> {
    if (this.urlCache.get(path)?.url === rejectedUrl) this.urlCache.delete(path);
    const url = (await this.signedUrls([path])).get(path);
    if (!url) throw new Error('No se pudo renovar la autorización de la foto.');
    return url;
  }

  private async fetchSignedUrls(paths: string[], audience: string): Promise<Map<string, string>> {
    const result = new Map<string, string>();
    for (let offset = 0; offset < paths.length; offset += 100) {
      // A list can retain these URLs for five more minutes. Keep another minute
      // of margin so a fresh list snapshot never outlives its Storage token.
      const expires = Date.now() + 540_000;
      const batch = paths.slice(offset, offset + 100);
      const { data, error } = await this.supabase.requireClient().storage.from(BUCKET).createSignedUrls(batch, 900);
      if (error) throw error;
      if (audience !== this.audience()) throw new Error('La sesión ha cambiado.');
      for (const photo of data ?? []) {
        if (photo.error || !photo.path || !photo.signedUrl) throw new Error('No se pudo autorizar la lectura de una foto.');
        result.set(photo.path, photo.signedUrl);
        this.urlCache.set(photo.path, { url: photo.signedUrl, expires });
      }
      if (batch.some(path => !result.has(path))) throw new Error('No se pudieron autorizar todas las fotos.');
    }
    while (this.urlCache.size > 500) this.urlCache.delete(this.urlCache.keys().next().value!);
    return result;
  }

  async sync(recipeId: string, retainedPhotos: RecipePhoto[], files: File[], recipeName = 'la receta', originalPhotos?: RecipePhoto[]): Promise<void> {
    if (retainedPhotos.length + files.length > MAX_PHOTOS) {
      throw new Error('Puedes guardar como máximo 3 fotos por receta.');
    }
    if (originalPhotos && files.length === 0) {
      const original = [...originalPhotos].sort((a, b) => a.position - b.position);
      if (original.length === retainedPhotos.length && original.every((photo, index) => {
        const retained = retainedPhotos[index];
        return photo.id === retained.id && photo.storagePath === retained.storagePath && photo.altText === retained.altText;
      })) return;
    }
    await this.auth.requireEditor();
    const client = this.supabase.requireClient();
    const { data: currentRows, error: readError } = await client
      .from('recipe_photos').select('id,storage_path,thumbnail_storage_path,position,alt_text').eq('recipe_id', recipeId).order('position');
    if (readError) throw readError;
    const current = currentRows ?? [];
    const unchanged = current.length === retainedPhotos.length && current.every((row, index) => {
      const retained = retainedPhotos[index];
      return row.id === retained.id && row.storage_path === retained.storagePath && row.alt_text === retained.altText && row.position === index + 1;
    });
    if (unchanged && files.length === 0) return;
    const newlyUploaded: string[] = [];
    let metadataSubmitted = false;
    try {
      const addedRows: { recipe_id: string; storage_path: string; thumbnail_storage_path: string | null; position: number; alt_text: string }[] = [];
      for (const [index, original] of files.entries()) {
        const { optimizePhoto } = await import('../utils/photo-upload.utils');
        const file = await optimizePhoto(original);
        const extension = file.name.split('.').pop()?.toLowerCase().replace(/[^a-z0-9]/g, '') || 'jpg';
        const path = `${recipeId}/${crypto.randomUUID()}.${extension}`;
        const { error } = await client.storage.from(BUCKET).upload(path, file, { contentType: file.type, cacheControl: '31536000', upsert: false });
        if (error) throw error;
        newlyUploaded.push(path);
        const thumbnail = await optimizePhoto(original, 640);
        let thumbnailPath: string | null = null;
        if (thumbnail !== original && thumbnail.type === 'image/webp') {
          thumbnailPath = path + '.thumb.webp';
          const uploaded = await client.storage.from(BUCKET).upload(thumbnailPath, thumbnail, { contentType: thumbnail.type, cacheControl: '31536000', upsert: false });
          if (uploaded.error) throw uploaded.error;
          newlyUploaded.push(thumbnailPath);
        }
        addedRows.push({ recipe_id: recipeId, storage_path: path, thumbnail_storage_path: thumbnailPath,
          position: retainedPhotos.length + index + 1, alt_text: `Foto de ${recipeName}` });
      }

      const retainedRows = retainedPhotos.map((photo, index) => ({
        id: photo.id,
        recipe_id: recipeId,
        storage_path: photo.storagePath,
        thumbnail_storage_path: current.find(row => row.id === photo.id)?.thumbnail_storage_path ?? null,
        position: index + 1,
        alt_text: photo.altText,
      }));
      metadataSubmitted = true;
      const { error } = await client.rpc('sync_recipe_photos', {
        p_recipe_id: recipeId, p_expected: current, p_photos: [...retainedRows, ...addedRows],
      });
      if (error?.code === 'PGRST202') {
        // PostgREST explicitly rejected the missing RPC, so these new uploads
        // cannot have become referenced. This is not an ambiguous network error.
        metadataSubmitted = false;
        throw new Error('No se han guardado las fotos: Supabase no encuentra sync_recipe_photos. Aplica la migración 20261020000300_atomic_recipe_photos.sql y vuelve a guardar esta receta.');
      }
      if (error) throw error;
    } catch (error) {
      // A lost response can hide a committed transaction. Never remove uploaded
      // files after submitting metadata: the database may already reference them.
      if (!metadataSubmitted && newlyUploaded.length) {
        try { await client.storage.from(BUCKET).remove(newlyUploaded); } catch { /* Preserve the original upload error. */ }
      }
      throw error;
    }
    if (!await this.cleanupPending()) this.notifications.error('Las fotos se han guardado. Quedan archivos antiguos pendientes de limpieza; se reintentará en la próxima operación de fotos.');
  }

  /** Cleanup is retryable and cannot turn an already committed save into a failure. */
  cleanupPending(): Promise<boolean> {
    if (!this.cleanupRequest) {
      this.cleanupRequest = this.cleanFiles().catch(() => false).finally(() => { this.cleanupRequest = undefined; });
    }
    return this.cleanupRequest;
  }

  private async cleanFiles(): Promise<boolean> {
    const client = this.supabase.requireClient();
    const { data, error } = await client.from('recipe_photo_cleanup').select('storage_path').order('created_at').order('storage_path').limit(101);
    if (error) throw error;
    const paths = (data ?? []).slice(0, 100).map((row: { storage_path: string }) => row.storage_path);
    if (!paths.length) return true;
    const [originals, thumbnails] = await Promise.all([
      client.from('recipe_photos').select('storage_path').in('storage_path', paths),
      client.from('recipe_photos').select('thumbnail_storage_path').in('thumbnail_storage_path', paths),
    ]);
    if (originals.error) throw originals.error;
    if (thumbnails.error) throw thumbnails.error;
    const protectedPaths = new Set<string>([...(originals.data ?? []).map(row => row.storage_path),
      ...(thumbnails.data ?? []).map(row => row.thumbnail_storage_path)]);
    const unused = paths.filter((path: string) => !protectedPaths.has(path));
    if (unused.length) {
      const { error: removeError } = await client.storage.from(BUCKET).remove(unused);
      if (removeError) throw removeError;
      const { error: clearError } = await client.from('recipe_photo_cleanup').delete().in('storage_path', unused);
      if (clearError) throw clearError;
    }
    return protectedPaths.size === 0 && (data ?? []).length <= 100;
  }
}
