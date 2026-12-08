# Sito pubblico: menu, calendario, Trasparenza, SEO (prompt 17a + 17c)

## Interruttore `public_v2`
`site_settings.public_v2` (migrazione `0013`, spento). Si accende da **/admin/sito/navigazione** (owner/admin, nel registro). Spento, o con il database irraggiungibile, il sito è identico a prima.

| Con il flag acceso | Codice |
|---|---|
| Menu da `/admin/sito/navigazione` con tendina "Eventi" (Calendario + format con pagina pubblica) | `src/lib/public/nav.ts`, `src/server/domain/site/navigation.ts`, `src/components/layout/Navbar.tsx` + `NavDropdown.tsx` |
| `/eventi` dalle edizioni (non bozze né sospese), filtri `?categoria=` e `?mese=AAAA-MM` | `src/lib/public/calendar.ts`, `src/app/eventi/page.tsx` |
| Home "Prossimi eventi" dalle edizioni | `src/app/page.tsx` |
| `/eventi/[slug]`: 308 per le edizioni `landing`, 308 dal vecchio slug a quello dell'edizione, scheda nuova (`EditionDetail`) per le `generic` | `src/app/eventi/[slug]/page.tsx` |
| Sitemap con format e indirizzi delle edizioni | `src/app/sitemap.ts` |

La scheda nuova col catalogo e il pulsante verso `/acquista/<slug>` compare solo con `NUOVO_CHECKOUT=1`; altrimenti si vede la scheda di oggi (`EventDetailContent`).

## Regole degli indirizzi (`src/lib/public/editions.ts`)
- **Edizione corrente** di un format: la prima per data tra `published`, `on_sale`, `sold_out`, `live` (`currentEditionOf`). Il 17b la usa per `/zuccaland`.
- Card di un'edizione `landing`: `/<landing_path>` se è la corrente, `/<landing_path>/<anno>` per le altre; senza `landing_path` (Baguette) la pagina di oggi `/eventi/<slug di oggi>`; altrimenti `/eventi/<slug>`.
- Il menu si legge dalla cache (`unstable_cache`, tag `public-nav`, 5 minuti), che si svuota a ogni salvataggio: una nuova edizione pubblicata entra nella tendina entro 5 minuti.
- Categoria dell'edizione: `editions.category` (impostazioni dell'edizione), riempita dagli eventi di oggi.

## Cache dei dati pubblici (`src/server/public/cache.ts`)

Il 22-11-2026 il sito si è fermato: Neon gratuito aveva esaurito i 5 GB di traffico del mese, perché ogni visita (anche dei bot) rileggeva dal database i blocchi delle pagine, le edizioni e le notizie. Ora home, calendario, pagine dei format e delle edizioni, notizie e l'interruttore `public_v2` passano da `unstable_cache` con tag `sito-pubblico`:
- si rileggono dal database al massimo ogni ora (anche le edizioni lette da menu, schede `/eventi/…` e sitemap, e gli eventi di prima);
- ogni scrittura dall'admin li aggiorna subito: `runAction` (Server Action, `updateTag`) e le API admin di notizie, eventi, galleria, sponsor, pagine e impostazioni (`revalidateTag`);
- in cache vanno solo dati pubblici serializzabili; prezzi e disponibilità si ricalcolano comunque sul server al checkout (§18.1). Lo stato di un'edizione cambiato da ordini o cron (es. esaurita) può comparire con fino a un’ora di ritardo.

## Foto fuori dal database

Le foto del carosello di eventi e notizie si riducono nel browser e vanno su Cloudinary (`src/components/admin/uploadPhoto.ts`, cartelle `pro-loco-gasperina/eventi` e `…/notizie`): nel database resta solo il link. Le liste leggono solo i campi che mostrano: le edizioni senza i blocchi della pagina, le notizie senza `config` (foto) e con solo l'inizio del testo. Le foto salvate prima in base64 si spostano da **Admin → Sistema → Manutenzione** (conta per tabella; il pulsante le carica su Cloudinary a lotti di ~40 s dal server Vercel, aggiorna una cella solo se non è cambiata e scrive una voce nel registro), oppure da terminale con `npm run db:foto-su-cloudinary` (senza argomenti conta e basta; `--conferma` carica su Cloudinary in `pro-loco-gasperina/dal-database`, aggiorna le celle e scrive un backup `backup-foto-<data>.jsonl.gz`; le tabelle del registro non si toccano). In produzione solo con il consenso di Niccolo (§18.4).

## Redirect permanenti (`next.config.ts`)
`/assaggia-e-passeggia/edizione-2026` e `/…/edizione-2026/ticket` e `/assaggia-e-passeggia/ticket` → `/assaggia-e-passeggia/2026`; `/…/edizione-2026/tappa/:id` → `/assaggia-e-passeggia/tappa/:id` (URL stabile dei QR). `/…/edizione-2026/success` resta (link nelle email; con il checkout nuovo e ordine migrato porta alla conferma nuova, prompt 13). **Le destinazioni le crea il 17b**: questo branch va unito insieme al suo. `scripts/check-links.ts` ha l'elenco degli URL storici.

## Trasparenza (§13.6)
- `/trasparenza`: in breve, trattamenti (dati, finalità, base giuridica, conservazione), fornitori, cookie, diritti con modulo, storico. Link nel footer e da `/privacy`.
- Contenuti in `transparency_versions` (una riga per pubblicazione, mai modificata); senza righe vale `DEFAULT_TRANSPARENCY` (`src/lib/public/transparency.ts`).
- Modulo → `privacy_requests` (limite 5 ogni 15 minuti per IP, campo trappola) + allarme Telegram senza dati personali. Le richieste si gestiscono in `/admin/sito/trasparenza` (scheda Richieste, `customers.read`); i contenuti con `content.edit`.
- La correzione di `/privacy` è una proposta: `docs/proposte/privacy.md`.

## SEO (§13.5)
- `src/lib/seo/jsonld.ts`: `eventJsonLd` (stato da date e rinvii, offerte dal catalogo), `eventSeriesJsonLd`, `jsonLdText`.
- Immagine OG generata: `src/server/seo/og-image.tsx` (`editionOgCard`, `eventOgImage`), usata da `src/app/eventi/[slug]/opengraph-image.tsx`. Le pagine del format del 17b aggiungono il loro `opengraph-image.tsx` con `editionOgCard` e lo script `EventSeries`.
- `robots.ts` esclude admin, app da campo, checkout e pagine personali.
