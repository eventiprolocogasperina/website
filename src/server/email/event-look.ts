import { editionTheme, type EditionBrand } from '@/lib/edition-theme';

// Veste delle email di un'edizione (30-12-2026): logo, colori e foto del format/edizione, gli stessi
// della pagina e del PDF. Funzione pura più un lettore dal database per le email non legate a un ordine.

export type EventLook = {
  title: string;
  /** Logo dell'evento, indirizzo assoluto; null = il titolo scritto nella testata. */
  logoUrl: string | null;
  /** Foto in testa: dell'edizione, poi del format, poi la copertina (ridotta per l'email se è su Cloudinary). */
  coverUrl: string | null;
  /** Fondo della testata: scuro con il logo per fondo scuro, tenue se il format ha un solo logo. */
  headerBg: string;
  headerDark: boolean;
  stripe: string;
  accent: string;
  ink: string;
  surface: string;
  softer: string;
  border: string;
  glow: string;
  serif: boolean;
};

const base = () => (process.env.NEXT_PUBLIC_BASE_URL || 'https://www.prolocogasperina.it').replace(/\/$/, '');

/** Indirizzo assoluto per l'email; le foto Cloudinary chieste in JPEG/PNG a 1200 px (niente webp per Outlook). */
export function emailAsset(src: string | null, width = 1200): string | null {
  if (!src) return null;
  if (src.startsWith('/')) return `${base()}${src.split('/').map(encodeURIComponent).join('/')}`;
  const u = new URL(src);
  if (u.hostname === 'res.cloudinary.com' && u.pathname.includes('/image/upload/') && !/\/image\/upload\/[^/]*(w_|f_)/.test(u.pathname)) {
    u.pathname = u.pathname.replace('/image/upload/', `/image/upload/c_limit,w_${width},f_jpg,q_auto/`);
  }
  return u.toString();
}

export function eventLook(e: { title: string; theme: string | null; brand: EditionBrand; coverImage: string | null; emailCover?: string | null }): EventLook {
  const p = editionTheme(e.theme);
  // Un logo pensato per il fondo scuro (diverso da quello normale) va su testata scura; altrimenti fondo tenue.
  const dark = !!e.brand.logoOnDark && e.brand.logoOnDark !== e.brand.logo;
  const logo = dark ? e.brand.logoOnDark : (e.brand.logo ?? e.brand.logoOnDark);
  return {
    title: e.title,
    logoUrl: emailAsset(logo, 600),
    coverUrl: emailAsset(e.emailCover ?? e.brand.emailCover ?? e.coverImage),
    headerBg: dark ? p.pdfHeader : p.soft,
    headerDark: dark || !logo,
    stripe: p.key === 'blue' ? '#e8c042' : p.brand,
    accent: p.accent,
    ink: p.ink,
    surface: p.surface,
    softer: p.softer,
    border: p.border,
    glow: p.glow,
    serif: e.brand.fontDisplay === 'cormorant' || p.key === 'blue',
  };
}
