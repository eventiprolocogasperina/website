import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import QRCode from 'qrcode';
import { PageHero, V3Page } from '@/components/site/ui';
import { formatDate } from '@/lib/dates';
import { formatMoney } from '@/lib/money';
import { FEE_METHOD_LABELS, FEE_STATUS_LABELS, MEMBER_STATUS_LABELS } from '@/lib/soci/rules';
import { getMemberArea } from '@/server/domain/soci';
import { siteUrl } from '@/server/email/send';
import { ContactsForm, WithdrawalButton } from './AreaActions';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'La tua area soci', robots: { index: false, follow: false }, referrer: 'no-referrer' };

const NOTICES: Record<string, { tone: string; text: string }> = {
  pagato: { tone: '#15803d', text: 'Pagamento ricevuto, grazie! Ti abbiamo mandato una email di conferma.' },
  contanti: { tone: '#1b4baa', text: 'Domanda registrata. Versa la quota in contanti alla segreteria della Pro Loco: dopo il pagamento la domanda passa al Consiglio Direttivo.' },
  annullato: { tone: '#b45309', text: 'Pagamento annullato. Puoi riprovare quando vuoi.' },
  rifiutato: { tone: '#b91c1c', text: 'Il pagamento non è andato a buon fine. Riprova o usa un’altra carta.' },
  'in-attesa': { tone: '#b45309', text: 'Il pagamento è in verifica: aggiorna la pagina tra qualche minuto.' },
  verifica: { tone: '#b91c1c', text: 'Abbiamo ricevuto un importo diverso dalla quota: ti contattiamo noi.' },
  errore: { tone: '#b91c1c', text: 'Il pagamento online non è disponibile in questo momento. Riprova più tardi.' },
};

/** Area personale del socio: chi ha il link vede i suoi dati (§18.3: link non indovinabile, mai nei log). */
export default async function MemberAreaPage({ params, searchParams }: { params: Promise<{ token: string }>; searchParams: Promise<{ esito?: string }> }) {
  const { token } = await params;
  const area = await getMemberArea(token);
  if (!area) notFound();
  const notice = NOTICES[(await searchParams).esito ?? ''];
  const qr = area.cardCode ? await QRCode.toDataURL(`${siteUrl()}/soci/tessera/${area.cardCode}`, { margin: 1, width: 360 }) : null;
  const active = area.status === 'admitted';
  const codes = area.codes.filter((c) => c.active && !c.used && ['on_sale', 'published', 'live'].includes(c.editionStatus));

  return (
    <V3Page>
      <PageHero eyebrow="Area soci" title={`Ciao ${area.firstName},`} accent={active ? `socio n. ${area.number}.` : MEMBER_STATUS_LABELS[area.status].toLowerCase() + '.'} />
      <section className="panel p-white">
        {notice && (
          <p role="status" className="vcard" style={{ borderColor: notice.tone, marginBottom: 18 }}>
            {notice.text}
          </p>
        )}
        <div className="split" style={{ gridTemplateColumns: '1.3fr 1fr', alignItems: 'start' }}>
          <div style={{ display: 'grid', gap: 18 }}>
            {area.status === 'awaiting_payment' && (
              <div className="vcard">
                <h2 className="h3">Quota da versare</h2>
                <p>La domanda passa al Consiglio Direttivo dopo il pagamento della quota. Puoi versarla in contanti alla segreteria oppure pagarla ora con carta.</p>
                {area.hasPendingApplicationFee && (
                  <a className="vbtn vbtn-gold" href={`/soci/${token}/paga`} style={{ marginTop: 12, display: 'inline-block' }}>
                    Paga ora con carta
                  </a>
                )}
              </div>
            )}
            {area.status === 'applied' && (
              <div className="vcard">
                <h2 className="h3">Domanda in valutazione</h2>
                <p>Quota ricevuta. Il Consiglio Direttivo valuterà la tua domanda e ti scriveremo l’esito. Se non venisse accolta, la quota ti verrà restituita.</p>
              </div>
            )}
            {area.status === 'rejected' && (
              <div className="vcard">
                <h2 className="h3">Domanda non accolta</h2>
                {area.endReason && <p>Motivo: {area.endReason}</p>}
                <p className="muted">La quota versata ti viene restituita.</p>
              </div>
            )}

            {codes.length > 0 && (
              <div className="vcard" style={{ background: 'var(--blue-xl)', borderColor: 'var(--blue-xl)' }}>
                <h2 className="h3">I tuoi codici sconto</h2>
                <p className="muted">Ognuno vale una volta, su un biglietto, acquistando con {area.email}.</p>
                <ul style={{ margin: '12px 0 0', paddingLeft: 0, listStyle: 'none', display: 'grid', gap: 10 }}>
                  {codes.map((c) => (
                    <li key={c.code}>
                      <strong>{c.edition}</strong>: <code style={{ fontSize: 17, fontWeight: 700 }}>{c.code}</code> · −{c.kind === 'percent' ? `${c.value}%` : formatMoney(c.value)}{' '}
                      <Link href={`/acquista/${c.editionSlug}`} style={{ fontWeight: 700, color: 'var(--blue)' }}>
                        Acquista →
                      </Link>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            <div className="vcard">
              <h2 className="h3">Quote e ricevute</h2>
              {area.canRenew && (
                <p>
                  <a className="vbtn vbtn-gold" href={`/soci/${token}/paga`} style={{ display: 'inline-block', marginTop: 8 }}>
                    Rinnova la quota {area.renewYear}
                  </a>
                  <span className="muted" style={{ display: 'block', marginTop: 6, fontSize: 14 }}>
                    Puoi anche versarla in contanti alla segreteria.
                  </span>
                </p>
              )}
              {area.fees.length ? (
                <ul style={{ margin: '12px 0 0', paddingLeft: 0, listStyle: 'none', display: 'grid', gap: 8 }}>
                  {area.fees.map((f) => (
                    <li key={f.id} style={{ display: 'flex', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
                      <span>
                        <strong>{f.year}</strong> · {formatMoney(f.totalCents)} · {FEE_STATUS_LABELS[f.status]}
                        {f.method ? ` (${FEE_METHOD_LABELS[f.method] ?? f.method})` : ''}
                      </span>
                      {f.receipt && (
                        <a href={`/soci/${token}/ricevuta/${f.id}`} target="_blank" rel="noopener" style={{ fontWeight: 700, color: 'var(--blue)' }}>
                          Ricevuta {f.receipt}
                        </a>
                      )}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="muted">Nessuna quota registrata.</p>
              )}
            </div>

            {area.orders.length > 0 && (
              <div className="vcard">
                <h2 className="h3">I tuoi biglietti</h2>
                <ul style={{ margin: '12px 0 0', paddingLeft: 0, listStyle: 'none', display: 'grid', gap: 8 }}>
                  {area.orders.map((o) => (
                    <li key={o.code}>
                      <Link href={`/i-miei-biglietti/${o.accessToken}`} style={{ fontWeight: 700, color: 'var(--blue)' }}>
                        {o.edition}
                      </Link>{' '}
                      · {o.code} · {formatDate(o.createdAt, 'short')}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {['awaiting_payment', 'applied', 'admitted'].includes(area.status) && (
              <div className="vcard">
                <h2 className="h3">I tuoi dati</h2>
                <p className="muted">
                  {area.firstName} {area.lastName} · {area.email}. Per cambiare nome, codice fiscale o email scrivi alla segreteria.
                </p>
                <ContactsForm token={token} initial={{ phone: area.phone, city: area.city, province: area.province ?? '', postalCode: area.postalCode ?? '', address: area.address, streetNumber: area.streetNumber ?? '' }} />
              </div>
            )}
          </div>

          <aside style={{ display: 'grid', gap: 18, position: 'sticky', top: 24 }}>
            {qr ? (
              <div className="vcard" style={{ textAlign: 'center', background: 'var(--blue)', color: '#fff', borderColor: 'var(--blue)' }}>
                <p style={{ margin: 0, fontSize: 13, letterSpacing: '.08em', textTransform: 'uppercase', opacity: 0.8 }}>Pro Loco Gasperina APS · Tessera socio</p>
                <h2 className="h3" style={{ color: '#fff', marginTop: 8 }}>
                  {area.firstName} {area.lastName}
                </h2>
                <p style={{ margin: '4px 0 12px' }}>
                  N. {area.number} · {area.memberType === 'sostenitore' ? 'Socio sostenitore' : 'Socio ordinario'}
                </p>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={qr} alt="QR della tessera" width={180} height={180} style={{ background: '#fff', borderRadius: 12, padding: 8 }} />
                <p style={{ margin: '12px 0 0', fontWeight: 700 }}>{area.validYear ? `Valida fino al 31/12/${area.validYear}` : 'Quota dell’anno da rinnovare'}</p>
                {area.paperCardNumber && <p style={{ margin: '4px 0 0', fontSize: 14, opacity: 0.85 }}>Tessera UNPLI n. {area.paperCardNumber}</p>}
              </div>
            ) : (
              <div className="vcard">
                <h3 className="h3">Tessera digitale</h3>
                <p className="muted">Compare qui quando la domanda è accolta e hai il numero di socio.</p>
              </div>
            )}
            {area.status === 'admitted' && <WithdrawalButton token={token} requested={!!area.withdrawalRequestedAt} />}
            <p className="muted" style={{ fontSize: 13.5 }}>
              Questa pagina è personale: non condividere il link. Hai perso il link? Lo richiedi da <Link href="/soci">Area soci</Link>.
            </p>
          </aside>
        </div>
      </section>
    </V3Page>
  );
}
