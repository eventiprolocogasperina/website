'use client';

import { FileText, Mail } from 'lucide-react';
import { useState } from 'react';
import { RecipientFields, recipientFormState } from '@/components/receipts/RecipientFields';
import { cassaFetch } from '@/lib/cash/types';
import { emptyRecipient } from '@/lib/receipts/receipt';
import type { ApiFn } from './api';
import { BigButton } from './Keypad';

/**
 * Ricevuta su richiesta dopo un contributo: il cliente detta i dati del destinatario e riceve il PDF
 * per email. Sul telefono non resta nulla: i dati vanno solo sulla ricevuta.
 */
export function ReceiptForm({ api, orderId }: { api: ApiFn; orderId: string }) {
  const [open, setOpen] = useState(false);
  const [recipient, setRecipient] = useState(emptyRecipient());
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const { errors, valid } = recipientFormState(recipient, tried);

  async function send() {
    setTried(true);
    if (!valid) return;
    setBusy(true);
    setMsg(null);
    try {
      const r = await cassaFetch<{ number: string }>(api(`sales/${orderId}/ricevuta`), { method: 'POST', body: JSON.stringify({ recipient }) });
      setMsg({ ok: true, text: `Ricevuta n. ${r.number} inviata a ${recipient.email}.` });
      setRecipient(emptyRecipient());
      setTried(false);
    } catch (e) {
      setMsg({ ok: false, text: e instanceof Error ? e.message : 'Ricevuta non inviata. Riprova.' });
    } finally {
      setBusy(false);
    }
  }

  if (!open)
    return (
      <BigButton tone="secondary" className="mt-3" onClick={() => setOpen(true)}>
        <FileText size={20} aria-hidden /> Ricevuta
      </BigButton>
    );
  if (msg?.ok)
    return (
      <p role="status" className="mt-3 w-full rounded-xl bg-success-bg px-4 py-3 text-body">
        {msg.text}
      </p>
    );
  return (
    <div className="mt-3 flex w-full flex-col gap-3 rounded-xl border border-border p-3">
      <p className="text-left text-label text-muted">Dati per la ricevuta, detti dal cliente</p>
      <RecipientFields value={recipient} onChange={setRecipient} errors={errors} />
      <BigButton tone="secondary" onClick={send} disabled={busy}>
        <Mail size={20} aria-hidden /> {busy ? 'Invio…' : 'Invia ricevuta'}
      </BigButton>
      {msg && (
        <p role="alert" className="text-body text-danger">
          {msg.text}
        </p>
      )}
    </div>
  );
}
