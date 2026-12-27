'use client';

import { Upload } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';
import { importAction } from '@/app/admin/(org)/rendiconto/actions';
import { Button, Card, Field, Input, toast } from '@/components/ui';

/** Importa un Modello D già compilato in Excel (es. quello depositato per l'anno scorso). */
export function ImportCard() {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [year, setYear] = useState('');
  const [busy, setBusy] = useState(false);

  async function upload() {
    if (!file) return void toast.error('Scegli il file Excel.');
    const form = new FormData();
    form.set('file', file);
    if (year) form.set('year', year);
    setBusy(true);
    const res = await importAction(form);
    setBusy(false);
    if (!res.ok) return void toast.error(res.error);
    toast.success(`Rendiconto ${res.data?.year} importato`);
    router.push(`/admin/rendiconto/${res.data?.year}`);
  }

  return (
    <Card title="Importa un rendiconto da Excel" description="Carica un Modello D compilato (.xlsx, come quello del modello Banana). Gli importi diventano il confronto e i saldi d’apertura dell’anno dopo.">
      <div className="flex flex-wrap items-end gap-3">
        <Field label="File Excel">
          <Input ref={input} type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
        </Field>
        <Field label="Anno" help="Vuoto: quello scritto nel file.">
          <Input value={year} onChange={(e) => setYear(e.target.value.replace(/\D/g, '').slice(0, 4))} inputMode="numeric" placeholder="2025" className="w-24" />
        </Field>
        <Button icon={Upload} onClick={upload} loading={busy}>
          Importa rendiconto
        </Button>
      </div>
    </Card>
  );
}
