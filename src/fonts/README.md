# Font del sito

File woff2 (sottoinsieme latin) di Anton, Figtree, Inter e Outfit, presi dai pacchetti npm Fontsource
(`@fontsource/anton` 6.0.1, `@fontsource-variable/{figtree,inter,outfit}` 6.0.x). Sono gli stessi font
di Google Fonts, con licenza SIL Open Font License 1.1.

Sono nel repository e si caricano con `next/font/local` (`src/fonts/index.ts`), così la build non
scarica niente da Google Fonts: due build su Vercel sono fallite il 30/12/2026 in quel punto.
