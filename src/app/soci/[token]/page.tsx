import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import QRCode from 'qrcode';
import { PageHero, V3Page } from '@/components/site/ui';
import { formatDate } from '@/lib/dates';
import { formatMoney } from '@/lib/money';
import { FEE_METHOD_LABELS, FEE_STATUS_LABELS, MEMBER_STATUS_LABELS } from '@/lib/soci/rules';
import { getMemberArea } from '@/server/domain/soci';
import { getMemberExtras, readSession, SESSION_COOKIE, VOLUNTEER_TASKS } from '@/server/domain/soci/area';
import { appleWalletReady } from '@/server/integrations/wallet/apple';
import { googleWalletReady } from '@/server/integrations/wallet/google';
import { siteUrl } from '@/server/email/send';
import { cookies } from 'next/headers';
import { ContactsForm, LogoutButton, MeetingReply, PrefsForm, VolunteerForm, WithdrawalButton } from './AreaActions';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = {
  title: 'La tua area soci',
  robots: { index: false, follow: false },
  referrer: 'no-referrer',
  appleWebApp: { capable: true, title: 'Tessera Pro Loco', statusBarStyle: 'black-translucent' },
};

const BOARD_LABELS: Record<string, string> = { notice: 'Avviso', meeting: 'Assemblea', minutes: 'Verbale', report: 'Rendiconto', statute: 'Statuto', document: 'Documento' };
const fmtDateTime = (iso: string) => new Intl.DateTimeFormat('it-IT', { timeZone: 'Europe/Rome', weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' }).format(new Date(iso));

const NOTICES: Record<string, { tone: string; text: string }> = {
  pagato: { tone: '#15803d', text: 'Pagamento ricevuto, grazie! Ti abbiamo mandato una email di conferma.' },
  genitore: { tone: '#1b4baa', text: 'Domanda registrata. Abbiamo scritto al genitore: quando conferma dalla sua email potrai versare la quota.' },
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
  const active = area.status === 'admitted';
  const extras = await getMemberExtras(token);
  const loggedIn = !!readSession((await cookies()).get(SESSION_COOKIE)?.value);
  const notice = NOTICES[(await searchParams).esito ?? ''];
  const wallet = { apple: appleWalletReady(), google: googleWalletReady() };
  const sinceYear = extras.history.since ? new Date(extras.history.since).getFullYear() : null;
  const lede = active
    ? [sinceYear ? `Socio dal ${sinceYear}` : null, area.validYear ? `quota ${area.validYear} in regola` : 'quota da rinnovare'].filter(Boolean).join(' · ')
    : MEMBER_STATUS_LABELS[area.status];
  const qr = area.cardCode ? await QRCode.toDataURL(`${siteUrl()}/soci/tessera/${area.cardCode}`, { margin: 1, width: 360 }) : null;
  const codes = area.codes.filter((c) => c.active && !c.used && ['on_sale', 'published', 'live'].includes(c.editionStatus));

  return (
    <V3Page>
      <PageHero eyebrow="Area soci" title="Ciao" accent={`${area.firstName}.`} lede={lede} />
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
                {area.waitingGuardian ? (
                  <p>Prima serve la conferma del genitore: gli abbiamo scritto a {area.waitingGuardian}. Dopo potrai versare la quota con carta o in contanti.</p>
                ) : (
                  <p>La domanda passa al Consiglio Direttivo dopo il pagamento della quota. Puoi versarla in contanti alla segreteria oppure pagarla ora con carta.</p>
                )}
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
              <p className="muted" style={{ fontSize: 14 }}>Quote associative e acquisti fatti con {area.email}, anno per anno.</p>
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
              {extras.receipts.length ? (
                <div style={{ display: 'grid', gap: 16, marginTop: 12 }}>
                  {extras.receipts.map((y) => (
                    <div key={y.year}>
                      <p style={{ margin: '0 0 6px', display: 'flex', justifyContent: 'space-between', fontWeight: 700 }}>
                        <span>{y.year}</span>
                        <span className="muted" style={{ fontWeight: 600 }}>
                          {y.items.length} {y.items.length === 1 ? 'ricevuta' : 'ricevute'} · {formatMoney(y.totalCents)}
                        </span>
                      </p>
                      <ul style={{ margin: 0, paddingLeft: 0, listStyle: 'none', display: 'grid', gap: 6 }}>
                        {y.items.map((it) => (
                          <li key={it.id} style={{ display: 'flex', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap', borderTop: '1px solid var(--line, #e5e7eb)', paddingTop: 6 }}>
                            <span>
                              {it.label} · {formatDate(it.date, 'short')} · {formatMoney(it.totalCents)}
                            </span>
                            <a href={it.href} target="_blank" rel="noopener" style={{ fontWeight: 700, color: 'var(--blue)' }}>
                              {it.number ? `Ricevuta ${it.number}` : 'Ricevuta'}
                            </a>
                          </li>
                        ))}
                      </ul>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="muted">Nessuna ricevuta per ora.</p>
              )}
              {area.fees.some((f) => f.status !== 'paid') && (
                <p className="muted" style={{ fontSize: 14, marginTop: 10 }}>
                  {area.fees
                    .filter((f) => f.status !== 'paid')
                    .map((f) => `Quota ${f.year}: ${FEE_STATUS_LABELS[f.status].toLowerCase()}${f.method ? ` (${FEE_METHOD_LABELS[f.method] ?? f.method})` : ''}`)
                    .join(' · ')}
                </p>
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

            {active && (
              <div className="vcard" id="bacheca">
                <h2 className="h3">Bacheca dei soci</h2>
                {extras.board.length ? (
                  <ul style={{ margin: '12px 0 0', paddingLeft: 0, listStyle: 'none', display: 'grid', gap: 14 }}>
                    {extras.board.map((b) => (
                      <li key={b.id} style={{ borderLeft: `4px solid ${b.kind === 'meeting' ? 'var(--gold, #d4a017)' : 'var(--blue)'}`, paddingLeft: 12 }}>
                        <p style={{ margin: 0, fontSize: 12.5, textTransform: 'uppercase', letterSpacing: '.06em', fontWeight: 700, color: 'var(--blue)' }}>
                          {BOARD_LABELS[b.kind]} · {formatDate(b.publishedAt, 'short')}
                        </p>
                        <p style={{ margin: '2px 0 0', fontWeight: 700 }}>{b.title}</p>
                        {b.meetingAt && (
                          <p style={{ margin: '2px 0 0' }}>
                            {fmtDateTime(b.meetingAt)}
                            {b.location ? ` · ${b.location}` : ''}
                          </p>
                        )}
                        {b.body && <p style={{ margin: '4px 0 0', whiteSpace: 'pre-line' }}>{b.body}</p>}
                        {b.hasFile && (
                          <a href={`/soci/${token}/bacheca/${b.id}`} target="_blank" rel="noopener" style={{ fontWeight: 700, color: 'var(--blue)', display: 'inline-block', marginTop: 4 }}>
                            Apri {b.fileName ?? 'il documento'}
                          </a>
                        )}
                        {b.kind === 'meeting' && (!b.meetingAt || new Date(b.meetingAt) > new Date()) && (
                          <>
                            <p style={{ margin: '6px 0 0', fontSize: 14, fontWeight: 600, color: b.vote?.canVote ? '#15803d' : '#b45309' }}>
                              {b.vote?.canVote ? '✓ Hai diritto di voto in questa assemblea.' : `Puoi partecipare, ma non votare: ${b.vote?.reason ?? ''}`}
                            </p>
                            <MeetingReply token={token} postId={b.id} initial={b.reply} canDelegate={!!b.vote?.canVote} />
                            {b.vote?.canVote && (
                              <a href={`/soci/${token}/delega/${b.id}`} target="_blank" rel="noopener" style={{ fontWeight: 700, color: 'var(--blue)', display: 'inline-block', marginTop: 6, fontSize: 14 }}>
                                Scarica il modulo di delega precompilato (PDF)
                              </a>
                            )}
                          </>
                        )}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="muted">Qui trovi avvisi, convocazioni delle assemblee, verbali, rendiconti e lo statuto.</p>
                )}
                <p style={{ margin: '12px 0 0' }}>
                  <a href="/documenti/statuto-pro-loco-gasperina.pdf" target="_blank" rel="noopener" style={{ fontWeight: 700, color: 'var(--blue)' }}>
                    Leggi lo statuto (PDF)
                  </a>
                </p>
              </div>
            )}

            {active && extras.volunteer.length > 0 && (
              <div className="vcard">
                <h2 className="h3">Dai una mano</h2>
                <p className="muted" style={{ fontSize: 14 }}>Dicci quando puoi esserci: il direttivo ti contatta per organizzare i turni.</p>
                <ul style={{ margin: '12px 0 0', paddingLeft: 0, listStyle: 'none', display: 'grid', gap: 16 }}>
                  {extras.volunteer.map((v) => (
                    <li key={v.editionId}>
                      <strong>{v.title}</strong>
                      {v.startsAt && <span className="muted"> · {formatDate(v.startsAt, 'short')}</span>}
                      {v.mine && <span style={{ marginLeft: 8, color: '#15803d', fontWeight: 700, fontSize: 14 }}>✓ disponibile</span>}
                      <VolunteerForm token={token} editionId={v.editionId} sessions={v.sessions} tasks={VOLUNTEER_TASKS} initial={v.mine} />
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {(extras.history.years.length > 0 || extras.history.events.length > 0) && (
              <div className="vcard">
                <h2 className="h3">La tua storia con noi</h2>
                {extras.history.years.length > 0 && (
                  <p>
                    Quote versate: <strong>{extras.history.years.join(', ')}</strong> ({extras.history.years.length} {extras.history.years.length === 1 ? 'anno' : 'anni'})
                  </p>
                )}
                {extras.history.events.length > 0 && (
                  <>
                    <p style={{ margin: '8px 0 4px', fontWeight: 600 }}>Eventi a cui hai partecipato</p>
                    <ul style={{ margin: 0, paddingLeft: 18 }}>
                      {extras.history.events.map((e) => (
                        <li key={e.title + e.date}>
                          {e.title} <span className="muted">· {formatDate(e.date, 'short')}</span>
                        </li>
                      ))}
                    </ul>
                  </>
                )}
              </div>
            )}

            {['awaiting_payment', 'applied', 'admitted'].includes(area.status) && (
              <div className="vcard">
                <h2 className="h3">I tuoi dati</h2>
                <p className="muted">
                  {area.firstName} {area.lastName} · {area.email}. Per cambiare nome, codice fiscale o email scrivi alla segreteria.
                </p>
                <ContactsForm token={token} initial={{ phone: area.phone, city: area.city, province: area.province ?? '', postalCode: area.postalCode ?? '', address: area.address, streetNumber: area.streetNumber ?? '' }} />
                <h3 className="h3" style={{ marginTop: 18, fontSize: 18 }}>Come vuoi essere avvisato</h3>
                <PrefsForm token={token} initial={extras.prefs} />
              </div>
            )}
          </div>

          <aside style={{ display: 'grid', gap: 18, position: 'sticky', top: 24 }}>
            {extras.family.length > 1 && (
              <nav className="vcard" aria-label="Soci della famiglia" style={{ padding: 12 }}>
                <p style={{ margin: '0 0 8px', fontSize: 13, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.06em' }}>Famiglia</p>
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  {extras.family.map((f) =>
                    f.current ? (
                      <span key={f.token} className="vbtn vbtn-gold" style={{ fontSize: 14 }} aria-current="page">
                        {f.name}
                      </span>
                    ) : (
                      <Link key={f.token} href={`/soci/${f.token}`} className="vbtn" style={{ fontSize: 14 }}>
                        {f.name}
                      </Link>
                    ),
                  )}
                </div>
              </nav>
            )}
            {qr ? (
              <>
                <div
                  style={{
                    position: 'relative',
                    overflow: 'hidden',
                    borderRadius: 22,
                    padding: '22px 22px 20px',
                    color: '#fff',
                    background: 'radial-gradient(120% 90% at 100% 0%, #2f5fd0 0%, #1b4baa 38%, #12307a 100%)',
                    boxShadow: '0 18px 40px -18px rgba(18,48,122,.65), inset 0 0 0 1px rgba(255,255,255,.08)',
                  }}
                >
                  <span aria-hidden style={{ position: 'absolute', right: -60, top: -60, width: 200, height: 200, borderRadius: '50%', border: '26px solid rgba(232,190,80,.22)' }} />
                  <span aria-hidden style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: 5, background: 'linear-gradient(90deg,#e8be50,#f6dc8c,#e8be50)' }} />
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10, position: 'relative' }}>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src="/wallet/logo.png" alt="" width={34} height={34} style={{ objectFit: 'contain' }} />
                    <div style={{ lineHeight: 1.15 }}>
                      <p style={{ margin: 0, fontWeight: 800, letterSpacing: '.02em' }}>Pro Loco Gasperina</p>
                      <p style={{ margin: 0, fontSize: 11.5, letterSpacing: '.14em', textTransform: 'uppercase', color: '#f6dc8c' }}>Tessera socio {area.validYear ?? ''}</p>
                    </div>
                  </div>
                  <p style={{ margin: '22px 0 0', fontSize: 24, fontWeight: 800, lineHeight: 1.1, position: 'relative' }}>
                    {area.firstName} {area.lastName}
                  </p>
                  <p style={{ margin: '4px 0 0', fontSize: 14, opacity: 0.85 }}>{area.memberType === 'sostenitore' ? 'Socio sostenitore' : 'Socio ordinario'}</p>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', marginTop: 18, gap: 12, position: 'relative' }}>
                    <dl style={{ margin: 0, display: 'grid', gridTemplateColumns: 'auto auto', columnGap: 14, rowGap: 6, fontSize: 13 }}>
                      <dt style={{ opacity: 0.7 }}>Tessera</dt>
                      <dd style={{ margin: 0, fontWeight: 800, fontVariantNumeric: 'tabular-nums' }}>{String(area.number).padStart(4, '0')}</dd>
                      <dt style={{ opacity: 0.7 }}>Valida fino al</dt>
                      <dd style={{ margin: 0, fontWeight: 800 }}>{area.validYear ? `31/12/${area.validYear}` : 'da rinnovare'}</dd>
                      {sinceYear && (
                        <>
                          <dt style={{ opacity: 0.7 }}>Socio dal</dt>
                          <dd style={{ margin: 0, fontWeight: 800 }}>{sinceYear}</dd>
                        </>
                      )}
                      {area.paperCardNumber && (
                        <>
                          <dt style={{ opacity: 0.7 }}>UNPLI</dt>
                          <dd style={{ margin: 0, fontWeight: 800 }}>{area.paperCardNumber}</dd>
                        </>
                      )}
                    </dl>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={qr} alt="QR della tessera" width={112} height={112} style={{ background: '#fff', borderRadius: 12, padding: 6, flex: 'none' }} />
                  </div>
                </div>
                {(wallet.apple || wallet.google) && (
                  <div style={{ display: 'grid', gap: 8 }}>
                    {wallet.apple && (
                      <a href={`/soci/${token}/wallet/apple`} className="vbtn" style={{ background: '#000', color: '#fff', borderColor: '#000', textAlign: 'center' }}>
                         Aggiungi a Apple Wallet
                      </a>
                    )}
                    {wallet.google && (
                      <a href={`/soci/${token}/wallet/google`} className="vbtn" style={{ background: '#1f1f1f', color: '#fff', borderColor: '#1f1f1f', textAlign: 'center' }}>
                        Salva su Google Wallet
                      </a>
                    )}
                  </div>
                )}
                <details className="vcard" style={{ padding: 12, fontSize: 14 }}>
                  <summary style={{ fontWeight: 700, cursor: 'pointer' }}>Tienila sulla schermata Home</summary>
                  <p style={{ margin: '8px 0 0' }}>
                    <strong>iPhone</strong>: tocca Condividi, poi “Aggiungi alla schermata Home”. <strong>Android</strong>: menu ⋮ di Chrome, poi “Aggiungi a schermata Home”. La tessera si apre con un tocco, anche all’ingresso degli eventi.
                  </p>
                </details>
              </>
            ) : (
              <div className="vcard">
                <h3 className="h3">Tessera digitale</h3>
                <p className="muted">Compare qui quando la domanda è accolta e hai il numero di socio.</p>
              </div>
            )}
            {area.status === 'admitted' && <WithdrawalButton token={token} requested={!!area.withdrawalRequestedAt} />}
            <p className="muted" style={{ fontSize: 13.5 }}>
              Questa pagina è personale: non condividere il link. Hai perso il link? Entra da <Link href="/soci">Area soci</Link> con il codice via email.
            </p>
            {loggedIn && <LogoutButton />}
          </aside>
        </div>
      </section>
    </V3Page>
  );
}
