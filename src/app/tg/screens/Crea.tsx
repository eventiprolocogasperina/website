'use client';

import { Camera, ChevronLeft, Copy, Megaphone, Mic, Newspaper, NotebookPen, Receipt, Send, ShoppingCart, Square, TicketPercent } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { COST_PAYMENT_LABELS, COST_PAYMENT_METHODS } from '@/lib/costs';
import type { DiscountDraft } from '@/lib/discounts/quick';
import { formatMoney } from '@/lib/money';
import { SITE_NOTICE_TONE_LABELS, SITE_NOTICE_TONES } from '@/lib/public/site-notice';
import type { TgOptions, TgOrderCreated, TgOrderEdition, TgPerms } from '@/lib/telegram-app/types';
import { api, haptic, openExternal } from '../telegram';
import { fmtDay, fmtTime, Icon, Skeleton, useConfirmedAction, useToast } from '../ui';

type Form = 'ordine' | 'sconto' | 'notizia' | 'spesa' | 'avviso' | 'foto' | 'nota';

/** Crea: ordine (link di pagamento o pagato), codice sconto, notizia, spesa con lo scontrino, avviso in cima al sito, foto dell'evento, appunto per la riunione. */
export function Crea({ perms }: { perms: TgPerms }) {
  const [opts, setOpts] = useState<TgOptions | null>(null);
  const [form, setForm] = useState<Form | null>(null);
  const load = useCallback(() => api<TgOptions>('opzioni').then(setOpts).catch(() => setOpts(null)), []);
  useEffect(() => {
    load();
  }, [load]);

  if (!opts) return <Skeleton rows={4} />;
  const close = () => {
    setForm(null);
    load();
  };
  const tiles: Array<{ id: Form; show: boolean; title: string; sub: string; color: string; icon: React.ReactNode }> = [
    { id: 'ordine', show: opts.canCreateOrders || opts.orderEditions.length > 0, title: 'Nuovo ordine', sub: opts.orderEditions.length ? 'Link di pagamento o pagato' : 'Nessuna edizione in vendita', color: '#0f766e', icon: <ShoppingCart size={18} /> },
    { id: 'sconto', show: perms.catalog && opts.discountEditions.length > 0, title: 'Codice sconto', sub: 'Scritto a parole', color: '#7c3aed', icon: <TicketPercent size={18} /> },
    { id: 'notizia', show: perms.content, title: 'Notizia', sub: 'Con foto, sul sito', color: '#1b4baa', icon: <Newspaper size={18} /> },
    { id: 'spesa', show: perms.costs && (opts.costsGeneral || opts.costEditions.length > 0), title: 'Spesa', sub: 'Con la foto dello scontrino', color: '#1f9d55', icon: <Receipt size={18} /> },
    { id: 'avviso', show: perms.content, title: 'Avviso sul sito', sub: opts.notice ? 'Uno attivo ora' : 'In cima a ogni pagina', color: '#d97706', icon: <Megaphone size={18} /> },
    { id: 'foto', show: perms.photos && opts.photoEditions.length > 0, title: 'Foto dell’evento', sub: 'Nella galleria', color: '#db2777', icon: <Camera size={18} /> },
    { id: 'nota', show: !!opts.notes, title: 'Nota per la riunione', sub: opts.notes?.canTranscribe ? 'Scritta o a voce' : 'Da discutere', color: '#0891b2', icon: <NotebookPen size={18} /> },
  ];
  const visible = tiles.filter((t) => t.show);

  if (form) {
    const t = tiles.find((x) => x.id === form)!;
    return (
      <>
        <button type="button" className="tg-back" onClick={() => setForm(null)}>
          <ChevronLeft size={20} aria-hidden /> Crea
        </button>
        <div className="tg-top" style={{ padding: '0 4px 8px' }}>
          <h1>{t.title}</h1>
        </div>
        {form === 'ordine' &&
          (opts.orderEditions.length ? (
            <Ordine editions={opts.orderEditions} done={close} />
          ) : (
            <div className="tg-card tg-pad">
              <p style={{ margin: 0, color: 'var(--text)', fontWeight: 600 }}>Nessuna edizione accetta ordini in questo momento.</p>
              <p className="tg-hint" style={{ margin: '8px 0 0' }}>
                Un ordine si crea su un’edizione pubblicata, in vendita, esaurita o in corso, dove il tuo utente dell’admin può modificare gli ordini. Cambia lo stato dall’admin, nella pagina dell’edizione, poi riapri Crea.
              </p>
            </div>
          ))}
        {form === 'sconto' && <Sconto opts={opts} done={close} />}
        {form === 'notizia' && <Notizia done={close} />}
        {form === 'spesa' && <Spesa opts={opts} done={close} />}
        {form === 'avviso' && <Avviso opts={opts} done={close} />}
        {form === 'foto' && <Foto opts={opts} done={close} />}
        {form === 'nota' && <Nota opts={opts} done={close} />}
      </>
    );
  }

  return (
    <>
      <div className="tg-top" style={{ padding: '4px 4px 8px' }}>
        <h1>Crea</h1>
      </div>
      {visible.length === 0 ? (
        <p className="tg-hint">Il tuo utente dell’admin non può creare niente da qui.</p>
      ) : (
        <div className="tg-tiles">
          {visible.map((t) => (
            <button key={t.id} type="button" className="tg-tile" onClick={() => (haptic('tap'), setForm(t.id))}>
              <Icon color={t.color}>{t.icon}</Icon>
              <b>{t.title}</b>
              <small>{t.sub}</small>
            </button>
          ))}
        </div>
      )}
    </>
  );
}

// ─── Campi ────────────────────────────────────────────────────────────────────

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="tg-field">
      <span>{label}</span>
      {children}
    </label>
  );
}

function EditionSelect({ value, onChange, options, general }: { value: string; onChange: (v: string) => void; options: TgOptions['discountEditions']; general?: string }) {
  return (
    <select className="tg-select" value={value} onChange={(e) => onChange(e.target.value)}>
      {general !== undefined && <option value="">{general}</option>}
      {options.map((e) => (
        <option key={e.slug} value={e.slug}>
          {e.title}
        </option>
      ))}
    </select>
  );
}

const todayKey = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Rome' }).format(new Date());

// ─── Nuovo ordine ─────────────────────────────────────────────────────────────

type OrderMode = 'paylink' | 'cash' | 'card_pos' | 'bank_transfer';
const PAID_LABELS: Record<Exclude<OrderMode, 'paylink'>, string> = { cash: 'in contanti', card_pos: 'con il POS', bank_transfer: 'con bonifico' };
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const firstOpen = (e: TgOrderEdition) => e.sessions.find((s) => s.status === 'open' && s.remaining !== 0)?.id ?? e.sessions[0]?.id ?? '';

/** Nuovo ordine come in admin › Ordini: link di pagamento per email, o già pagato. I prezzi li ricalcola il server. */
function Ordine({ editions, done }: { editions: TgOrderEdition[]; done: () => void }) {
  const [slug, setSlug] = useState(editions[0].slug);
  const ed = editions.find((e) => e.slug === slug) ?? editions[0];
  const [mode, setMode] = useState<OrderMode>(ed.paylink ? 'paylink' : 'cash');
  const [qty, setQty] = useState<Record<string, number>>({});
  const [sessionId, setSessionId] = useState(firstOpen(ed));
  const [customer, setCustomer] = useState({ name: '', email: '', phone: '' });
  const [discountCode, setDiscountCode] = useState('');
  const [note, setNote] = useState('');
  const [sendTickets, setSendTickets] = useState(true);
  const [key, setKey] = useState(() => crypto.randomUUID());
  const [result, setResult] = useState<TgOrderCreated | null>(null);
  const [run, busy] = useConfirmedAction();
  const toast = useToast();

  const pickEdition = (next: string) => {
    const e = editions.find((x) => x.slug === next)!;
    setSlug(next);
    setQty({});
    setSessionId(firstOpen(e));
    if (!e.paylink && mode === 'paylink') setMode('cash');
  };
  const products = ed.products.filter((p) => mode !== 'paylink' || p.paylink);
  const lines = products.filter((p) => (qty[p.id] ?? 0) > 0);
  const needsSession = lines.some((p) => p.requiresSession);
  const estimate = lines.reduce((sum, p) => sum + p.priceCents * qty[p.id], 0);
  const email = customer.email.trim();
  const emailOk = EMAIL_RE.test(email);
  const ready = lines.length > 0 && (!needsSession || !!sessionId) && (mode === 'paylink' ? emailOk && customer.name.trim().length >= 2 : !email || emailOk);
  const session = ed.sessions.find((s) => s.id === sessionId);
  const change = (id: string, d: number) => setQty((q) => ({ ...q, [id]: Math.max(0, Math.min(50, (q[id] ?? 0) + d)) }));
  const clear = () => {
    setResult(null);
    setQty({});
    setCustomer({ name: '', email: '', phone: '' });
    setNote('');
    setDiscountCode('');
  };

  const submit = () => {
    const what = lines.map((p) => `${qty[p.id]}× ${p.name}`).join(', ');
    const how = mode === 'paylink' ? `mandare il link di pagamento a ${email}` : `registrarlo come pagato ${PAID_LABELS[mode]}`;
    run(
      'ordine',
      `${what}${needsSession && session ? ` · ${session.label}` : ''}. Totale indicativo ${formatMoney(estimate)}: ${how}?`,
      () =>
        api<TgOrderCreated>('ordine', {
          json: {
            editionId: ed.id,
            sessionId: needsSession ? sessionId : null,
            lines: lines.map((p) => ({ productId: p.id, quantity: qty[p.id] })),
            customer: email ? { name: customer.name.trim(), email, phone: customer.phone.trim() } : null,
            discountCode: discountCode.trim() || null,
            note: note.trim() || null,
            mode,
            sendTickets: mode !== 'paylink' && ed.canSendTickets && !!email && sendTickets,
            idempotencyKey: key,
          },
        }),
      (r) => `Ordine ${r.code} creato`,
    ).then((r) => {
      if (!r) return;
      setResult(r);
      setKey(crypto.randomUUID());
    });
  };

  if (result) {
    const link = result.payUrl;
    const copy = async () => {
      try {
        await navigator.clipboard.writeText(link!);
        toast('Link copiato');
      } catch {
        toast('Non riesco a copiare: tieni premuto sul link.', true);
      }
    };
    const outcome = link
      ? result.emailSent
        ? `Email con il link mandata a ${email}.`
        : 'L’email non è partita: manda tu il link qui sotto.'
      : result.emailSent
        ? `Biglietti mandati a ${email}.`
        : result.emailSent === false
          ? 'I biglietti non sono partiti: rimandali da Cerca o dall’admin.'
          : 'Nessuna email mandata.';
    return (
      <>
        <div className="tg-card tg-pad">
          <div className="tg-hint">Ordine</div>
          <div style={{ fontSize: 24, fontWeight: 700 }}>{result.code}</div>
          <div style={{ marginTop: 4 }}>
            {formatMoney(result.totalCents)} · {result.status === 'paid' ? 'pagato' : result.status === 'pending' ? 'in attesa del pagamento' : result.status}
          </div>
          <div className="tg-hint" style={{ marginTop: 8 }}>
            {outcome}
          </div>
          {link && (
            <>
              <div className="tg-input" style={{ marginTop: 10, fontSize: 13, overflowWrap: 'anywhere', userSelect: 'all' }}>
                {link}
              </div>
              <div className="tg-btns" style={{ marginTop: 10 }}>
                <button type="button" className="tg-btn sec" onClick={copy}>
                  <Copy size={16} aria-hidden /> Copia
                </button>
                <button type="button" className="tg-btn sec" onClick={() => openExternal(`https://t.me/share/url?url=${encodeURIComponent(link)}&text=${encodeURIComponent(`Link per pagare l’ordine ${result.code}`)}`)}>
                  <Send size={16} aria-hidden /> Inoltra
                </button>
              </div>
            </>
          )}
        </div>
        <button type="button" className="tg-btn big" style={{ marginTop: 12 }} onClick={clear}>
          Un altro ordine
        </button>
        <button type="button" className="tg-btn sec big" style={{ marginTop: 8 }} onClick={done}>
          Fatto
        </button>
      </>
    );
  }

  return (
    <>
      <div className="tg-card">
        {editions.length > 1 && (
          <Field label="Edizione">
            <select className="tg-select" value={slug} onChange={(e) => pickEdition(e.target.value)}>
              {editions.map((e) => (
                <option key={e.slug} value={e.slug}>
                  {e.title}
                </option>
              ))}
            </select>
          </Field>
        )}
        <div className="tg-field">
          <span>Come paga</span>
          <div className="tg-seg" role="group" aria-label="Come paga">
            {ed.paylink && (
              <button type="button" aria-pressed={mode === 'paylink'} onClick={() => setMode('paylink')}>
                Manda il link
              </button>
            )}
            {(Object.keys(PAID_LABELS) as Array<keyof typeof PAID_LABELS>).map((m) => (
              <button key={m} type="button" aria-pressed={mode === m} onClick={() => setMode(m)}>
                Pagato {PAID_LABELS[m]}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="tg-card" style={{ marginTop: 10 }}>
        {products.length === 0 && <div className="tg-pad tg-hint">Nessun prodotto vendibile {mode === 'paylink' ? 'con il link di pagamento' : 'dall’admin'}.</div>}
        {products.map((p) => (
          <div key={p.id} className="tg-row">
            <div className="tg-grow">
              <div className="tg-title">{p.name}</div>
              <div className="tg-hint">{formatMoney(p.priceCents)}</div>
            </div>
            <div className="tg-qty">
              <button type="button" onClick={() => change(p.id, -1)} disabled={!qty[p.id]} aria-label={`Meno ${p.name}`}>
                −
              </button>
              <b>{qty[p.id] ?? 0}</b>
              <button type="button" onClick={() => (haptic('tap'), change(p.id, 1))} aria-label={`Più ${p.name}`}>
                +
              </button>
            </div>
          </div>
        ))}
      </div>

      {needsSession && ed.sessions.length > 0 && (
        <div className="tg-card" style={{ marginTop: 10 }}>
          <Field label="Data">
            <select className="tg-select" value={sessionId} onChange={(e) => setSessionId(e.target.value)}>
              {ed.sessions.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.label}
                  {s.remaining !== null ? ` · liberi ${s.remaining}` : ''}
                  {s.status !== 'open' ? ' · chiusa' : ''}
                </option>
              ))}
            </select>
          </Field>
        </div>
      )}

      <div className="tg-card" style={{ marginTop: 10 }}>
        <Field label={mode === 'paylink' ? 'Nome e cognome' : 'Nome e cognome (facoltativo)'}>
          <input className="tg-input" value={customer.name} onChange={(e) => setCustomer({ ...customer, name: e.target.value })} maxLength={120} autoComplete="off" />
        </Field>
        <Field label={mode === 'paylink' ? 'Email (riceve il link)' : 'Email (facoltativa)'}>
          <input className="tg-input" type="email" inputMode="email" value={customer.email} onChange={(e) => setCustomer({ ...customer, email: e.target.value })} maxLength={200} autoComplete="off" />
        </Field>
        <Field label="Telefono (facoltativo)">
          <input className="tg-input" type="tel" inputMode="tel" value={customer.phone} onChange={(e) => setCustomer({ ...customer, phone: e.target.value })} maxLength={30} autoComplete="off" />
        </Field>
        {mode !== 'paylink' && ed.canSendTickets && emailOk && (
          <label className="tg-field tg-check">
            <input type="checkbox" checked={sendTickets} onChange={(e) => setSendTickets(e.target.checked)} />
            <span style={{ margin: 0, fontSize: 15, color: 'var(--text)' }}>Manda i biglietti per email</span>
          </label>
        )}
      </div>

      <div className="tg-card" style={{ marginTop: 10 }}>
        <Field label="Codice sconto (facoltativo)">
          <input className="tg-input" value={discountCode} onChange={(e) => setDiscountCode(e.target.value.toUpperCase())} maxLength={40} autoCapitalize="characters" />
        </Field>
        <Field label="Nota interna (facoltativa)">
          <input className="tg-input" value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} />
        </Field>
      </div>

      <p className="tg-hint" style={{ margin: '8px 4px' }}>
        {mode === 'paylink' ? 'Il cliente riceve un’email con il link per pagare con la carta. I posti restano bloccati fino alla scadenza del link.' : 'L’incasso finisce negli ordini dell’admin, non nel turno di una cassa.'} Prezzi e sconto li ricalcola il sito.
      </p>
      <button type="button" className="tg-btn big" disabled={busy !== null || !ready} onClick={submit}>
        {busy ? 'Creo…' : mode === 'paylink' ? `Invia il link · ${formatMoney(estimate)}` : `Registra pagato · ${formatMoney(estimate)}`}
      </button>
    </>
  );
}

// ─── Sconto ───────────────────────────────────────────────────────────────────

function Sconto({ opts, done }: { opts: TgOptions; done: () => void }) {
  const [text, setText] = useState('');
  const [edition, setEdition] = useState('');
  const [draft, setDraft] = useState<DiscountDraft | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [run, busy] = useConfirmedAction();

  const preview = async () => {
    setError(null);
    setDraft(null);
    try {
      const r = await api<DiscountDraft | { error: string }>('sconto-anteprima', { json: { text, edition: edition || null } });
      if ('error' in r) setError(r.error);
      else setDraft(r);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Errore');
    }
  };

  const value = draft ? (draft.kind === 'percent' ? `${draft.value}%` : formatMoney(draft.value)) : '';
  return (
    <>
      <div className="tg-card">
        <Field label="Scrivi lo sconto a parole">
          <textarea className="tg-textarea" value={text} onChange={(e) => (setText(e.target.value), setDraft(null))} placeholder="10% natale fino al 6/1, max 50 usi" maxLength={300} />
        </Field>
        <Field label="Edizione">
          <EditionSelect value={edition} onChange={(v) => (setEdition(v), setDraft(null))} options={opts.discountEditions} general="Quella scritta nel testo" />
        </Field>
      </div>
      <p className="tg-hint" style={{ margin: '8px 4px' }}>
        Esempi: “5 euro SPONSORBAR una volta”, “20% zuccaland dal 1/10 al 15/10”. Se non scrivi il codice lo invento io.
      </p>
      {error && <p className="tg-urgent" style={{ margin: '8px 4px' }}>{error}</p>}
      {!draft ? (
        <button type="button" className="tg-btn big" disabled={text.trim().length < 2} onClick={preview}>
          Controlla
        </button>
      ) : (
        <>
          <div className="tg-card tg-pad">
            <div style={{ fontSize: 24, fontWeight: 800, letterSpacing: '0.02em' }}>{draft.code}</div>
            <div className="tg-hint">{draft.generated ? 'codice inventato: puoi scriverne uno tu nel testo' : 'codice scelto da te'}</div>
            <ul style={{ margin: '10px 0 0', paddingLeft: 18 }}>
              <li>
                <b>{value}</b> di sconto su {draft.edition.title}
              </li>
              <li>{draft.maxUses ? `al massimo ${draft.maxUses} ${draft.maxUses === 1 ? 'uso' : 'usi'}` : 'utilizzi senza limite'}</li>
              <li>{draft.validFrom || draft.validUntil ? `valido ${draft.validFrom ? `dal ${fmtDay(draft.validFrom)} ` : ''}${draft.validUntil ? `fino al ${fmtDay(draft.validUntil)}` : ''}` : 'valido da subito, senza scadenza'}</li>
              <li>su tutti i prodotti dell’edizione</li>
            </ul>
          </div>
          <button
            type="button"
            className="tg-btn big"
            style={{ marginTop: 10 }}
            disabled={busy !== null}
            onClick={() =>
              run('sconto', null, () => api<{ code: string }>('sconto', { json: { edition: draft.edition.slug, code: draft.code, kind: draft.kind, value: draft.value, maxUses: draft.maxUses, validFrom: draft.validFrom, validUntil: draft.validUntil } }), (r) => `Codice ${r.code} creato`).then((r) => r && done())
            }
          >
            Crea il codice {draft.code}
          </button>
        </>
      )}
    </>
  );
}

// ─── Notizia ──────────────────────────────────────────────────────────────────

function PhotoPicker({ files, onChange, multiple, label, accept = 'image/*' }: { files: File[]; onChange: (f: File[]) => void; multiple?: boolean; label: string; accept?: string }) {
  const [urls, setUrls] = useState<string[]>([]);
  useEffect(() => {
    const u = files.filter((f) => f.type.startsWith('image/')).map((f) => URL.createObjectURL(f));
    setUrls(u);
    return () => u.forEach((x) => URL.revokeObjectURL(x));
  }, [files]);
  return (
    <>
      <label className="tg-field" style={{ cursor: 'pointer' }}>
        <span>{label}</span>
        <span style={{ color: 'var(--link)', fontSize: 16 }}>{files.length ? `${files.length} ${files.length === 1 ? 'file scelto' : 'file scelti'} · cambia` : multiple ? 'Scegli o scatta le foto' : 'Scegli o scatta'}</span>
        <input type="file" accept={accept} multiple={multiple} hidden onChange={(e) => onChange(Array.from(e.target.files ?? []))} />
      </label>
      {urls.length > 0 && (
        <div className="tg-photos">
          {urls.map((u) => (
            // eslint-disable-next-line @next/next/no-img-element
            <img key={u} src={u} alt="" />
          ))}
        </div>
      )}
    </>
  );
}

function Notizia({ done }: { done: () => void }) {
  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [featured, setFeatured] = useState(false);
  const [photo, setPhoto] = useState<File[]>([]);
  const [run, busy] = useConfirmedAction();
  const submit = () => {
    const f = new FormData();
    f.set('title', title);
    f.set('content', content);
    f.set('featured', featured ? '1' : '0');
    if (photo[0]) f.set('photo', photo[0]);
    run('notizia', `Pubblicare subito “${title.trim()}” sul sito${featured ? ', in evidenza' : ''}?`, () => api<{ url: string }>('notizia', { form: f }), 'Notizia pubblicata').then((r) => r && done());
  };
  return (
    <>
      <div className="tg-card">
        <Field label="Titolo">
          <input className="tg-input" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} placeholder="Zuccaland 2027: le date" />
        </Field>
        <Field label="Testo">
          <textarea className="tg-textarea" style={{ minHeight: 140 }} value={content} onChange={(e) => setContent(e.target.value)} maxLength={10000} />
        </Field>
        <PhotoPicker label="Foto di copertina (facoltativa)" files={photo} onChange={setPhoto} />
        <label className="tg-field" style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <input type="checkbox" checked={featured} onChange={(e) => setFeatured(e.target.checked)} />
          <span style={{ margin: 0, fontSize: 15, color: 'var(--text)' }}>In evidenza in home</span>
        </label>
      </div>
      <p className="tg-hint" style={{ margin: '8px 4px' }}>
        Per modificarla o toglierla dopo: admin › Sito › Notizie.
      </p>
      <button type="button" className="tg-btn big" disabled={busy !== null || title.trim().length < 3 || content.trim().length < 10} onClick={submit}>
        {busy ? 'Pubblico…' : 'Pubblica'}
      </button>
    </>
  );
}

// ─── Spesa ────────────────────────────────────────────────────────────────────

function Spesa({ opts, done }: { opts: TgOptions; done: () => void }) {
  const [edition, setEdition] = useState(opts.costsGeneral ? '' : (opts.costEditions[0]?.slug ?? ''));
  const [amount, setAmount] = useState('');
  const [description, setDescription] = useState('');
  const [supplier, setSupplier] = useState('');
  const [category, setCategory] = useState(opts.costCategories[0]);
  const [spentOn, setSpentOn] = useState(todayKey());
  const [method, setMethod] = useState<(typeof COST_PAYMENT_METHODS)[number]>('cash');
  const [paid, setPaid] = useState(true);
  const [receipt, setReceipt] = useState<File[]>([]);
  const [run, busy] = useConfirmedAction();
  const valid = /^\d{1,7}([.,]\d{1,2})?$/.test(amount.trim()) && Number(amount.replace(',', '.')) > 0 && description.trim().length > 0;
  const euro = valid ? formatMoney(Math.round(Number(amount.replace(',', '.')) * 100)) : '';
  const submit = () => {
    const f = new FormData();
    Object.entries({ edition, amount: amount.trim(), description, supplier, category, spentOn, paymentMethod: method, paid: paid ? '1' : '0' }).forEach(([k, v]) => f.set(k, v));
    if (receipt[0]) f.set('receipt', receipt[0]);
    const where = edition ? opts.costEditions.find((e) => e.slug === edition)?.title : 'spese generali';
    run('spesa', `Registrare ${euro} per “${description.trim()}” (${where})?`, () => api('spesa', { form: f }), `Spesa di ${euro} registrata`).then((r) => r && done());
  };
  return (
    <>
      <div className="tg-card">
        <Field label="Importo (€)">
          <input className="tg-input" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="12,50" style={{ fontSize: 24, fontWeight: 700 }} />
        </Field>
        <Field label="Cosa">
          <input className="tg-input" value={description} onChange={(e) => setDescription(e.target.value)} maxLength={300} placeholder="Ghiaccio per lo stand" />
        </Field>
        <Field label="Per">
          <EditionSelect value={edition} onChange={setEdition} options={opts.costEditions} general={opts.costsGeneral ? 'Spese generali dell’associazione' : undefined} />
        </Field>
        <Field label="Categoria">
          <select className="tg-select" value={category} onChange={(e) => setCategory(e.target.value)}>
            {opts.costCategories.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        </Field>
        <PhotoPicker label="Scontrino o fattura" files={receipt} onChange={setReceipt} accept="image/*,application/pdf" />
      </div>
      <div className="tg-card" style={{ marginTop: 10 }}>
        <Field label="Fornitore (facoltativo)">
          <input className="tg-input" value={supplier} onChange={(e) => setSupplier(e.target.value)} maxLength={200} />
        </Field>
        <Field label="Data">
          <input className="tg-input" type="date" value={spentOn} onChange={(e) => setSpentOn(e.target.value)} />
        </Field>
        <Field label="Pagata con">
          <select className="tg-select" value={method} onChange={(e) => setMethod(e.target.value as typeof method)}>
            {COST_PAYMENT_METHODS.map((m) => (
              <option key={m} value={m}>
                {COST_PAYMENT_LABELS[m]}
              </option>
            ))}
          </select>
        </Field>
        <label className="tg-field" style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <input type="checkbox" checked={paid} onChange={(e) => setPaid(e.target.checked)} />
          <span style={{ margin: 0, fontSize: 15, color: 'var(--text)' }}>Già pagata</span>
        </label>
      </div>
      <p className="tg-hint" style={{ margin: '8px 4px' }}>
        Lo scontrino resta privato: si apre solo dall’admin, in Costi.
      </p>
      <button type="button" className="tg-btn big" disabled={busy !== null || !valid} onClick={submit}>
        {busy ? 'Salvo…' : euro ? `Registra ${euro}` : 'Registra'}
      </button>
    </>
  );
}

// ─── Avviso sul sito ──────────────────────────────────────────────────────────

const DURATIONS = [
  { hours: 6, label: '6 ore' },
  { hours: 24, label: '1 giorno' },
  { hours: 48, label: '2 giorni' },
  { hours: 72, label: '3 giorni' },
  { hours: 168, label: '1 settimana' },
];

function Avviso({ opts, done }: { opts: TgOptions; done: () => void }) {
  const [text, setText] = useState('');
  const [href, setHref] = useState('');
  const [tone, setTone] = useState<(typeof SITE_NOTICE_TONES)[number]>('warning');
  const [hours, setHours] = useState(24);
  const [run, busy] = useConfirmedAction();
  const n = opts.notice;
  return (
    <>
      {n && (
        <>
          <div className="tg-card tg-pad">
            <div className="tg-hint">Ora sul sito, fino al {fmtDay(n.until)} alle {fmtTime(n.until)}</div>
            <div style={{ fontWeight: 600, margin: '4px 0 10px' }}>{n.text}</div>
            <button type="button" className="tg-btn danger" disabled={busy !== null} onClick={() => run('togli', 'Togliere l’avviso dal sito?', () => api('avviso', { json: { clear: true } }), 'Avviso tolto').then((r) => r && done())}>
              Togli l’avviso
            </button>
          </div>
          <p className="tg-hint" style={{ margin: '12px 4px 8px' }}>
            Pubblicandone uno nuovo, sostituisce questo.
          </p>
        </>
      )}
      <div className="tg-card">
        <Field label="Testo (una riga)">
          <textarea className="tg-textarea" style={{ minHeight: 64 }} value={text} onChange={(e) => setText(e.target.value)} maxLength={200} placeholder="Per la pioggia, Zuccaland è rinviato a domenica 18" />
        </Field>
        <Field label="Porta alla pagina (facoltativo)">
          <input className="tg-input" value={href} onChange={(e) => setHref(e.target.value)} placeholder="/zuccaland" autoCapitalize="off" />
        </Field>
        <Field label="Tipo">
          <select className="tg-select" value={tone} onChange={(e) => setTone(e.target.value as typeof tone)}>
            {SITE_NOTICE_TONES.map((t) => (
              <option key={t} value={t}>
                {SITE_NOTICE_TONE_LABELS[t]}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Resta per">
          <select className="tg-select" value={hours} onChange={(e) => setHours(Number(e.target.value))}>
            {DURATIONS.map((d) => (
              <option key={d.hours} value={d.hours}>
                {d.label}
              </option>
            ))}
          </select>
        </Field>
      </div>
      <p className="tg-hint" style={{ margin: '8px 4px' }}>
        Compare in cima a tutte le pagine pubbliche entro un minuto e sparisce da solo alla scadenza.
      </p>
      <button
        type="button"
        className="tg-btn big"
        disabled={busy !== null || text.trim().length < 3}
        onClick={() => run('avviso', `Pubblicare l’avviso sul sito per ${DURATIONS.find((d) => d.hours === hours)?.label}?`, () => api('avviso', { json: { text, href: href.trim() || null, tone, hours } }), 'Avviso pubblicato').then((r) => r && done())}
      >
        Pubblica l’avviso
      </button>
    </>
  );
}

// ─── Foto dell'evento ─────────────────────────────────────────────────────────

function Foto({ opts, done }: { opts: TgOptions; done: () => void }) {
  const [edition, setEdition] = useState(opts.photoEditions[0]?.slug ?? '');
  const [files, setFiles] = useState<File[]>([]);
  const [run, busy] = useConfirmedAction();
  const toast = useToast();
  const choose = (f: File[]) => {
    if (f.length > 10) toast('Al massimo 10 foto per volta: tengo le prime 10.', true);
    setFiles(f.slice(0, 10));
  };
  const submit = () => {
    const f = new FormData();
    f.set('edition', edition);
    files.forEach((x) => f.append('photos', x));
    const title = opts.photoEditions.find((e) => e.slug === edition)?.title ?? edition;
    run('foto', `Pubblicare ${files.length} ${files.length === 1 ? 'foto' : 'foto'} nella galleria di ${title}?`, () => api<{ added: number }>('foto', { form: f }), (r) => `${r.added} foto aggiunte`).then((r) => r && done());
  };
  return (
    <>
      <div className="tg-card">
        <Field label="Edizione">
          <EditionSelect value={edition} onChange={setEdition} options={opts.photoEditions} />
        </Field>
        <PhotoPicker label="Foto (fino a 10 per volta)" files={files} onChange={choose} multiple />
      </div>
      <p className="tg-hint" style={{ margin: '8px 4px' }}>
        Vanno nella galleria del sito con la categoria “{edition}”: compaiono nei blocchi “Grazie e ricordi” e “Community” che la usano. Si tolgono da admin › Sito › Galleria.
      </p>
      <button type="button" className="tg-btn big" disabled={busy !== null || !files.length || !edition} onClick={submit}>
        {busy ? 'Carico…' : files.length ? `Pubblica ${files.length} foto` : 'Pubblica'}
      </button>
    </>
  );
}

// ─── Nota per la riunione ─────────────────────────────────────────────────────

function Nota({ opts, done }: { opts: TgOptions; done: () => void }) {
  const [text, setText] = useState('');
  const [run, busy] = useConfirmedAction();
  const notes = opts.notes!;
  const where = notes.nextMeeting ? `nelle cose da discutere di “${notes.nextMeeting.title}” (${fmtDay(notes.nextMeeting.startsAt)})` : 'tra gli appunti in attesa: entrano nella prossima riunione che crei';
  return (
    <>
      <div className="tg-card">
        <Field label="Cosa discutere">
          <textarea className="tg-textarea" style={{ minHeight: 120 }} value={text} onChange={(e) => setText(e.target.value)} maxLength={1000} placeholder="Comprare un secondo gazebo per la cassa" />
        </Field>
      </div>
      {notes.canTranscribe ? <Recorder onText={(t) => setText((old) => (old.trim() ? `${old.trim()} ${t}` : t))} /> : <p className="tg-hint" style={{ margin: '8px 4px' }}>Per dettare usa il microfono della tastiera del telefono. Con la tua chiave di Gemini nel Profilo dell’admin compare anche il tasto per registrare.</p>}
      <p className="tg-hint" style={{ margin: '8px 4px' }}>
        Finisce {where}.{notes.waiting > 0 ? ` In attesa ce ne sono già ${notes.waiting}.` : ''}
      </p>
      <button type="button" className="tg-btn big" disabled={busy !== null || text.trim().length < 3} onClick={() => run('nota', null, () => api<{ meeting: { title: string } | null }>('nota', { json: { text } }), (r) => (r.meeting ? `Aggiunta a ${r.meeting.title}` : 'Appunto salvato')).then((r) => r && done())}>
        Salva l’appunto
      </button>
    </>
  );
}

/** Registra dal microfono (fino a 2 minuti); Gemini, con la chiave personale, trascrive. */
function Recorder({ onText }: { onText: (t: string) => void }) {
  const [state, setState] = useState<'idle' | 'rec' | 'sending'>('idle');
  const [seconds, setSeconds] = useState(0);
  const rec = useRef<MediaRecorder | null>(null);
  const toast = useToast();

  useEffect(() => {
    if (state !== 'rec') return;
    const t = setInterval(() => setSeconds((s) => (s >= 119 ? (rec.current?.stop(), s) : s + 1)), 1000);
    return () => clearInterval(t);
  }, [state]);

  const start = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const type = ['audio/webm', 'audio/mp4', 'audio/ogg'].find((t) => MediaRecorder.isTypeSupported?.(t)) ?? '';
      const r = new MediaRecorder(stream, type ? { mimeType: type } : undefined);
      const chunks: Blob[] = [];
      r.ondataavailable = (e) => e.data.size && chunks.push(e.data);
      r.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        setState('sending');
        try {
          const blob = new Blob(chunks, { type: r.mimeType || type || 'audio/webm' });
          const f = new FormData();
          f.set('audio', new File([blob], 'nota', { type: blob.type }));
          const { text } = await api<{ text: string }>('trascrivi', { form: f });
          onText(text);
          haptic('success');
        } catch (e) {
          toast(e instanceof Error ? e.message : 'Trascrizione non riuscita.', true);
        } finally {
          setState('idle');
        }
      };
      rec.current = r;
      setSeconds(0);
      r.start();
      setState('rec');
      haptic('tap');
    } catch {
      toast('Il microfono non è disponibile: usa il microfono della tastiera.', true);
    }
  };

  return (
    <div className="tg-card tg-pad" style={{ marginTop: 10, display: 'flex', alignItems: 'center', gap: 14 }}>
      <button type="button" className={`tg-rec${state === 'rec' ? ' on' : ''}`} disabled={state === 'sending'} onClick={() => (state === 'rec' ? rec.current?.stop() : start())} aria-label={state === 'rec' ? 'Ferma la registrazione' : 'Registra una nota a voce'}>
        {state === 'rec' ? <Square size={22} aria-hidden /> : <Mic size={26} aria-hidden />}
      </button>
      <div className="tg-hint">{state === 'rec' ? `Registro… ${seconds}s (tocca per fermare)` : state === 'sending' ? 'Trascrivo con Gemini…' : 'Tocca e parla: il testo compare sopra, da rileggere prima di salvare.'}</div>
    </div>
  );
}
