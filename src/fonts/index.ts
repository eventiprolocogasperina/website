import localFont from 'next/font/local';

// Font nel repository (src/fonts/README.md): la build non li scarica da Google Fonts.
// Stessi font, pesi e variabili CSS di prima con next/font/google.

/** Sito pubblico v3: Anton per i titoli. */
export const v3Display = localFont({ src: './anton-latin-400-normal.woff2', weight: '400', variable: '--font-v3-display', display: 'swap' });
/** Sito pubblico v3: Figtree per il testo (font variabile, pesi 300–900). */
export const v3Body = localFont({ src: './figtree-latin-wght-normal.woff2', weight: '300 900', variable: '--font-v3-body', display: 'swap' });

/** Font dei format (Assaggia e Passeggia): --font-outfit e --font-inter. */
export const brandOutfit = localFont({ src: './outfit-latin-wght-normal.woff2', weight: '100 900', variable: '--font-outfit', display: 'swap' });
export const brandInter = localFont({ src: './inter-latin-wght-normal.woff2', weight: '100 900', variable: '--font-inter', display: 'swap' });

/** Pagina di Assaggia e Passeggia 2026: --font-display e --font-body. */
export const apOutfit = localFont({ src: './outfit-latin-wght-normal.woff2', weight: '100 900', variable: '--font-display' });
export const apInter = localFont({ src: './inter-latin-wght-normal.woff2', weight: '100 900', variable: '--font-body' });
