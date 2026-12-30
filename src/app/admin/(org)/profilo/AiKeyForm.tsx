'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Badge, Button, Field, Input, toast } from '@/components/ui';
import type { AiKeyStatus, AiProvider } from '@/server/domain/riunioni/ai';
import { deleteOwnAiKeyAction, setOwnAiKeyAction } from './actions';

const INFO: Record<AiProvider, { title: string; where: string; placeholder: string; note: string }> = {
  claude: { title: 'Claude (Anthropic)', where: 'platform.claude.com → API keys', placeholder: 'sk-ant-…', note: 'A pagamento con credito prepagato su Anthropic, separato dall’abbonamento a Claude.' },
  gemini: {
    title: 'Gemini (Google)',
    where: 'aistudio.google.com → Get API key',
    placeholder: 'Chiave di Google AI Studio',
    note: 'Ha una quota gratuita. Con la quota gratuita Google può usare i testi inviati e farli leggere a revisori: per i verbali con i nomi attiva la fatturazione sul progetto.',
  },
};

/** Le chiavi si scrivono qui e vanno solo al server: non tornano mai nel browser, se ne vede solo la fine. */
export function AiKeyForm({ status }: { status: AiKeyStatus }) {
  if (!status.encryptionReady) return <p className="text-body text-danger">Manca REFUND_ENCRYPTION_KEY sul server: senza, le chiavi non si possono salvare cifrate.</p>;
  return (
    <div className="space-y-6">
      {(['claude', 'gemini'] as const).map((p) => (
        <OneKey key={p} provider={p} {...status.keys[p]} />
      ))}
      <p className="text-caption text-fg-muted">Senza chiavi resta la “bozza semplice”: il sito compila il verbale dal modello con ordine del giorno, presenti e appunti, senza intelligenza artificiale.</p>
    </div>
  );
}

function OneKey({ provider, configured, hint, lastUsedAt }: { provider: AiProvider; configured: boolean; hint: string | null; lastUsedAt: string | null }) {
  const router = useRouter();
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState(false);
  const info = INFO[provider];
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-body font-semibold">{info.title}</span>
        {configured ? <Badge tone="success">Collegata: {hint}</Badge> : <Badge tone="neutral">Nessuna chiave</Badge>}
        {lastUsedAt && <span className="text-caption text-fg-muted">Ultimo uso: {new Date(lastUsedAt).toLocaleString('it-IT')}</span>}
      </div>
      <p className="text-caption text-fg-muted">
        Si crea su {info.where}. {info.note}
      </p>
      <form
        className="flex flex-wrap items-end gap-3"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          const res = await setOwnAiKeyAction(provider, key);
          setBusy(false);
          if (!res.ok) return toast.error(res.error);
          setKey('');
          toast.success('Chiave provata e salvata.');
          router.refresh();
        }}
      >
        <Field label={configured ? 'Sostituisci la chiave' : 'Chiave API'} className="w-80">
          <Input type="password" autoComplete="off" spellCheck={false} placeholder={info.placeholder} value={key} onChange={(e) => setKey(e.target.value)} />
        </Field>
        <Button type="submit" loading={busy} disabled={key.trim().length < 20}>
          Prova e salva
        </Button>
        {configured && (
          <Button
            variant="ghost"
            onClick={async () => {
              if (!window.confirm('Scollegare la chiave? Puoi revocarla anche dal sito del fornitore.')) return;
              const res = await deleteOwnAiKeyAction(provider);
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
