import { Document, Page, StyleSheet, Text, View } from '@react-pdf/renderer';
import { BANK, CASH, MODEL_SECTIONS, TAX, TAX_INV, lineKey, modelTotals, quadrature, type LineDetail, type Values } from '@/lib/modello-d';

// Rendiconto per cassa (Modello D, DM 5/3/2020), A4 orizzontale: uscite a sinistra, entrate a
// destra, ogni voce con l'anno e l'anno precedente. In allegato i rendiconti delle raccolte fondi.

export type ModelloDData = {
  year: number;
  header: string;
  values: Values;
  previous: Values | null;
  openingCents: number;
  approvedOn: string | null;
  legalRepresentative: string | null;
  treasurer: string | null;
  fundraising: Array<{ title: string; inCents: number; outCents: number; note: string }>;
  /** Versione con note esplicative: le voci di ogni riga, in pagine di lavoro in fondo. */
  details?: LineDetail[];
};

const s = StyleSheet.create({
  page: { padding: 24, paddingBottom: 34, fontFamily: 'Helvetica', fontSize: 7, color: '#151a2b' },
  header: { fontSize: 8.5, fontFamily: 'Helvetica-Bold' },
  title: { fontSize: 12, fontFamily: 'Helvetica-Bold', marginTop: 5 },
  sub: { color: '#5b6377', marginTop: 1, marginBottom: 6 },
  cols: { flexDirection: 'row', gap: 10 },
  col: { flex: 1 },
  row: { flexDirection: 'row', borderBottomWidth: 0.4, borderBottomColor: '#e2e5ec', paddingVertical: 1.1 },
  headRow: { flexDirection: 'row', backgroundColor: '#283983', color: '#ffffff', paddingVertical: 3, fontFamily: 'Helvetica-Bold' },
  secRow: { flexDirection: 'row', backgroundColor: '#eef0f5', paddingVertical: 1.6, fontFamily: 'Helvetica-Bold', marginTop: 2.5 },
  bold: { fontFamily: 'Helvetica-Bold' },
  label: { flex: 1, paddingLeft: 3, paddingRight: 4 },
  num: { width: 62, textAlign: 'right', paddingRight: 3 },
  block: { marginTop: 6 },
  sign: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 16 },
  signBox: { width: '45%' },
  line: { borderBottomWidth: 0.6, borderBottomColor: '#151a2b', height: 18 },
  ok: { color: '#0f7b3f', fontFamily: 'Helvetica-Bold' },
  ko: { color: '#b42318', fontFamily: 'Helvetica-Bold' },
  note: { marginTop: 4, lineHeight: 1.4 },
  item: { flexDirection: 'row', borderBottomWidth: 0.3, borderBottomColor: '#eef0f5', paddingVertical: 1 },
  date: { width: 52, paddingLeft: 10, color: '#5b6377' },
  muted: { color: '#8a91a3' },
  footer: { position: 'absolute', bottom: 16, left: 28, right: 28, fontSize: 6.5, color: '#8a91a3', flexDirection: 'row', justifyContent: 'space-between' },
});

const fmt = (cents: number | undefined) => new Intl.NumberFormat('it-IT', { minimumFractionDigits: 2, maximumFractionDigits: 2, useGrouping: 'always' }).format((cents ?? 0) / 100);
const day = (k: string | null) => (k ? k.split('-').reverse().join('/') : '');

function Line({ label, cur, prev, bold, hasPrev }: { label: string; cur?: number; prev?: number; bold?: boolean; hasPrev: boolean }) {
  return (
    <View style={bold ? [s.row, s.bold] : s.row} wrap={false}>
      <Text style={s.label}>{label}</Text>
      <Text style={s.num}>{fmt(cur)}</Text>
      <Text style={s.num}>{hasPrev ? fmt(prev) : ''}</Text>
    </View>
  );
}

function Head({ title, year }: { title: string; year: number }) {
  return (
    <View style={s.headRow}>
      <Text style={s.label}>{title}</Text>
      <Text style={s.num}>{year}</Text>
      <Text style={s.num}>{year - 1}</Text>
    </View>
  );
}

function Footer({ year }: { year: number }) {
  return (
    <View style={s.footer} fixed>
      <Text>Rendiconto per cassa {year} · Modello D (DM 5 marzo 2020)</Text>
      <Text render={({ pageNumber, totalPages }) => `${pageNumber} / ${totalPages}`} />
    </View>
  );
}

export function ModelloDDocument({ d }: { d: ModelloDData }) {
  const cur = d.values;
  const prev = d.previous ?? {};
  const hasPrev = !!d.previous;
  const t = modelTotals(cur);
  const tp = modelTotals(prev);
  const sec = (id: string) => [t.sections.find((x) => x.id === id)!, tp.sections.find((x) => x.id === id)!] as const;
  const management = MODEL_SECTIONS.filter((x) => x.id !== 'INV');
  const inv = MODEL_SECTIONS.find((x) => x.id === 'INV')!;
  const [invT, invP] = sec('INV');
  const q = quadrature(cur, d.openingCents);

  return (
    <Document title={`Rendiconto per cassa ${d.year}`} author="Pro Loco Gasperina">
      <Page size="A4" orientation="landscape" style={s.page}>
        {d.header.split('\n').map((l, i) => (
          <Text key={i} style={i === 0 ? s.header : undefined}>
            {l}
          </Text>
        ))}
        <Text style={s.title}>RENDICONTO PER CASSA {d.year}</Text>
        <Text style={s.sub}>Importi in euro</Text>
        <View style={s.cols}>
          <View style={s.col}>
            <Head title="USCITE" year={d.year} />
            {management.map((m) => {
              const [a, b] = sec(m.id);
              return (
                <View key={m.id}>
                  <View style={s.secRow} wrap={false}>
                    <Text style={s.label}>{m.out.title}</Text>
                  </View>
                  {m.out.lines.map((l, i) => (
                    <Line key={l + i} label={`${i + 1}) ${l}`} cur={cur[lineKey(m.id, 'U', i + 1)]} prev={prev[lineKey(m.id, 'U', i + 1)]} hasPrev={hasPrev} />
                  ))}
                  <Line label="Totale" cur={a.outCents} prev={b.outCents} bold hasPrev={hasPrev} />
                </View>
              );
            })}
            <View style={s.block} />
            <Line label="TOTALE ONERI E COSTI" cur={t.totalOutCents} prev={tp.totalOutCents} bold hasPrev={hasPrev} />
          </View>
          <View style={s.col}>
            <Head title="ENTRATE" year={d.year} />
            {management.map((m) => {
              const [a, b] = sec(m.id);
              return (
                <View key={m.id}>
                  <View style={s.secRow} wrap={false}>
                    <Text style={s.label}>{m.in.title}</Text>
                  </View>
                  {m.in.lines.map((l, i) => (
                    <Line key={l + i} label={`${i + 1}) ${l}`} cur={cur[lineKey(m.id, 'E', i + 1)]} prev={prev[lineKey(m.id, 'E', i + 1)]} hasPrev={hasPrev} />
                  ))}
                  <Line label="Totale" cur={a.inCents} prev={b.inCents} bold hasPrev={hasPrev} />
                  {m.balanceLabel ? <Line label={m.balanceLabel} cur={a.balanceCents} prev={b.balanceCents} hasPrev={hasPrev} /> : null}
                </View>
              );
            })}
            <View style={s.block} />
            <Line label="TOTALE ENTRATE DELLA GESTIONE" cur={t.totalInCents} prev={tp.totalInCents} bold hasPrev={hasPrev} />
          </View>
        </View>
        <Footer year={d.year} />
      </Page>
      <Page size="A4" orientation="landscape" style={s.page}>
        <View style={s.cols}>
          <View style={s.col}>
            <Head title="USCITE" year={d.year} />
            <View style={s.secRow}>
              <Text style={s.label}>{inv.out.title}</Text>
            </View>
            {inv.out.lines.map((l, i) => (
              <Line key={l} label={`${i + 1}) ${l}`} cur={cur[lineKey('INV', 'U', i + 1)]} prev={prev[lineKey('INV', 'U', i + 1)]} hasPrev={hasPrev} />
            ))}
            <Line label="Totale" cur={invT.outCents} prev={invP.outCents} bold hasPrev={hasPrev} />
          </View>
          <View style={s.col}>
            <Head title="ENTRATE" year={d.year} />
            <View style={s.secRow}>
              <Text style={s.label}>{inv.in.title}</Text>
            </View>
            {inv.in.lines.map((l, i) => (
              <Line key={l} label={`${i + 1}) ${l}`} cur={cur[lineKey('INV', 'E', i + 1)]} prev={prev[lineKey('INV', 'E', i + 1)]} hasPrev={hasPrev} />
            ))}
            <Line label="Totale" cur={invT.inCents} prev={invP.inCents} bold hasPrev={hasPrev} />
            <Line label="Imposte" cur={cur[TAX_INV] ?? 0} prev={prev[TAX_INV]} hasPrev={hasPrev} />
            <Line label={inv.balanceLabel} cur={invT.balanceCents - (cur[TAX_INV] ?? 0)} prev={invP.balanceCents - (prev[TAX_INV] ?? 0)} hasPrev={hasPrev} />
          </View>
        </View>
        <View style={[s.cols, s.block]}>
          <View style={s.col}>
            <Head title="Risultato" year={d.year} />
            <Line label="Avanzo/disavanzo d’esercizio prima delle imposte (+/-)" cur={t.beforeTaxCents} prev={tp.beforeTaxCents} hasPrev={hasPrev} />
            <Line label="Imposte" cur={cur[TAX] ?? 0} prev={prev[TAX]} hasPrev={hasPrev} />
            <Line label="Avanzo/disavanzo d’esercizio prima di investimenti e disinvestimenti patrimoniali e finanziamenti (+/-)" cur={t.operatingCents} prev={tp.operatingCents} bold hasPrev={hasPrev} />
            <Line label="Avanzo/disavanzo da entrate e uscite per investimenti e disinvestimenti patrimoniali e finanziamenti (+/-)" cur={t.investmentCents} prev={tp.investmentCents} hasPrev={hasPrev} />
            <Line label="Avanzo/disavanzo complessivo (+/-)" cur={t.overallCents} prev={tp.overallCents} bold hasPrev={hasPrev} />
          </View>
          <View style={s.col}>
            <Head title="Cassa e banca" year={d.year} />
            <Line label="Cassa" cur={cur[CASH] ?? 0} prev={prev[CASH]} hasPrev={hasPrev} />
            <Line label="Depositi bancari e postali" cur={cur[BANK] ?? 0} prev={prev[BANK]} hasPrev={hasPrev} />
            <View style={s.block}>
              <Text style={s.bold}>Controllo di quadratura</Text>
              <Line label="Cassa e banca al 31/12 dell’anno precedente" cur={q.openingCents} hasPrev={false} />
              <Line label="Avanzo/disavanzo complessivo" cur={q.overallCents} hasPrev={false} />
              <Line label="Cassa e banca al 31/12" cur={q.actualCents} hasPrev={false} />
              <Line label="Differenza (deve essere zero)" cur={q.differenceCents} bold hasPrev={false} />
              <Text style={[s.note, q.differenceCents === 0 ? s.ok : s.ko]}>{q.differenceCents === 0 ? 'Quadratura OK' : 'Errore di quadratura'}</Text>
            </View>
          </View>
        </View>
        <Text style={s.block}>Data di approvazione: {day(d.approvedOn) || '____________'}</Text>
        <View style={s.sign}>
          <View style={s.signBox}>
            <Text>Il legale rappresentante{d.legalRepresentative ? `: ${d.legalRepresentative}` : ''}</Text>
            <View style={s.line} />
          </View>
          <View style={s.signBox}>
            <Text>Il tesoriere{d.treasurer ? `: ${d.treasurer}` : ''}</Text>
            <View style={s.line} />
          </View>
        </View>
        <Footer year={d.year} />
      </Page>
      {d.details && (
        <Page size="A4" style={s.page}>
          <Text style={s.title}>Note esplicative del rendiconto per cassa {d.year}</Text>
          <Text style={s.sub}>Documento di lavoro: le voci che formano ogni riga. Non fa parte del rendiconto ufficiale.</Text>
          {d.details.map((l) => (
            <View key={l.key} style={s.block}>
              <View style={s.secRow} wrap={false}>
                <Text style={s.label}>{l.label}</Text>
                <Text style={s.num}>{fmt(l.cents)}</Text>
              </View>
              {l.items.map((i, n) => (
                <View key={n} style={s.item} wrap={false}>
                  <Text style={s.date}>{day(i.date ?? null)}</Text>
                  <Text style={s.label}>
                    {i.label}
                    {i.detail ? <Text style={s.muted}> · {i.detail}</Text> : null}
                  </Text>
                  <Text style={s.num}>{fmt(i.cents)}</Text>
                </View>
              ))}
              {l.differenceCents !== 0 && (
                <View style={s.item} wrap={false}>
                  <Text style={s.date} />
                  <Text style={[s.label, s.muted]}>Differenza: importo scritto a mano o importato</Text>
                  <Text style={s.num}>{fmt(l.differenceCents)}</Text>
                </View>
              )}
            </View>
          ))}
          <Footer year={d.year} />
        </Page>
      )}
      {d.fundraising.length > 0 && (
        <Page size="A4" style={s.page}>
          <Text style={s.title}>Rendiconti delle raccolte pubbliche di fondi occasionali {d.year}</Text>
          <Text style={s.sub}>Art. 87, comma 6, e art. 79, comma 4, lettera a), D.Lgs. 117/2017</Text>
          {d.fundraising.map((f) => (
            <View key={f.title} style={s.block} wrap={false}>
              <View style={s.secRow}>
                <Text style={s.label}>{f.title}</Text>
              </View>
              <Line label="Entrate" cur={f.inCents} hasPrev={false} />
              <Line label="Uscite" cur={f.outCents} hasPrev={false} />
              <Line label="Avanzo/disavanzo" cur={f.inCents - f.outCents} bold hasPrev={false} />
              <Text style={s.note}>{f.note || 'Relazione illustrativa: da scrivere.'}</Text>
            </View>
          ))}
          <Footer year={d.year} />
        </Page>
      )}
    </Document>
  );
}
