'use client';

import { useState } from 'react';
import { memberLinkAction } from '@/server/public/soci-actions';

export function AccessLinkForm() {
  const [email, setEmail] = useState('');
  const [state, setState] = useState<'idle' | 'busy' | 'sent'>('idle');
  const [error, setError] = useState('');

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setState('busy');
    const res = await memberLinkAction(email);
    if (!res.ok) {
      setState('idle');
      setError(res.error);
      return;
    }
    setState('sent');
  }

  if (state === 'sent')
    return (
      <p role="status" style={{ marginTop: 12 }}>
        Se <strong>{email}</strong> è l’email di un socio o di una domanda d’iscrizione, tra poco ricevi il link. Controlla anche lo spam.
      </p>
    );
  return (
    <form className="form" onSubmit={submit} noValidate style={{ marginTop: 12 }}>
      <label className="full">
        Email
        <input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" />
      </label>
      {error && (
        <p className="err full" role="alert">
          {error}
        </p>
      )}
      <div className="full actions">
        <button className="vbtn vbtn-gold" type="submit" disabled={state === 'busy'}>
          {state === 'busy' ? 'Invio…' : 'Mandami il link'}
        </button>
      </div>
    </form>
  );
}
