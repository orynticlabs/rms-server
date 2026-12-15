import { Injectable } from '@nestjs/common';
import ImageKit, { toFile } from '@imagekit/nodejs';
import type { File as ImageKitFile } from '@imagekit/nodejs/resources/files/files';

/**
 * Catalog item photo storage — same ImageKit account/pattern as
 * restaurant-cafe-frontend/orycms/lib/imagekit.ts#uploadMenuItemImage (ported here because the
 * Catalog write path lives in this service, not the Next.js app), kept in its own
 * `catalog-images/<tenantId>` folder so this never collides with that old-schema Classic menu's
 * own `menu-images/<tenantId>` folder/cleanup logic.
 */
let client: ImageKit | null = null;

function getRootFolder(): string {
  const folder = process.env.IMAGEKIT_ROOT_FOLDER?.trim();
  return (folder || 'RMS').replace(/^\/+|\/+$/g, '');
}

function catalogImageFolder(tenantId: string): string {
  return `/${getRootFolder()}/restaurant-cafe-os/catalog-images/${tenantId}`;
}

function getClient(): ImageKit {
  if (client) return client;
  const privateKey = process.env.IMAGEKIT_PRIVATE_KEY;
  if (!privateKey) throw new Error('ImageKit is not configured (IMAGEKIT_PRIVATE_KEY).');
  client = new ImageKit({ privateKey });
  return client;
}

@Injectable()
export class CatalogImagesService {
  isConfigured(): boolean {
    return Boolean(process.env.IMAGEKIT_PRIVATE_KEY);
  }

  async uploadImage(tenantId: string, buffer: Buffer, originalName: string): Promise<{ url: string; fileId: string }> {
    const imagekit = getClient();
    const result = await imagekit.files.upload({
      file: await toFile(buffer, originalName),
      fileName: originalName,
      folder: catalogImageFolder(tenantId),
      useUniqueFileName: true,
      transformation: { pre: 'w-1600,h-1600,c-at_max' },
    });
    if (!result.url || !result.fileId) throw new Error('ImageKit upload returned no URL/fileId.');
    return { url: result.url, fileId: result.fileId };
  }

  async deleteImageById(tenantId: string, fileId: string): Promise<void> {
    const imagekit = getClient();
    const file = await imagekit.files.get(fileId).catch(() => null);
    if (!file || !file.filePath?.startsWith(catalogImageFolder(tenantId))) return;
    await imagekit.files.delete(fileId).catch(() => {});
  }

  async deleteImageByUrl(tenantId: string, url: string): Promise<void> {
    const folder = catalogImageFolder(tenantId);
    if (!url.includes(folder)) return;
    const fileName = decodeURIComponent(url.split('/').pop()?.split('?')[0] ?? '');
    if (!fileName) return;

    const imagekit = getClient();
    let matches: Awaited<ReturnType<typeof imagekit.assets.list>>;
    try {
      matches = await imagekit.assets.list({ path: folder, searchQuery: `name="${fileName}"` });
    } catch {
      return;
    }
    const file = matches.find((asset): asset is ImageKitFile => asset.type === 'file' && asset.name === fileName);
    if (file?.fileId) await imagekit.files.delete(file.fileId).catch(() => {});
  }
}
