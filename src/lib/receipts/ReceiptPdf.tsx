// Ricevuta del contributo in PDF (A5): intestazione dell'associazione, numero progressivo, righe,
// totale e diciture legali dalle Impostazioni. Sobria e in bianco e nero, così si stampa bene.
import { Document, Image, Page, StyleSheet, Text, View } from '@react-pdf/renderer';
import type { ReceiptView } from './receipt';

const c = { dark: '#1a1a1a', muted: '#5f5f5f', line: '#d0d0d0' };

const s = StyleSheet.create({
  page: { padding: '32 36', fontFamily: 'Helvetica', fontSize: 9.5, color: c.dark, lineHeight: 1.35 },
  top: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start' },
  logo: { width: 64, height: 64, objectFit: 'contain' },
  issuer: { fontSize: 12, fontFamily: 'Helvetica-Bold' },
  issuerMeta: { fontSize: 8.5, color: c.muted },
  titleRow: { marginTop: 18, paddingBottom: 8, borderBottom: `1 solid ${c.dark}`, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-end' },
  title: { fontSize: 15, fontFamily: 'Helvetica-Bold' },
  number: { fontSize: 11, fontFamily: 'Helvetica-Bold', textAlign: 'right' },
  meta: { marginTop: 10, gap: 2 },
  to: { marginTop: 12, padding: '8 10', border: `0.5 solid ${c.line}`, borderRadius: 4, gap: 1 },
  toLabel: { fontSize: 7.5, color: c.muted, textTransform: 'uppercase', letterSpacing: 0.6, marginBottom: 2 },
  toName: { fontFamily: 'Helvetica-Bold' },
  label: { color: c.muted },
  table: { marginTop: 14 },
  head: { flexDirection: 'row', paddingBottom: 4, borderBottom: `1 solid ${c.line}`, color: c.muted, fontSize: 8 },
  row: { flexDirection: 'row', paddingVertical: 4, borderBottom: `0.5 solid ${c.line}` },
  qty: { width: 30 },
  name: { flex: 1, paddingRight: 8 },
  unit: { width: 60, textAlign: 'right' },
  amount: { width: 64, textAlign: 'right' },
  totalRow: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 10, paddingTop: 6, borderTop: `1 solid ${c.dark}` },
  total: { fontSize: 13, fontFamily: 'Helvetica-Bold' },
  note: { marginTop: 6, color: c.muted },
  legal: { marginTop: 22, paddingTop: 8, borderTop: `0.5 solid ${c.line}`, fontSize: 8, color: c.muted },
});

export function ReceiptPdf({ r }: { r: ReceiptView }) {
  return (
    <Document title={`${r.title} ${r.number}`} author={r.issuer.name} language="it">
      <Page size="A5" style={s.page}>
        <View style={s.top}>
          <View>
            <Text style={s.issuer}>{r.issuer.name}</Text>
            {r.issuer.address ? <Text style={s.issuerMeta}>{r.issuer.address}</Text> : null}
            <Text style={s.issuerMeta}>
              C.F. {r.issuer.taxCode}
              {r.issuer.vatNumber ? ` · P.IVA ${r.issuer.vatNumber}` : ''}
            </Text>
            {r.issuer.email ? <Text style={s.issuerMeta}>{r.issuer.email}</Text> : null}
          </View>
          {/* eslint-disable-next-line jsx-a11y/alt-text -- Image di react-pdf, non un <img> */}
          {r.logo ? <Image src={r.logo} style={s.logo} /> : null}
        </View>

        <View style={s.titleRow}>
          <Text style={s.title}>{r.title}</Text>
          <View>
            <Text style={s.number}>n. {r.number}</Text>
            <Text style={s.issuerMeta}>del {r.issuedOn}</Text>
          </View>
        </View>

        {r.recipient ? (
          <View style={s.to}>
            <Text style={s.toLabel}>Ricevuto da</Text>
            <Text style={s.toName}>{r.recipient.name}</Text>
            <Text>{r.recipient.taxCodeLabel}</Text>
            {r.recipient.address ? <Text>{r.recipient.address}</Text> : null}
            <Text style={s.issuerMeta}>{r.recipient.email}</Text>
          </View>
        ) : null}

        <View style={s.meta}>
          <Text>
            <Text style={s.label}>Evento: </Text>
            {r.editionTitle}
          </Text>
          <Text>
            <Text style={s.label}>Ordine: </Text>
            {r.orderCode}
          </Text>
        </View>

        <View style={s.table}>
          <View style={s.head}>
            <Text style={s.qty}>Q.tà</Text>
            <Text style={s.name}>Descrizione</Text>
            <Text style={s.unit}>Unitario</Text>
            <Text style={s.amount}>Importo</Text>
          </View>
          {r.lines.map((l, i) => (
            <View key={i} style={s.row} wrap={false}>
              <Text style={s.qty}>{l.quantity}</Text>
              <Text style={s.name}>{l.name}</Text>
              <Text style={s.unit}>{l.unitLabel}</Text>
              <Text style={s.amount}>{l.totalLabel}</Text>
            </View>
          ))}
        </View>
        {r.discountLabel ? <Text style={s.note}>{r.discountLabel}</Text> : null}

        <View style={s.totalRow}>
          <Text style={s.total}>Totale ricevuto</Text>
          <Text style={s.total}>{r.totalLabel}</Text>
        </View>
        <Text style={s.note}>Pagamento: {r.methods}</Text>
        {r.refundNote ? <Text style={s.note}>{r.refundNote}</Text> : null}

        <View style={s.legal}>
          <Text>{r.legalText}</Text>
          {r.stampText ? <Text style={{ marginTop: 4 }}>{r.stampText}</Text> : null}
        </View>
      </Page>
    </Document>
  );
}
