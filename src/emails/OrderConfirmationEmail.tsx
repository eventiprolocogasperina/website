// Email di conferma (prompt 13). Il testo d'apertura viene dal modello "Conferma ordine" modificabile in
// Sistema → Email (prompt 18), già reso in HTML sicuro da renderBodyHtml; il resto (QR, righe) è fisso.
import { Body, Button, Column, Container, Head, Heading, Hr, Html, Img, Preview, Row, Section, Text } from '@react-email/components';
import { BRAND_GOLD, emailLogoUrl } from '@/server/email/brand';

export type OrderConfirmationProps = {
  reason: 'paid' | 'resent';
  name: string | null;
  code: string;
  editionTitle: string;
  when: string | null;
  location: string | null;
  lines: Array<{ label: string; amount: string }>;
  total: string;
  /** "Totale pagato" o "Totale". */
  totalTitle?: string;
  /** "Codice SPONSOR26: −5,00 €" se l'ordine ha usato un codice sconto. */
  discountLabel?: string | null;
  ticketCount: number;
  myTicketsUrl: string;
  qrSrc: string;
  accent: string;
  /** Testo del modello, in HTML già escapato (paragrafi <p>). */
  introHtml: string;
};

const font = 'system-ui,-apple-system,Segoe UI,Roboto,sans-serif';

export function OrderConfirmationEmail(p: OrderConfirmationProps) {
  const title = p.reason === 'resent' ? `I tuoi biglietti per ${p.editionTitle}` : `Ordine confermato: ${p.editionTitle}`;
  return (
    <Html lang="it">
      <Head />
      <Preview>{`${p.code} · ${p.ticketCount === 1 ? '1 biglietto' : `${p.ticketCount} biglietti`} in allegato`}</Preview>
      <Body style={{ margin: 0, background: '#eef1f6', fontFamily: font, color: '#1c2130' }}>
        <Container style={{ maxWidth: 560, margin: '28px auto', background: '#ffffff', borderRadius: 18, overflow: 'hidden' }}>
          <Section style={{ background: p.accent, padding: '22px 28px' }}>
            <Row>
              <Column style={{ width: 56, verticalAlign: 'middle' }}>
                <Img src={emailLogoUrl()} width="44" height="44" alt="Pro Loco Gasperina" />
              </Column>
              <Column style={{ verticalAlign: 'middle' }}>
                <Text style={{ margin: 0, color: '#ffffff', fontSize: 16, fontWeight: 800 }}>Pro Loco Gasperina</Text>
                <Text style={{ margin: 0, color: BRAND_GOLD, fontSize: 11, fontWeight: 700, letterSpacing: '.16em', textTransform: 'uppercase' }}>{p.editionTitle}</Text>
              </Column>
            </Row>
          </Section>
          <Section style={{ height: 4, background: BRAND_GOLD, lineHeight: '4px', fontSize: 0 }}>&nbsp;</Section>
          <Section style={{ padding: '26px 28px 8px' }}>
            <Heading as="h1" style={{ margin: '0 0 16px', color: '#111827', fontSize: 22, lineHeight: 1.25 }}>
              {title}
            </Heading>
            <div dangerouslySetInnerHTML={{ __html: p.introHtml }} />
            <Section style={{ background: '#f1f5fd', borderRadius: 14, borderLeft: `4px solid ${BRAND_GOLD}`, padding: '14px 18px', margin: '4px 0 18px' }}>
              <Text style={{ fontSize: 12, color: '#6b7280', margin: 0, fontWeight: 700, letterSpacing: '.12em', textTransform: 'uppercase' }}>Codice ordine</Text>
              <Text style={{ fontSize: 26, fontWeight: 800, letterSpacing: 2, margin: '2px 0 6px', color: p.accent }}>{p.code}</Text>
              {p.when && <Text style={{ fontSize: 15, margin: '0 0 2px', fontWeight: 600 }}>📅 {p.when}</Text>}
              {p.location && <Text style={{ fontSize: 15, margin: 0, fontWeight: 600 }}>📍 {p.location}</Text>}
            </Section>
          </Section>
          <Section style={{ padding: '0 32px', textAlign: 'center' }}>
            <Img src={p.qrSrc} width="180" height="180" alt={`QR dell'ordine ${p.code}`} style={{ margin: '0 auto' }} />
            <Text style={{ fontSize: 12, color: '#666d80', margin: '4px 0 16px' }}>
              {p.ticketCount > 1 ? 'Primo biglietto. Tutti i QR sono nel PDF e su “I miei biglietti”.' : 'Mostralo all’ingresso.'}
            </Text>
            <Button href={p.myTicketsUrl} style={{ background: p.accent, color: '#ffffff', fontWeight: 700, padding: '13px 24px', borderRadius: 999, textDecoration: 'none' }}>
              Apri i miei biglietti
            </Button>
          </Section>
          <Section style={{ padding: '16px 32px 24px' }}>
            <Hr style={{ borderColor: '#e5e7eb' }} />
            {p.lines.map((l, i) => (
              <Text key={i} style={{ fontSize: 14, margin: '4px 0' }}>
                {l.label} — {l.amount}
              </Text>
            ))}
            {p.discountLabel && <Text style={{ fontSize: 14, margin: '4px 0' }}>{p.discountLabel}</Text>}
            <Text style={{ fontSize: 15, fontWeight: 700, margin: '8px 0 0' }}>
              {p.totalTitle ?? 'Totale'} {p.total}
            </Text>
            <Text style={{ fontSize: 12, color: '#666d80', margin: '16px 0 0', lineHeight: 1.5 }}>
              Per qualsiasi problema rispondi a questa email indicando il codice ordine. Il link “I miei biglietti” è personale: non condividerlo.
            </Text>
            <Hr style={{ borderColor: '#e5e7eb', margin: '16px 0 10px' }} />
            <Text style={{ fontSize: 12, color: '#6b7280', margin: 0, lineHeight: 1.6 }}>
              <strong style={{ color: '#374151' }}>Pro Loco Gasperina APS</strong> · Via Raffaele Milano snc, 88060 Gasperina (CZ) · C.F. 99330790793 · prolocogasperina.it · segreteria@prolocogasperina.it
            </Text>
          </Section>
        </Container>
      </Body>
    </Html>
  );
}
