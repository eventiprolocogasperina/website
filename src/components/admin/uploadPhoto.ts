'use client';

/*
 * Foto del carosello di eventi e notizie: ridotte nel browser (max 1200×800, JPEG 80%) e caricate su
 * Cloudinary. Nel database resta solo il link. Prima finivano nel database come testo base64 e ogni
 * lettura di una pagina pesava megabyte: il 22-11-2026 Neon gratuito ha esaurito i 5 GB del mese.
 */
const MAX_WIDTH = 1200;
const MAX_HEIGHT = 800;

function compress(file: File): Promise<Blob> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new window.Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      let { width, height } = img;
      if (width > height) {
        if (width > MAX_WIDTH) { height *= MAX_WIDTH / width; width = MAX_WIDTH; }
      } else if (height > MAX_HEIGHT) { width *= MAX_HEIGHT / height; height = MAX_HEIGHT; }
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(width);
      canvas.height = Math.round(height);
      canvas.getContext('2d')?.drawImage(img, 0, 0, canvas.width, canvas.height);
      canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('Foto non leggibile'))), 'image/jpeg', 0.8);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Foto non leggibile'));
    };
    img.src = url;
  });
}

/** Riduce la foto e la carica su Cloudinary; restituisce il link https. */
export async function uploadPhoto(file: File, folder: string): Promise<string> {
  const body = new FormData();
  body.append('file', await compress(file), file.name.replace(/\.[^/.]+$/, '') + '.jpg');
  body.append('folder', folder);
  const res = await fetch('/api/admin/upload', { method: 'POST', body });
  const data = (await res.json().catch(() => null)) as { success?: boolean; url?: string; error?: string } | null;
  if (!res.ok || !data?.success || !data.url) throw new Error(data?.error || 'Caricamento della foto non riuscito');
  return data.url;
}
