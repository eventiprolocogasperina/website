'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { memberLinkAction, requestLoginCodeAction, verifyLoginCodeAction } from '@/server/public/soci-actions';

/** Accesso con codice di 6 cifre via email; in alternativa il link personale. */
export function LoginForm() {
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [remember, setRemember] = useState(true);
  const [step, setStep] = useState<'email' | 'code' | 'link'>('email');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function sendCode(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setBusy(true);
    const res = await requestLoginCodeAction(email);
    setBusy(false);
    if (!res.ok) return setError(res.error);
    setStep('code');
  }

  async function verify(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setBusy(true);
    const res = await verifyLoginCodeAction(email, code, remember);
    setBusy(false);
    if (!res.ok) return setError(res.error);
    router.push(res.data.token ? `/soci/${res.data.token}` : '/soci');
    router.refresh();
  }

  async function sendLink() {
    setError('');
    setBusy(true);
    const res = await memberLinkAction(email);
    setBusy(false);
    if (!res.ok) return setError(res.error);
    setStep('link');
  }

  if (step === 'link')
    return (
      <p role="status" style={{ marginTop: 12 }}>
        Se <strong>{email}</strong> è l’email di un socio, tra poco ricevi il link personale. Controlla anche lo spam.
      </p>
    );

  if (step === 'code')
    return (
      <form className="form" onSubmit={verify} noValidate style={{ marginTop: 12 }}>
        <p className="full" role="status" style={{ margin: 0 }}>
          Se <strong>{email}</strong> è l’email di un socio, ti abbiamo mandato un codice di 6 cifre. Vale 10 minuti.
        </p>
        <label className="full">
          Codice
          <input
            value={code}
            onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
            inputMode="numeric"
            autoComplete="one-time-code"
            autoFocus
            style={{ fontSize: 28, letterSpacing: '.4em', textAlign: 'center', fontWeight: 700 }}
          />
        </label>
        <label className="full" style={{ display: 'flex', gap: 8, alignItems: 'center', fontWeight: 500 }}>
          <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} style={{ width: 'auto' }} />
          Resta collegato su questo dispositivo per 30 giorni
        </label>
        {error && (
          <p className="err full" role="alert">
            {error}
          </p>
        )}
        <div className="full actions" style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'center' }}>
          <button className="vbtn vbtn-gold" type="submit" disabled={busy || code.length !== 6}>
            {busy ? 'Verifica…' : 'Entra'}
          </button>
          <button type="button" className="linkish" onClick={() => setStep('email')} style={{ background: 'none', border: 0, color: 'var(--blue)', fontWeight: 700, cursor: 'pointer' }}>
            Cambia email o chiedi un altro codice
          </button>
        </div>
      </form>
    );

  return (
    <form className="form" onSubmit={sendCode} noValidate style={{ marginTop: 12 }}>
      <label className="full">
        Email
        <input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" />
      </label>
      {error && (
        <p className="err full" role="alert">
          {error}
        </p>
      )}
      <div className="full actions" style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'center' }}>
        <button className="vbtn vbtn-gold" type="submit" disabled={busy}>
          {busy ? 'Invio…' : 'Mandami il codice'}
        </button>
        <button type="button" onClick={sendLink} disabled={busy || !email} style={{ background: 'none', border: 0, color: 'var(--blue)', fontWeight: 700, cursor: 'pointer' }}>
          Preferisco il link per email
        </button>
      </div>
    </form>
  );
}
