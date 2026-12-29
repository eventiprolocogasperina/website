'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { requestWithdrawalAction, updateContactsAction } from '@/server/public/soci-actions';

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
