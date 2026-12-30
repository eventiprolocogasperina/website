'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Badge, Button, Card, Field, Input, Textarea, toast } from '@/components/ui';
import { saveSettingsAction } from '../actions';

export function SettingsForm({ template, isDefault, defaultTemplate, boardElectedOn }: { template: string; isDefault: boolean; defaultTemplate: string; boardElectedOn: string }) {
  const router = useRouter();
  const [t, setT] = useState(template);
  const [elected, setElected] = useState(boardElectedOn);
  const [busy, setBusy] = useState(false);

  async function save() {
    setBusy(true);
    const res = await saveSettingsAction({ template: t, boardElectedOn: elected || null });
    setBusy(false);
    if (!res.ok) return toast.error(res.error);
    toast.success('Salvato.');
    router.refresh();
  }

  return (
    <div className="flex flex-col gap-4">
      <Card
        title="Modello di verbale"
        description="Le parti tra parentesi quadre sono da riempire. Incolla qui il vostro modello, se ne avete uno: Claude lo seguirà parola per parola dove è fisso."
        actions={isDefault ? <Badge tone="warning">Modello proposto, da confermare</Badge> : <Badge tone="success">Il vostro modello</Badge>}
      >
        <Textarea rows={24} value={t} onChange={(e) => setT(e.target.value)} className="font-mono" />
        {!isDefault && (
          <Button variant="ghost" size="sm" className="mt-2" onClick={() => setT(defaultTemplate)}>
            Torna al modello proposto
          </Button>
        )}
      </Card>
      <Card title="Mandato del Consiglio direttivo" description="Il Consiglio resta in carica 4 anni (art. 8.7). Il Presidente convoca l’assemblea per eleggere il nuovo almeno un mese prima della scadenza (art. 9.4).">
        <Field label="Data dell’assemblea che ha eletto il Consiglio in carica" className="max-w-xs">
          <Input type="date" value={elected} onChange={(e) => setElected(e.target.value)} />
        </Field>
      </Card>
      <div className="flex justify-end">
        <Button loading={busy} onClick={save}>
          Salva
        </Button>
      </div>
    </div>
  );
}
