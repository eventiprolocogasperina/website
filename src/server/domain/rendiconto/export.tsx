import 'server-only';
// PDF ed Excel del rendiconto per cassa di un anno.
import { renderToBuffer } from '@react-pdf/renderer';
import { lineDetails } from '@/lib/modello-d';
import { ModelloDDocument } from '@/lib/pdf/ModelloDPdf';
import type { Ctx } from '@/server/auth/context-shared';
import { modelXlsx } from './excel';
import { getRendiconto, type Rendiconto } from './index';

/** Raccolte fondi occasionali dell'anno: entrate e uscite dell'edizione più la prima nota collegata. */
export function fundraisingOf(r: Rendiconto) {
  return r.editions
    .filter((e) => e.section === 'C_OCC')
    .map((e) => ({ id: e.id, title: e.title, inCents: e.incomeCents + e.entriesInCents, outCents: e.costCents + e.entriesOutCents, note: r.fundraisingNotes[e.id] ?? '' }));
}

/** Voci di dettaglio di ogni riga (versione con note esplicative). */
export const detailsOf = (r: Rendiconto) => lineDetails(r.values, r.sources);

export async function rendicontoPdf(ctx: Ctx, year: number, withNotes = false): Promise<Buffer> {
  const r = await getRendiconto(ctx, year);
  const pdf = await renderToBuffer(
    <ModelloDDocument
      d={{
        year,
        header: r.header,
        values: r.values,
        previous: r.previous,
        openingCents: r.opening.cash + r.opening.bank,
        approvedOn: r.approvedOn,
        legalRepresentative: r.legalRepresentative,
        treasurer: r.treasurer,
        fundraising: fundraisingOf(r),
        details: withNotes ? detailsOf(r) : undefined,
      }}
    />,
  );
  return Buffer.from(pdf);
}

export async function rendicontoXlsx(ctx: Ctx, year: number, withNotes = false): Promise<Buffer> {
  const r = await getRendiconto(ctx, year);
  return modelXlsx({
    year,
    header: r.header,
    values: r.values,
    previous: r.previous,
    openingCents: r.opening.cash + r.opening.bank,
    approvedOn: r.approvedOn,
    legalRepresentative: r.legalRepresentative,
    treasurer: r.treasurer,
  }, withNotes ? detailsOf(r) : undefined);
}
