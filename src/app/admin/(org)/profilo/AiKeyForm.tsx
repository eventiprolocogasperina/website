'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Badge, Button, Field, Input, toast } from '@/components/ui';
import { deleteOwnAiKeyAction, setOwnAiKeyAction } from './actions';

/** La chiave si scrive qui e va solo al server: non torna mai nel browser, se ne vede solo la fine. */
export function AiKeyForm({ configured, hint, lastUsedAt, encryptionReady }: { configured: boolean; hint: string | null; lastUsedAt: string | null; encryptionReady: boolean }) {
  const router = useRouter();
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState(false);
  if (!encryptionReady) return <p className="text-body text-danger">Manca REFUND_ENCRYPTION_KEY sul server: senza, la chiave non si può salvare cifrata.</p>;
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        {configured ? <Badge tone="success">Chiave collegata: {hint}</Badge> : <Badge tone="warning">Nessuna chiave</Badge>}
        {lastUsedAt && <span className="text-caption text-fg-muted">Ultimo uso: {new Date(lastUsedAt).toLocaleString('it-IT')}</span>}
      </div>
      <form
        className="flex flex-wrap items-end gap-3"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          const res = await setOwnAiKeyAction(key);
          setBusy(false);
          if (!res.ok) return toast.error(res.error);
          setKey('');
          toast.success('Chiave provata e salvata.');
          router.refresh();
        }}
      >
        <Field label={configured ? 'Sostituisci la chiave' : 'Chiave API'} className="w-80">
          <Input type="password" autoComplete="off" spellCheck={false} placeholder="sk-ant-…" value={key} onChange={(e) => setKey(e.target.value)} />
        </Field>
        <Button type="submit" loading={busy} disabled={!key.startsWith('sk-ant-')}>
          Prova e salva
        </Button>
        {configured && (
          <Button
            variant="ghost"
            onClick={async () => {
              if (!window.confirm('Scollegare la chiave? Puoi revocarla anche dalla Console di Anthropic.')) return;
              const res = await deleteOwnAiKeyAction();
              if (!res.ok) return toast.error(res.error);
              toast.success('Chiave tolta.');
              router.refresh();
            }}
          >
            Togli
          </Button>
        )}
      </form>
    </div>
  );
}
