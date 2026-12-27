'use client';

import { HandCoins } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { saveFundraisingNoteAction } from '@/app/admin/(org)/rendiconto/actions';
import { Button, Card, EmptyState, Field, Textarea, toast } from '@/components/ui';
import { formatMoney } from '@/lib/money';

export type FundraisingItem = { id: string; title: string; inCents: number; outCents: number; note: string };

/**
 * Rendiconto di ogni raccolta pubblica di fondi occasionale (art. 87 c. 6 CTS): entrate, uscite e
 * relazione illustrativa. Va allegato al rendiconto (finisce nell'ultima pagina del PDF).
 */
export function FundraisingCard({ year, items, editable }: { year: number; items: FundraisingItem[]; editable: boolean }) {
  return (
    <Card title="Raccolte fondi occasionali" description="Per ogni evento in sezione C occasionale: entrate, uscite e una relazione che spiega come è andata e a cosa sono serviti i fondi. Escono in allegato al PDF.">
      {items.length === 0 ? (
        <EmptyState icon={HandCoins} title="Nessuna raccolta fondi occasionale" description="Metti un evento in “C · Raccolta fondi occasionale” nella scheda Eventi per vederlo qui." />
      ) : (
        <div className="flex flex-col gap-6">
          {items.map((i) => (
            <Item key={i.id} year={year} item={i} editable={editable} />
          ))}
        </div>
      )}
    </Card>
  );
}

function Item({ year, item, editable }: { year: number; item: FundraisingItem; editable: boolean }) {
  const router = useRouter();
  const [note, setNote] = useState(item.note);
  const [busy, setBusy] = useState(false);
  async function save() {
    setBusy(true);
    const res = await saveFundraisingNoteAction(year, item.id, note);
    setBusy(false);
    if (!res.ok) return void toast.error(res.error);
    toast.success('Relazione salvata');
    router.refresh();
  }
  return (
    <section className="flex flex-col gap-2">
      <h3 className="font-semibold text-fg">{item.title}</h3>
      <p className="text-body text-muted">
        Entrate <span className="tabular-nums text-fg">{formatMoney(item.inCents)}</span> · Uscite <span className="tabular-nums text-fg">{formatMoney(item.outCents)}</span> · Avanzo{' '}
        <span className="font-medium tabular-nums text-fg">{formatMoney(item.inCents - item.outCents)}</span>
      </p>
      <Field label="Relazione illustrativa">
        <Textarea value={note} onChange={(e) => setNote(e.target.value)} rows={4} disabled={!editable} placeholder="Es. raccolta fondi in occasione di… con offerta di beni di modico valore; i fondi sono serviti per…" />
      </Field>
      {editable && note !== item.note && (
        <div>
          <Button size="sm" onClick={save} loading={busy}>
            Salva relazione
          </Button>
        </div>
      )}
    </section>
  );
}
