'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { logoutMemberAction, replyMeetingAction, requestWithdrawalAction, saveVolunteerAction, updateContactsAction, updatePrefsAction } from '@/server/public/soci-actions';

type Contacts = { phone: string; city: string; province: string; postalCode: string; address: string; streetNumber: string };

export function ContactsForm({ token, initial }: { token: string; initial: Contacts }) {
  const router = useRouter();
  const [form, setForm] = useState(initial);
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const field = (k: keyof Contacts) => ({ value: form[k], onChange: (e: React.ChangeEvent<HTMLInputElement>) => setForm((f) => ({ ...f, [k]: e.target.value })) });

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    const res = await updateContactsAction(token, form);
    setBusy(false);
    setMsg(res.ok ? 'Dati salvati.' : res.error);
    if (res.ok) router.refresh();
  }

  return (
    <form className="form" onSubmit={submit} noValidate style={{ marginTop: 12 }}>
      <label>
        Telefono
        <input {...field('phone')} autoComplete="tel" />
      </label>
      <label>
        Comune
        <input {...field('city')} />
      </label>
      <label>
        Via / indirizzo
        <input {...field('address')} />
      </label>
      <label>
        N. civico
        <input {...field('streetNumber')} />
      </label>
      <label>
        CAP
        <input {...field('postalCode')} inputMode="numeric" />
      </label>
      <label>
        Provincia
        <input {...field('province')} />
      </label>
      {msg && (
        <p className="full" role="status">
          {msg}
        </p>
      )}
      <div className="full actions">
        <button className="vbtn" type="submit" disabled={busy}>
          {busy ? 'Salvataggio…' : 'Salva'}
        </button>
      </div>
    </form>
  );
}

export function WithdrawalButton({ token, requested }: { token: string; requested: boolean }) {
  const router = useRouter();
  const [done, setDone] = useState(requested);
  const [error, setError] = useState('');
  if (done) return <p className="muted" style={{ fontSize: 13.5 }}>Hai chiesto il recesso: la segreteria lo registrerà a breve.</p>;
  return (
    <div>
      <button
        type="button"
        className="vbtn"
        style={{ fontSize: 14 }}
        onClick={async () => {
          if (!window.confirm('Vuoi davvero chiedere di uscire dall’associazione?')) return;
          const res = await requestWithdrawalAction(token);
          if (!res.ok) return setError(res.error);
          setDone(true);
          router.refresh();
        }}
      >
        Chiedi il recesso
      </button>
      {error && <p role="alert">{error}</p>}
    </div>
  );
}

// ─── Seconda parte dell'area ──────────────────────────────────────────────────

export function MeetingReply({ token, postId, initial, canDelegate }: { token: string; postId: string; initial: { reply: string; delegateTo: string | null } | null; canDelegate: boolean }) {
  const router = useRouter();
  const [reply, setReply] = useState(initial?.reply ?? '');
  const [delegateTo, setDelegateTo] = useState(initial?.delegateTo ?? '');
  const [msg, setMsg] = useState('');
  async function save(r: string) {
    setReply(r);
    if (r === 'delegate' && delegateTo.trim().length < 3) return setMsg('Scrivi a chi dai la delega e salva.');
    const res = await replyMeetingAction(token, { postId, reply: r as 'present', delegateTo: r === 'delegate' ? delegateTo : null });
    setMsg(res.ok ? 'Risposta salvata, grazie.' : res.error);
    if (res.ok) router.refresh();
  }
  const opt = (v: string, label: string) => (
    <button type="button" className={reply === v ? 'vbtn vbtn-gold' : 'vbtn'} style={{ fontSize: 14 }} onClick={() => save(v)} aria-pressed={reply === v}>
      {label}
    </button>
  );
  return (
    <div style={{ marginTop: 10 }}>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        {opt('present', 'Ci sarò')}
        {canDelegate && opt('delegate', 'Do la delega')}
        {opt('absent', 'Non ci sarò')}
      </div>
      {reply === 'delegate' && (
        <div style={{ display: 'flex', gap: 8, marginTop: 8, flexWrap: 'wrap' }}>
          <input value={delegateTo} onChange={(e) => setDelegateTo(e.target.value)} placeholder="Nome e cognome del socio delegato" style={{ flex: '1 1 220px' }} />
          <span className="muted" style={{ flexBasis: '100%', fontSize: 13 }}>Il delegato dev’essere un socio e può avere una sola delega (art. 7.3). Porta all’assemblea il modulo firmato con la copia del tuo documento.</span>
          <button type="button" className="vbtn" style={{ fontSize: 14 }} onClick={() => save('delegate')}>
            Salva delega
          </button>
        </div>
      )}
      {msg && <p role="status" style={{ margin: '6px 0 0', fontSize: 14 }}>{msg}</p>}
    </div>
  );
}

type VolunteerProps = { token: string; editionId: string; sessions: Array<{ id: string; label: string }>; tasks: readonly string[]; initial: { sessionIds: string[]; tasks: string[]; note: string | null } | null };

export function VolunteerForm({ token, editionId, sessions, tasks, initial }: VolunteerProps) {
  const router = useRouter();
  const [open, setOpen] = useState(!!initial);
  const [days, setDays] = useState<string[]>(initial?.sessionIds ?? []);
  const [mine, setMine] = useState<string[]>(initial?.tasks ?? []);
  const [note, setNote] = useState(initial?.note ?? '');
  const [msg, setMsg] = useState('');
  const toggle = (list: string[], v: string) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);
  async function save(available: boolean) {
    const res = await saveVolunteerAction(token, { editionId, available, sessionIds: days, tasks: mine as never, note });
    setMsg(res.ok ? (available ? 'Disponibilità salvata, grazie!' : 'Disponibilità tolta.') : res.error);
    if (res.ok) {
      if (!available) setOpen(false);
      router.refresh();
    }
  }
  if (!open)
    return (
      <div>
        <button type="button" className="vbtn" style={{ fontSize: 14, marginTop: 8 }} onClick={() => setOpen(true)}>
          Mi rendo disponibile
        </button>
        {msg && <p role="status" style={{ margin: '6px 0 0', fontSize: 14 }}>{msg}</p>}
      </div>
    );
  const chip = (active: boolean, label: string, onClick: () => void) => (
    <button key={label} type="button" onClick={onClick} aria-pressed={active} style={{ padding: '6px 12px', borderRadius: 999, border: '1.5px solid var(--blue)', background: active ? 'var(--blue)' : '#fff', color: active ? '#fff' : 'var(--blue)', fontWeight: 600, fontSize: 14, cursor: 'pointer' }}>
      {label}
    </button>
  );
  return (
    <div style={{ display: 'grid', gap: 10, marginTop: 10 }}>
      {sessions.length > 0 && (
        <div>
          <p style={{ margin: '0 0 6px', fontWeight: 600, fontSize: 14 }}>Quali giorni?</p>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>{sessions.map((s) => chip(days.includes(s.id), s.label, () => setDays((d) => toggle(d, s.id))))}</div>
        </div>
      )}
      <div>
        <p style={{ margin: '0 0 6px', fontWeight: 600, fontSize: 14 }}>Cosa ti piacerebbe fare?</p>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>{tasks.map((t) => chip(mine.includes(t), t, () => setMine((d) => toggle(d, t))))}</div>
      </div>
      <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Note (orari, esigenze…)" maxLength={500} />
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <button type="button" className="vbtn vbtn-gold" style={{ fontSize: 14 }} onClick={() => save(true)}>
          Salva
        </button>
        {initial && (
          <button type="button" className="vbtn" style={{ fontSize: 14 }} onClick={() => save(false)}>
            Non sono più disponibile
          </button>
        )}
      </div>
      {msg && <p role="status" style={{ margin: 0, fontSize: 14 }}>{msg}</p>}
    </div>
  );
}

export function PrefsForm({ token, initial }: { token: string; initial: { notifyEmail: boolean; notifyWhatsapp: boolean } }) {
  const [prefs, setPrefs] = useState(initial);
  const [msg, setMsg] = useState('');
  async function change(k: keyof typeof prefs, v: boolean) {
    const next = { ...prefs, [k]: v };
    setPrefs(next);
    const res = await updatePrefsAction(token, next);
    setMsg(res.ok ? 'Preferenze salvate.' : res.error);
  }
  return (
    <div style={{ display: 'grid', gap: 8, marginTop: 10 }}>
      <label style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
        <input type="checkbox" checked={prefs.notifyEmail} onChange={(e) => change('notifyEmail', e.target.checked)} />
        Avvisi, convocazioni e novità per email
      </label>
      <label style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
        <input type="checkbox" checked={prefs.notifyWhatsapp} onChange={(e) => change('notifyWhatsapp', e.target.checked)} />
        Avvisi su WhatsApp al mio numero
      </label>
      {msg && <p role="status" style={{ margin: 0, fontSize: 14 }}>{msg}</p>}
    </div>
  );
}

export function LogoutButton() {
  const router = useRouter();
  return (
    <button
      type="button"
      onClick={async () => {
        await logoutMemberAction();
        router.push('/soci');
        router.refresh();
      }}
      style={{ background: 'none', border: 0, padding: 0, color: 'var(--blue)', fontWeight: 700, cursor: 'pointer', fontSize: 13.5 }}
    >
      Esci da questo dispositivo
    </button>
  );
}
