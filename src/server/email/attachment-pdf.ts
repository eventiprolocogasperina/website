import 'server-only';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { log } from '@/server/log';

// PDF da allegare all'email dei biglietti (es. il menu di Assaggia e Passeggia), scelto nelle
// impostazioni dell'edizione: un file del sito (public/…pdf) o caricato su Cloudinary. Niente altri
// indirizzi, limite di tempo e di peso; se non arriva, l'email parte senza (resta il pulsante).

const TIMEOUT_MS = 4000;
const MAX_BYTES = 5 * 1024 * 1024;
const LOCAL = /^\/[\w\-/.&]+\.pdf$/i;

const isPdf = (b: Uint8Array) => b.length > 4 && b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46;

export async function attachmentPdf(src: string): Promise<Buffer | null> {
  try {
    let bytes: Uint8Array;
    if (LOCAL.test(src) && !src.includes('..')) bytes = await readFile(path.join(process.cwd(), 'public', src));
    else {
      const url = new URL(src);
      if (url.protocol !== 'https:' || url.hostname !== 'res.cloudinary.com') return null;
      const res = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      if (Number(res.headers.get('content-length') ?? 0) > MAX_BYTES) throw new Error('PDF troppo grande');
      bytes = new Uint8Array(await res.arrayBuffer());
    }
    if (bytes.length > MAX_BYTES) throw new Error('PDF troppo grande');
    if (!isPdf(bytes)) throw new Error('non è un PDF');
    return Buffer.from(bytes);
  } catch (error) {
    log.warn('Allegato dell’email dei biglietti non disponibile', { error, host: /^https:/.test(src) ? new URL(src).host : 'locale' });
    return null;
  }
}
