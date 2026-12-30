import 'server-only';
// Modello D in Excel: esportazione (stessa disposizione del modello ministeriale, con le formule
// dei totali) e importazione di un rendiconto compilato con il modello Excel di Banana o simili.
import { BANK, CASH, MODEL_SECTIONS, TAX, TAX_INV, lineKey, modelTotals, quadrature, type LineDetail, type Values } from '@/lib/modello-d';
import { readFirstSheet, writeWorkbook, XlsxError, type Cell, type CellValue, type Sheet } from './xlsx';

const euros = (cents: number | undefined) => Math.round(cents ?? 0) / 100;

export type ExcelInput = {
  year: number;
  header: string;
  values: Values;
  previous: Values | null;
  openingCents: number;
  approvedOn: string | null;
  legalRepresentative: string | null;
  treasurer: string | null;
};

/**
 * Il rendiconto in un foglio: A-B-C uscite (anno, anno prima), E-F-G entrate. Con `details` (versione
 * con note esplicative) un secondo foglio elenca le voci che formano ogni riga.
 */
export function modelXlsx(d: ExcelInput, details?: LineDetail[]): Buffer {
  const rows: Cell[][] = [];
  const add = (...cells: Cell[]) => {
    rows.push(cells);
    return rows.length;
  };
  const cur = d.values;
  const prev = d.previous ?? {};
  const t = modelTotals(cur);
  const tp = modelTotals(prev);
  const money = (v: number, f?: string, bold = false): Cell => ({ v, f, s: bold ? 3 : 2 });
  const sumF = (col: string, from: number, to: number) => `SUM(${col}${from}:${col}${to})`;

  for (const line of d.header.split('\n')) add({ v: line, s: 1 });
  add();
  add({ v: 'RENDICONTO PER CASSA', s: 4 }, { v: `Esercizio ${d.year}`, s: 1 });
  add('Importi in euro');
  add();
  add({ v: 'USCITE', s: 1 }, { v: String(d.year), s: 1 }, { v: String(d.year - 1), s: 1 }, null, { v: 'ENTRATE', s: 1 }, { v: String(d.year), s: 1 }, { v: String(d.year - 1), s: 1 });

  const totalRows: Record<string, { out: number; in: number }> = {};
  for (const s of MODEL_SECTIONS.filter((x) => x.id !== 'INV')) {
    add();
    add({ v: s.out.title, s: 1 }, null, null, null, { v: s.in.title, s: 1 });
    const first = rows.length + 1;
    const n = Math.max(s.out.lines.length, s.in.lines.length);
    for (let i = 0; i < n; i++) {
      const o = s.out.lines[i];
      const e = s.in.lines[i];
      add(
        o ? `${i + 1}) ${o}` : null,
        o ? money(euros(cur[lineKey(s.id, 'U', i + 1)])) : null,
        o ? money(euros(prev[lineKey(s.id, 'U', i + 1)])) : null,
        null,
        e ? `${i + 1}) ${e}` : null,
        e ? money(euros(cur[lineKey(s.id, 'E', i + 1)])) : null,
        e ? money(euros(prev[lineKey(s.id, 'E', i + 1)])) : null,
      );
    }
    const lastOut = first + s.out.lines.length - 1;
    const lastIn = first + s.in.lines.length - 1;
    const st = t.sections.find((x) => x.id === s.id)!;
    const sp = tp.sections.find((x) => x.id === s.id)!;
    const r = add(
      { v: 'Totale', s: 1 },
      money(euros(st.outCents), sumF('B', first, lastOut), true),
      money(euros(sp.outCents), sumF('C', first, lastOut), true),
      null,
      { v: 'Totale', s: 1 },
      money(euros(st.inCents), sumF('F', first, lastIn), true),
      money(euros(sp.inCents), sumF('G', first, lastIn), true),
    );
    totalRows[s.id] = { out: r, in: r };
    if (s.balanceLabel) add(null, null, null, null, s.balanceLabel, money(euros(st.balanceCents), `F${r}-B${r}`), money(euros(sp.balanceCents), `G${r}-C${r}`));
  }
  add();
  const ids = ['A', 'B', 'C', 'D', 'E'];
  const totRow = add(
    { v: 'TOTALE ONERI E COSTI', s: 1 },
    money(euros(t.totalOutCents), ids.map((id) => `B${totalRows[id].out}`).join('+'), true),
    money(euros(tp.totalOutCents), ids.map((id) => `C${totalRows[id].out}`).join('+'), true),
    null,
    { v: 'TOTALE ENTRATE DELLA GESTIONE', s: 1 },
    money(euros(t.totalInCents), ids.map((id) => `F${totalRows[id].in}`).join('+'), true),
    money(euros(tp.totalInCents), ids.map((id) => `G${totalRows[id].in}`).join('+'), true),
  );
  const beforeTax = add(null, null, null, null, 'Avanzo/disavanzo d’esercizio prima delle imposte (+/-)', money(euros(t.beforeTaxCents), `F${totRow}-B${totRow}`), money(euros(tp.beforeTaxCents), `G${totRow}-C${totRow}`));
  const taxRow = add(null, null, null, null, 'Imposte', money(euros(cur[TAX])), money(euros(prev[TAX])));
  const opRow = add(
    null,
    null,
    null,
    null,
    'Avanzo/disavanzo d’esercizio prima di investimenti e disinvestimenti patrimoniali e finanziamenti (+/-)',
    money(euros(t.operatingCents), `F${beforeTax}-F${taxRow}`, true),
    money(euros(tp.operatingCents), `G${beforeTax}-G${taxRow}`, true),
  );

  // Investimenti e finanziamenti
  const inv = MODEL_SECTIONS.find((x) => x.id === 'INV')!;
  add();
  add({ v: inv.out.title, s: 1 }, null, null, null, { v: inv.in.title, s: 1 });
  const firstInv = rows.length + 1;
  for (let i = 0; i < 4; i++) {
    add(
      `${i + 1}) ${inv.out.lines[i]}`,
      money(euros(cur[lineKey('INV', 'U', i + 1)])),
      money(euros(prev[lineKey('INV', 'U', i + 1)])),
      null,
      `${i + 1}) ${inv.in.lines[i]}`,
      money(euros(cur[lineKey('INV', 'E', i + 1)])),
      money(euros(prev[lineKey('INV', 'E', i + 1)])),
    );
  }
  const invS = t.sections.find((x) => x.id === 'INV')!;
  const invP = tp.sections.find((x) => x.id === 'INV')!;
  const invTot = add(
    { v: 'Totale', s: 1 },
    money(euros(invS.outCents), sumF('B', firstInv, firstInv + 3), true),
    money(euros(invP.outCents), sumF('C', firstInv, firstInv + 3), true),
    null,
    { v: 'Totale', s: 1 },
    money(euros(invS.inCents), sumF('F', firstInv, firstInv + 3), true),
    money(euros(invP.inCents), sumF('G', firstInv, firstInv + 3), true),
  );
  const taxInv = add(null, null, null, null, 'Imposte', money(euros(cur[TAX_INV])), money(euros(prev[TAX_INV])));
  const invBal = add(null, null, null, null, inv.balanceLabel, money(euros(invS.balanceCents), `F${invTot}-B${invTot}`), money(euros(invP.balanceCents), `G${invTot}-C${invTot}`));
  add();
  add(null, null, null, null, { v: '', s: 1 }, { v: String(d.year), s: 1 }, { v: String(d.year - 1), s: 1 });
  add(null, null, null, null, 'Avanzo/disavanzo d’esercizio prima di investimenti e disinvestimenti patrimoniali e finanziamenti (+/-)', money(euros(t.operatingCents), `F${opRow}`), money(euros(tp.operatingCents), `G${opRow}`));
  add(null, null, null, null, 'Avanzo/disavanzo da entrate e uscite per investimenti e disinvestimenti patrimoniali e finanziamenti (+/-)', money(euros(invS.balanceCents), `F${invBal}`), money(euros(invP.balanceCents), `G${invBal}`));
  const overall = add(
    null,
    null,
    null,
    null,
    { v: 'Avanzo/disavanzo complessivo (+/-)', s: 1 },
    money(euros(t.overallCents), `F${opRow}+F${invBal}-F${taxInv}`, true),
    money(euros(tp.overallCents), `G${opRow}+G${invBal}-G${taxInv}`, true),
  );
  add();
  add({ v: 'Cassa e banca', s: 1 }, null, null, null, null, { v: String(d.year), s: 1 }, { v: String(d.year - 1), s: 1 });
  const cashRow = add('Cassa', null, null, null, null, money(euros(cur[CASH])), money(euros(prev[CASH])));
  const bankRow = add('Depositi bancari e postali', null, null, null, null, money(euros(cur[BANK])), money(euros(prev[BANK])));
  add();
  add({ v: 'Data di approvazione', s: 1 }, d.approvedOn ? d.approvedOn.split('-').reverse().join('/') : '', null, null, `Il legale rappresentante: ${d.legalRepresentative ?? ''}`);
  add(null, null, null, null, `Il tesoriere: ${d.treasurer ?? ''}`);
  add();
  const q = quadrature(cur, d.openingCents);
  add({ v: 'CONTROLLO QUADRATURA', s: 1 });
  const o = add('Cassa e banca al 31/12 dell’anno precedente', money(euros(q.openingCents)));
  const a = add('Avanzo/disavanzo complessivo', money(euros(q.overallCents), `F${overall}`));
  const s1 = add('Totale', money(euros(q.expectedCents), `B${o}+B${a}`));
  const s2 = add('Cassa e banca al 31/12', money(euros(q.actualCents), `F${cashRow}+F${bankRow}`));
  const diff = add('Differenza (deve essere zero)', money(euros(q.differenceCents), `B${s1}-B${s2}`, true));
  add('Esito controllo', { v: q.differenceCents === 0 ? 'Quadratura OK' : 'Errore quadratura', f: `IF(ROUND(B${diff},2)=0,"Quadratura OK","Errore quadratura")`, s: 1 });
  const sheets: Sheet[] = [{ name: `Rendiconto ${d.year}`, rows, widths: [62, 14, 14, 2, 62, 14, 14] }];
  if (details) sheets.push(detailsSheet(d.year, details));
  return writeWorkbook(sheets);
}

/** Foglio "Note esplicative": per ogni riga del modello, le voci che la compongono. Uso interno. */
function detailsSheet(year: number, details: LineDetail[]): Sheet {
  const rows: Cell[][] = [
    [{ v: `Note esplicative del rendiconto per cassa ${year}`, s: 4 }],
    ['Documento di lavoro: non fa parte del rendiconto ufficiale.'],
    [],
    [{ v: 'Voce del modello', s: 1 }, { v: 'Data', s: 1 }, { v: 'Descrizione', s: 1 }, { v: 'Dettaglio', s: 1 }, { v: 'Importo', s: 1 }],
  ];
  for (const l of details) {
    rows.push([]);
    rows.push([{ v: l.label, s: 1 }, null, null, { v: 'Totale della riga', s: 1 }, { v: euros(l.cents), s: 3 }]);
    for (const i of l.items) rows.push([null, i.date ? i.date.split('-').reverse().join('/') : '', i.label, i.detail ?? '', euros(i.cents)]);
    if (l.differenceCents) rows.push([null, null, 'Differenza: importo scritto a mano o importato', '', euros(l.differenceCents)]);
  }
  return { name: 'Note esplicative', rows, widths: [48, 11, 44, 36, 14] };
}

// ─── Importazione ──────────────────────────────────────────────────────────

export type ImportedModel = {
  year: number | null;
  header: string | null;
  current: Values;
  previous: Values;
  approvedOn: string | null;
  legalRepresentative: string | null;
  treasurer: string | null;
};

const SECTION_STARTS: Array<[RegExp, string]> = [
  [/^A\)\s*Uscite/i, 'A'],
  [/^B\)\s*Uscite/i, 'B'],
  [/^C\)\s*Uscite/i, 'C'],
  [/^D\)\s*Uscite/i, 'D'],
  [/^E\)\s*Uscite/i, 'E'],
  [/^Uscite da investimenti/i, 'INV'],
  [/^Cassa e banca/i, 'BAL'],
  [/^Costi figurativi/i, 'STOP'],
];

/** Data di Excel (numero di giorni dal 30/12/1899) o testo gg/mm/aaaa → aaaa-mm-gg. */
function dateKey(v: CellValue | undefined): string | null {
  if (typeof v === 'number' && v > 20000 && v < 80000) return new Date(Date.UTC(1899, 11, 30) + Math.round(v) * 86400000).toISOString().slice(0, 10);
  const m = typeof v === 'string' ? v.trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/) : null;
  return m ? `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}` : null;
}

const toCents = (v: CellValue | undefined) => {
  const n = typeof v === 'number' ? v : typeof v === 'string' ? Number(v.replace(/\./g, '').replace(',', '.')) : NaN;
  return Number.isFinite(n) ? Math.round(n * 100) : 0;
};

/**
 * Legge un Modello D compilato: riconosce le sezioni dalle etichette della colonna A, le righe
 * "1) …" a sinistra (uscite, colonne B-C) e a destra (entrate, colonne F-G), imposte e saldi.
 */
export function parseModelXlsx(buf: Buffer): ImportedModel {
  const cells = readFirstSheet(buf);
  const str = (ref: string) => {
    const v = cells.get(ref);
    return typeof v === 'string' ? v.trim() : '';
  };
  const maxRow = Math.max(0, ...[...cells.keys()].map((k) => Number(k.replace(/^[A-Z]+/, ''))));
  const out: ImportedModel = { year: null, header: null, current: {}, previous: {}, approvedOn: null, legalRepresentative: null, treasurer: null };
  let section = '';
  let taxCount = 0;
  let found = 0;
  const put = (key: string, curRef: string, prevRef: string) => {
    out.current[key] = toCents(cells.get(curRef));
    out.previous[key] = toCents(cells.get(prevRef));
    found++;
  };
  for (let r = 1; r <= maxRow; r++) {
    const a = str(`A${r}`);
    const e = str(`E${r}`);
    if (/^Data fine anno corrente/i.test(a)) out.year = Number(dateKey(cells.get(`B${r}`))?.slice(0, 4)) || null;
    // Intestazione delle colonne "USCITE | 2025 | 2024" (file esportati dall'admin).
    if (/^USCITE$/i.test(a) && !out.year) out.year = Number(String(cells.get(`B${r}`) ?? '').match(/^\s*(20\d\d)\s*$/)?.[1]) || null;
    if (/^RENDICONTO PER CASSA/i.test(a) && !out.header) {
      const above = [str(`A${r - 1}`), str(`A${r - 2}`)].find((x) => x && !/^(Colora|Data fine|Impostazioni)/i.test(x));
      if (above) out.header = above.replace(/\r\n?/g, '\n');
    }
    if (/^Data di approvazione/i.test(a)) out.approvedOn = dateKey(cells.get(`B${r}`));
    for (const t of [a, e]) {
      const rep = t.match(/legale rappresentante:\s*(.+)$/i)?.[1];
      if (rep) out.legalRepresentative = rep.trim();
      const tes = t.match(/tesoriere:\s*(.+)$/i)?.[1];
      if (tes) out.treasurer = tes.trim();
    }
    const start = SECTION_STARTS.find(([re]) => re.test(a));
    if (start) {
      section = start[1];
      continue;
    }
    if (!section || section === 'STOP') continue;
    if (/^Imposte$/i.test(a) || /^Imposte$/i.test(e)) {
      const key = taxCount++ === 0 ? TAX : TAX_INV;
      const has = (ref: string) => typeof cells.get(ref) === 'number';
      if (has(`F${r}`) || has(`G${r}`)) put(key, `F${r}`, `G${r}`);
      else put(key, `B${r}`, `C${r}`);
      continue;
    }
    if (section === 'BAL') {
      if (/^Cassa$/i.test(a)) put(CASH, `F${r}`, `G${r}`);
      else if (/^Depositi/i.test(a)) put(BANK, `F${r}`, `G${r}`);
      continue;
    }
    const sec = section as 'A' | 'B' | 'C' | 'D' | 'E' | 'INV';
    const def = MODEL_SECTIONS.find((s) => s.id === sec)!;
    const no = a.match(/^(\d+)\)/)?.[1];
    if (no && Number(no) <= def.out.lines.length) put(lineKey(sec, 'U', Number(no)), `B${r}`, `C${r}`);
    const ni = e.match(/^(\d+)\)/)?.[1];
    if (ni && Number(ni) <= def.in.lines.length) put(lineKey(sec, 'E', Number(ni)), `F${r}`, `G${r}`);
  }
  if (found < 20) throw new XlsxError('Non riconosco un Modello D in questo file: servono le sezioni A–E con le righe numerate.');
  return out;
}

export { XlsxError };
