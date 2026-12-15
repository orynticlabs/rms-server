import ImageKit, { toFile } from '@imagekit/nodejs';

// Shared ImageKit access for single-slot images (user avatars, business logos): a deterministic
// file name per owner, so re-uploading overwrites instead of accumulating files.
let client: ImageKit | null = null;

export function isImageKitConfigured(): boolean {
  return Boolean(process.env.IMAGEKIT_PRIVATE_KEY);
}

function getClient(): ImageKit {
  if (!client) {
    const privateKey = process.env.IMAGEKIT_PRIVATE_KEY;
    if (!privateKey) throw new Error('ImageKit is not configured (IMAGEKIT_PRIVATE_KEY).');
    client = new ImageKit({ privateKey });
  }
  return client;
}

const root = () => (process.env.IMAGEKIT_ROOT_FOLDER?.trim() || 'RMS').replace(/^\/+|\/+$/g, '');

export async function uploadSingleImage(kind: 'avatars' | 'logos', ownerId: string, buffer: Buffer, transform: string): Promise<string> {
  const result = await getClient().files.upload({
    file: await toFile(buffer, ownerId),
    fileName: ownerId,
    folder: `/${root()}/restaurant-cafe-os/${kind}`,
    useUniqueFileName: false,
    overwriteFile: true,
    transformation: { pre: transform },
  });
  if (!result.url) throw new Error('ImageKit upload returned no URL.');
  // Cache-bust: same file name is overwritten, so browsers would otherwise keep the old image.
  return `${result.url}?v=${Date.now()}`;
}
