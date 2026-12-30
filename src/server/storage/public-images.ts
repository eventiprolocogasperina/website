import 'server-only';
import { v2 as cloudinary } from 'cloudinary';

// Foto pubbliche (notizie, galleria) su Cloudinary, caricate dal server come dati: mai un URL esterno da
// far scaricare a Cloudinary. Il segreto resta nell'env del server (§18.2).

function configured() {
  const { CLOUDINARY_CLOUD_NAME: cloud_name, CLOUDINARY_API_KEY: api_key, CLOUDINARY_API_SECRET: api_secret } = process.env;
  if (!cloud_name || !api_key || !api_secret) throw new Error('Cloudinary non è configurato.');
  cloudinary.config({ cloud_name, api_key, api_secret, secure: true });
  return cloudinary;
}

export type PublicImage = { url: string; width: number; height: number };

/** Carica una foto; le più grandi di 2560 px si riducono già qui (le foto del telefono pesano molti MB). */
export async function uploadPublicImage(file: Buffer, folder: string, publicId?: string): Promise<PublicImage> {
  const c = configured();
  const res = await new Promise<{ secure_url: string; width: number; height: number }>((resolve, reject) => {
    c.uploader
      .upload_stream(
        { folder, resource_type: 'image', ...(publicId ? { public_id: publicId, overwrite: true } : {}), transformation: [{ width: 2560, height: 2560, crop: 'limit' }] },
        (error, r) => (error || !r ? reject(error ?? new Error('Caricamento non riuscito.')) : resolve(r)),
      )
      .end(file);
  });
  return { url: res.secure_url, width: res.width || 1920, height: res.height || 1080 };
}
