'use client';

import { FileText, Mail } from 'lucide-react';
import { useState } from 'react';
import { Button, Field, Input, Select, Textarea } from '@/components/ui';
import { formatMoney } from '@/lib/money';
import { RecipientFields, recipientFormState } from '@/components/receipts/RecipientFields';
import { recipientDisplayName, type ReceiptRecipient } from '@/lib/receipts/receipt';
import { changeDateAction, issueReceiptAction, requestRefundAction } from './actions';

/** Cambio data dal cliente (se il modulo Rinvio lo consente). */
export function ChangeDate({ token, options }: { token: string; options: Array<{ id: string; label: string }> }) {
  const [to, setTo] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  if (!options.length) return <p className="text-body text-muted">Non ci sono altre date disponibili.</p>;
  async function submit() {
    setBusy(true);
    const res = await changeDateAction(token, to);
    setBusy(false);
    setMsg(res.ok ? { ok: true, text: 'Data cambiata. Ti abbiamo mandato un’email con la conferma.' } : { ok: false, text: res.error });
  }
  return (
    <div className="flex flex-col gap-3">
      <Field label="Nuova data">
        <Select value={to} onValueChange={setTo} placeholder="Scegli la data" options={options.map((o) => ({ value: o.id, label: o.label }))} />
      </Field>
      {msg && (
        <p role={msg.ok ? 'status' : 'alert'} className={`text-body ${msg.ok ? 'text-success' : 'text-danger'}`}>
          {msg.text}
        </p>
      )}
      <div>
        <Button onClick={submit} disabled={!to} loading={busy}>
          Cambia data
        </Button>
      </div>
    </div>
  );
}

/** Richiesta di rimborso con IBAN (salvato cifrato dal server). */
export function RefundRequest({ token, code, amountCents }: { token: string; code: string; amountCents: number }) {
  const [f, setF] = useState({ reason: '', iban: '', holderName: '' });
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    const res = await requestRefundAction(token, { orderCode: code, ...f });
    setBusy(false);
    setMsg(res.ok ? { ok: true, text: `Richiesta inviata: ${formatMoney(res.data.amountCents)}. Ti scriviamo quando il bonifico parte.` } : { ok: false, text: res.error });
  }
  if (msg?.ok) return <p role="status" className="text-body text-success">{msg.text}</p>;
  return (
    <form onSubmit={submit} className="flex flex-col gap-3">
      <p className="text-body text-fg">Puoi chiedere il rimborso di {formatMoney(amountCents)} con bonifico.</p>
      <Field label="Intestatario del conto" required>
        <Input autoComplete="name" value={f.holderName} onChange={(e) => setF({ ...f, holderName: e.target.value })} maxLength={120} />
      </Field>
      <Field label="IBAN" required>
        <Input autoComplete="off" spellCheck={false} value={f.iban} onChange={(e) => setF({ ...f, iban: e.target.value })} maxLength={40} />
      </Field>
      <Field label="Motivo" required>
        <Textarea rows={2} value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })} maxLength={1000} />
      </Field>
      {msg && (
        <p role="alert" className="text-body text-danger">
          {msg.text}
        </p>
      )}
      <div>
        <Button type="submit" loading={busy} disabled={!f.iban || !f.holderName || f.reason.trim().length < 3}>
          Chiedi il rimborso
        </Button>
      </div>
    </form>
  );
}

/**
 * Ricevuta del contributo: prima i dati del destinatario (precompilati con quelli dell'ordine), poi
 * il PDF da scaricare o da ricevere per email. I dati si possono correggere.
 */
export function ReceiptPanel({ token, number, saved, draft, pillClassName }: { token: string; number: string; saved: ReceiptRecipient | null; draft: ReceiptRecipient; pillClassName: string }) {
  const [editing, setEditing] = useState(!saved);
  const [recipient, setRecipient] = useState(saved ?? draft);
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const { errors, valid } = recipientFormState(recipient, tried);
  const pdfUrl = `/i-miei-biglietti/${token}/ricevuta.pdf`;

  async function save(send: boolean) {
    setTried(true);
    if (!valid) return;
    setBusy(true);
    const res = await issueReceiptAction(token, recipient, send);
    setBusy(false);
    if (!res.ok) return setMsg({ ok: false, text: res.error });
    setEditing(false);
    setMsg(send ? { ok: true, text: `Ricevuta n. ${number} inviata a ${recipient.email}.` } : null);
  }

  if (editing)
    return (
      <div className="flex flex-col gap-4">
        <RecipientFields value={recipient} onChange={setRecipient} errors={errors} />
        {msg && !msg.ok && (
          <p role="alert" className="text-body text-danger">
            {msg.text}
          </p>
        )}
        <div className="flex flex-wrap gap-2">
          <Button onClick={() => save(false)} loading={busy}>
            Salva i dati
          </Button>
          {saved && (
            <Button variant="secondary" onClick={() => setEditing(false)}>
              Annulla
            </Button>
          )}
        </div>
      </div>
    );
  return (
    <div className="flex flex-col gap-3">
      <p className="text-pub-base text-fg">
        Intestata a <strong>{recipientDisplayName(recipient)}</strong> · {recipient.taxCode}
        <button type="button" className="ml-2 text-pub-sm font-bold text-primary underline-offset-4 hover:underline" onClick={() => setEditing(true)}>
          Modifica
        </button>
      </p>
      <div className="flex flex-wrap gap-2">
        <a href={pdfUrl} className={pillClassName}>
          <FileText size={18} aria-hidden /> Scarica la ricevuta
        </a>
        <button type="button" className={pillClassName} onClick={() => save(true)} disabled={busy || msg?.ok}>
          <Mail size={18} aria-hidden /> {busy ? 'Invio…' : 'Inviamela per email'}
        </button>
      </div>
      {msg && (
        <p role={msg.ok ? 'status' : 'alert'} className={`text-pub-sm ${msg.ok ? 'text-success' : 'text-danger'}`}>
          {msg.text}
        </p>
      )}
    </div>
  );
}
