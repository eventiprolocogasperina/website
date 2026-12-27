'use client';

import { Mail } from 'lucide-react';
import { useState } from 'react';
import { Input } from '@/components/ui';
import { cassaFetch } from '@/lib/cash/types';
import type { ApiFn } from './api';
import { BigButton } from './Keypad';

/**
 * "Ricevuta via email" dopo un contributo (invio facoltativo): il cliente detta l'indirizzo e riceve
 * il PDF della ricevuta. L'indirizzo non resta sul telefono né nell'ordine.
 */
export function ReceiptEmail({ api, orderId }: { api: ApiFn; orderId: string }) {
  const [open, setOpen] = useState(false);
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const valid = /^\S+@\S+\.\S+$/.test(email.trim());

  async function send() {
    setBusy(true);
    setMsg(null);
    try {
      const r = await cassaFetch<{ number: string }>(api(`sales/${orderId}/ricevuta`), { method: 'POST', body: JSON.stringify({ email: email.trim() }) });
      setMsg({ ok: true, text: `Ricevuta n. ${r.number} inviata.` });
      setEmail('');
    } catch (e) {
      setMsg({ ok: false, text: e instanceof Error ? e.message : 'Ricevuta non inviata. Riprova.' });
    } finally {
      setBusy(false);
    }
  }

  if (!open)
    return (
      <BigButton tone="secondary" className="mt-3" onClick={() => setOpen(true)}>
        <Mail size={20} aria-hidden /> Ricevuta via email
      </BigButton>
    );
  return (
    <div className="mt-3 flex w-full flex-col gap-2 text-left">
      {msg?.ok ? (
        <p role="status" className="rounded-xl bg-success-bg px-4 py-3 text-body">
          {msg.text}
        </p>
      ) : (
        <>
          <label className="text-label text-muted" htmlFor="receipt-email">
            Email del cliente
          </label>
          <Input id="receipt-email" type="email" inputMode="email" autoComplete="off" autoCapitalize="none" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="nome@esempio.it" />
          <BigButton tone="secondary" onClick={send} disabled={!valid || busy}>
            <Mail size={20} aria-hidden /> {busy ? 'Invio…' : 'Invia ricevuta'}
          </BigButton>
          {msg && (
            <p role="alert" className="text-body text-danger">
              {msg.text}
            </p>
          )}
        </>
      )}
    </div>
  );
}
