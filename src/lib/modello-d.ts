// Modello D: rendiconto per cassa degli ETS (DM 5 marzo 2020, allegato 1). Struttura, voci e calcoli
// dei totali. Funzioni pure, condivise tra admin e server. Importi sempre in centesimi.
import { COST_CATEGORIES } from './costs';

/** Voce del modello: `A.U1` = sezione A, uscite, riga 1; `A.E7` = sezione A, entrate, riga 7. */
export type LineKey = string;
export type Values = Record<LineKey, number>;

export type SectionId = 'A' | 'B' | 'C' | 'D' | 'E' | 'INV';

export type ModelSection = {
  id: SectionId;
  out: { title: string; lines: string[] };
  in: { title: string; lines: string[] };
  /** Etichetta della riga dell'avanzo di sezione. */
  balanceLabel: string;
};

const GOODS = 'Materie prime, sussidiarie, di consumo e di merci';

export const MODEL_SECTIONS: readonly ModelSection[] = [
  {
    id: 'A',
    out: { title: 'A) Uscite da attività di interesse generale', lines: [GOODS, 'Servizi', 'Godimento beni di terzi', 'Personale', 'Uscite diverse di gestione'] },
    in: {
      title: 'A) Entrate da attività di interesse generale',
      lines: [
        'Entrate da quote associative e apporti dei fondatori',
        'Entrate dagli associati per attività mutuali',
        'Entrate per prestazioni e cessioni ad associati e fondatori',
        'Erogazioni liberali',
        'Entrate del 5 per mille',
        'Contributi da soggetti privati',
        'Entrate per prestazioni e cessioni a terzi',
        'Contributi da enti pubblici',
        'Entrate da contratti con enti pubblici',
        'Altre entrate',
      ],
    },
    balanceLabel: 'Avanzo/disavanzo attività di interesse generale (+/-)',
  },
  {
    id: 'B',
    out: { title: 'B) Uscite da attività diverse', lines: [GOODS, 'Servizi', 'Godimento beni di terzi', 'Personale', 'Uscite diverse di gestione'] },
    in: {
      title: 'B) Entrate da attività diverse',
      lines: [
        'Entrate per prestazioni e cessioni ad associati e fondatori',
        'Contributi da soggetti privati',
        'Entrate per prestazioni e cessioni a terzi',
        'Contributi da enti pubblici',
        'Entrate da contratti con enti pubblici',
        'Altre entrate',
      ],
    },
    balanceLabel: 'Avanzo/disavanzo attività diverse (+/-)',
  },
  {
    id: 'C',
    out: { title: 'C) Uscite da attività di raccolta fondi', lines: ['Uscite per raccolte fondi abituali', 'Uscite per raccolte fondi occasionali', 'Altre uscite'] },
    in: { title: 'C) Entrate da attività di raccolta fondi', lines: ['Entrate da raccolte fondi abituali', 'Entrate da raccolte fondi occasionali', 'Altre entrate'] },
    balanceLabel: 'Avanzo/disavanzo attività di raccolta fondi (+/-)',
  },
  {
    id: 'D',
    out: { title: 'D) Uscite da attività finanziarie e patrimoniali', lines: ['Su rapporti bancari', 'Su investimenti finanziari', 'Su patrimonio edilizio', 'Su altri beni patrimoniali', 'Altre uscite'] },
    in: { title: 'D) Entrate da attività finanziarie e patrimoniali', lines: ['Da rapporti bancari', 'Da altri investimenti finanziari', 'Da patrimonio edilizio', 'Da altri beni patrimoniali', 'Altre entrate'] },
    balanceLabel: 'Avanzo/disavanzo attività finanziarie e patrimoniali (+/-)',
  },
  {
    id: 'E',
    out: { title: 'E) Uscite di supporto generale', lines: [GOODS, 'Servizi', 'Godimento beni di terzi', 'Personale', 'Altre uscite'] },
    in: { title: 'E) Entrate di supporto generale', lines: ['Entrate da distacco del personale', 'Altre entrate di supporto generale'] },
    balanceLabel: '',
  },
  {
    id: 'INV',
    out: {
      title: 'Uscite da investimenti in immobilizzazioni o da deflussi di capitale di terzi',
      lines: [
        'Investimenti in immobilizzazioni inerenti alle attività di interesse generale',
        'Investimenti in immobilizzazioni inerenti alle attività diverse',
        'Investimenti in attività finanziarie e patrimoniali',
        'Rimborso di finanziamenti per quota capitale e di prestiti',
      ],
    },
    in: {
      title: 'Entrate da disinvestimenti in immobilizzazioni o da flussi di capitale di terzi',
      lines: [
        'Disinvestimenti di immobilizzazioni inerenti alle attività di interesse generale',
        'Disinvestimenti di immobilizzazioni inerenti alle attività diverse',
        'Disinvestimenti di attività finanziarie e patrimoniali',
        'Ricevimento di finanziamenti e di prestiti',
      ],
    },
    balanceLabel: 'Avanzo/disavanzo da entrate e uscite per investimenti e disinvestimenti patrimoniali e finanziamenti (+/-)',
  },
];

/** Imposte della gestione e imposte della parte investimenti (due righe distinte del modello). */
export const TAX = 'TAX';
export const TAX_INV = 'TAX_INV';
/** Saldi al 31/12: cassa contanti e depositi bancari. */
export const CASH = 'CASH';
export const BANK = 'BANK';

export const lineKey = (section: SectionId, side: 'U' | 'E', n: number): LineKey => `${section}.${side}${n}`;

export type LineDef = { key: LineKey; section: SectionId | null; side: 'U' | 'E'; n: number; label: string; fullLabel: string };

/** Tutte le voci con importo, nell'ordine del modello. */
export const LINES: readonly LineDef[] = [
  ...MODEL_SECTIONS.flatMap((s) => [
    ...s.out.lines.map((label, i) => ({ key: lineKey(s.id, 'U', i + 1), section: s.id, side: 'U' as const, n: i + 1, label, fullLabel: `${s.out.title.split(')')[0]}${s.id === 'INV' ? 'Investimenti' : ')'} uscite ${i + 1}) ${label}` })),
    ...s.in.lines.map((label, i) => ({ key: lineKey(s.id, 'E', i + 1), section: s.id, side: 'E' as const, n: i + 1, label, fullLabel: `${s.in.title.split(')')[0]}${s.id === 'INV' ? 'Investimenti' : ')'} entrate ${i + 1}) ${label}` })),
  ]),
  { key: TAX, section: null, side: 'U', n: 0, label: 'Imposte', fullLabel: 'Imposte' },
  { key: TAX_INV, section: null, side: 'U', n: 0, label: 'Imposte (investimenti e finanziamenti)', fullLabel: 'Imposte (investimenti e finanziamenti)' },
];

/** Voci di flusso (uscite ed entrate) più i due saldi. */
export const ALL_KEYS: readonly LineKey[] = [...LINES.map((l) => l.key), CASH, BANK];
const KEY_SET = new Set(ALL_KEYS);
export const isLineKey = (k: string) => KEY_SET.has(k);
export const lineByKey = (k: LineKey) => LINES.find((l) => l.key === k);

/** Etichetta breve e chiara per gli elenchi a tendina (es. "A · Uscite 2) Servizi"). */
export function lineLabel(k: LineKey): string {
  if (k === CASH) return 'Cassa al 31/12';
  if (k === BANK) return 'Depositi bancari al 31/12';
  const l = lineByKey(k);
  if (!l) return k;
  if (!l.section) return l.label;
  const sec = l.section === 'INV' ? 'Investimenti' : l.section;
  return `${sec} · ${l.side === 'U' ? 'Uscite' : 'Entrate'} ${l.n}) ${l.label}`;
}

// ─── Eventi e costi → voci ─────────────────────────────────────────────────

/** Dove va un'edizione: interesse generale, attività diverse o raccolta fondi (occasionale o abituale). */
export const EDITION_SECTIONS = ['A', 'B', 'C_OCC', 'C_HAB'] as const;
export type EditionSection = (typeof EDITION_SECTIONS)[number];
export const EDITION_SECTION_LABELS: Record<EditionSection, string> = {
  A: 'A · Interesse generale',
  B: 'B · Attività diverse',
  C_OCC: 'C · Raccolta fondi occasionale',
  C_HAB: 'C · Raccolta fondi abituale',
};
/** Senza scelta né edizioni precedenti dello stesso format: le vendite agli esterni vanno in B (come nel 2025). */
export const DEFAULT_EDITION_SECTION: EditionSection = 'B';

/** Voce delle entrate di un'edizione (biglietti e cassa). */
export function editionIncomeLine(s: EditionSection): LineKey {
  if (s === 'A') return 'A.E7';
  if (s === 'B') return 'B.E3';
  return s === 'C_OCC' ? 'C.E2' : 'C.E1';
}

/** Riga (1-5) delle uscite A/B/E per ogni categoria dei costi. */
export const CATEGORY_ROW: Record<(typeof COST_CATEGORIES)[number], number> = {
  Materiali: 1,
  'Alimenti e bevande': 1,
  Noleggi: 3,
  'Servizi e allestimenti': 2,
  'SIAE e permessi': 2,
  'Promozione e stampa': 2,
  Assicurazioni: 2,
  'Rimborsi spese volontari': 5,
  Altro: 5,
};

/**
 * Voce automatica di un costo: per un'edizione dipende dalla sua sezione; i costi generali vanno in A.
 * In C il modello non divide per natura: una sola riga per le raccolte occasionali o abituali.
 */
export function costLine(category: string, section: EditionSection | null): LineKey {
  const row = CATEGORY_ROW[category as keyof typeof CATEGORY_ROW] ?? 5;
  if (section === 'C_OCC') return 'C.U2';
  if (section === 'C_HAB') return 'C.U1';
  return lineKey(section ?? 'A', 'U', row);
}

/** Voci che si possono scegliere a mano su un costo (solo uscite). */
export const COST_LINE_OPTIONS: readonly LineKey[] = LINES.filter((l) => l.side === 'U').map((l) => l.key);

// ─── Totali e quadratura ───────────────────────────────────────────────────

export type SectionTotals = { id: SectionId; outCents: number; inCents: number; balanceCents: number };

export type ModelTotals = {
  sections: SectionTotals[];
  /** TOTALE ONERI E COSTI (A–E). */
  totalOutCents: number;
  /** TOTALE ENTRATE DELLA GESTIONE (A–E). */
  totalInCents: number;
  beforeTaxCents: number;
  /** Avanzo/disavanzo prima di investimenti e disinvestimenti. */
  operatingCents: number;
  /** Avanzo/disavanzo da investimenti e finanziamenti, al netto delle loro imposte. */
  investmentCents: number;
  overallCents: number;
  cashBankCents: number;
};

const v = (values: Values, k: LineKey) => values[k] ?? 0;

export function sectionTotals(values: Values, s: ModelSection): SectionTotals {
  const outCents = s.out.lines.reduce((sum, _, i) => sum + v(values, lineKey(s.id, 'U', i + 1)), 0);
  const inCents = s.in.lines.reduce((sum, _, i) => sum + v(values, lineKey(s.id, 'E', i + 1)), 0);
  return { id: s.id, outCents, inCents, balanceCents: inCents - outCents };
}

export function modelTotals(values: Values): ModelTotals {
  const sections = MODEL_SECTIONS.map((s) => sectionTotals(values, s));
  const management = sections.filter((s) => s.id !== 'INV');
  const inv = sections.find((s) => s.id === 'INV')!;
  const totalOutCents = management.reduce((s, x) => s + x.outCents, 0);
  const totalInCents = management.reduce((s, x) => s + x.inCents, 0);
  const beforeTaxCents = totalInCents - totalOutCents;
  const operatingCents = beforeTaxCents - v(values, TAX);
  const investmentCents = inv.balanceCents - v(values, TAX_INV);
  return {
    sections,
    totalOutCents,
    totalInCents,
    beforeTaxCents,
    operatingCents,
    investmentCents,
    overallCents: operatingCents + investmentCents,
    cashBankCents: v(values, CASH) + v(values, BANK),
  };
}

/** Controllo di quadratura: cassa e banca dell'anno prima + avanzo = cassa e banca al 31/12. */
export function quadrature(values: Values, openingCents: number) {
  const t = modelTotals(values);
  const expectedCents = openingCents + t.overallCents;
  return { openingCents, overallCents: t.overallCents, expectedCents, actualCents: t.cashBankCents, differenceCents: expectedCents - t.cashBankCents };
}

/** Intestazione di default del rendiconto (dati pubblici dell'associazione, come nel footer del sito). */
export const DEFAULT_HEADER = 'ASSOCIAZIONE PRO LOCO di GASPERINA APS - C.F. 99330790793 - P.IVA 03923590792\nVia Raffaele Milano, SNC, 88060, Gasperina (CZ)';

// ─── Dettaglio delle voci (versione con note esplicative) ──────────────────

export type DetailItem = { line: LineKey; label: string; detail?: string; date?: string; cents: number };

export type LineDetail = {
  key: LineKey;
  label: string;
  /** Importo della riga nel modello. */
  cents: number;
  items: DetailItem[];
  itemsCents: number;
  /** Importo della riga meno la somma del dettaglio: scritto a mano, importato o approvato prima. */
  differenceCents: number;
};

/** Righe del modello con il loro dettaglio, nell'ordine del modello. Solo quelle con un importo o delle voci. */
export function lineDetails(values: Values, items: DetailItem[]): LineDetail[] {
  return LINES.map((l) => {
    const own = items.filter((i) => i.line === l.key);
    const itemsCents = own.reduce((s, i) => s + i.cents, 0);
    const cents = values[l.key] ?? 0;
    return { key: l.key, label: lineLabel(l.key), cents, items: own, itemsCents, differenceCents: cents - itemsCents };
  }).filter((d) => d.cents !== 0 || d.items.length > 0);
}
