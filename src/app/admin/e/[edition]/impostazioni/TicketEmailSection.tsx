'use client';

import { Plus, Trash2 } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import ImageUpload from '@/components/admin/ImageUpload';
import { FileField } from '@/components/admin/costs/FileField';
import { AnnotatedSection, Button, Card, Field, Input, toast } from '@/components/ui';
import { MAX_TIPS, type TicketEmailSettings, type TicketTip } from '@/lib/ticket-email';
import { saveTicketEmailAction } from '../actions';

/**
 * Email dei biglietti dell'edizione: foto in testa (se manca, la copertina), consigli "Prima di
 * venire" (facoltativi: senza consigli la sezione non c'è) e un PDF da allegare con il suo pulsante.
 */
export function TicketEmailSection({ edition, initial, readOnly }: { edition: string; initial: TicketEmailSettings; readOnly: boolean }) {
  const router = useRouter();
  const [cover, setCover] = useState(initial.cover ?? '');
  const [tips, setTips] = useState<TicketTip[]>(initial.tips);
  const [label, setLabel] = useState(initial.attachment?.label ?? '');
  const [pdf, setPdf] = useState<string | null>(initial.attachment?.url ?? null);
  const [saving, setSaving] = useState(false);

  const setTip = (i: number, patch: Partial<TicketTip>) => setTips((t) => t.map((x, j) => (j === i ? { ...x, ...patch } : x)));

  async function save() {
    setSaving(true);
    const res = await saveTicketEmailAction(edition, {
      cover: cover || null,
      tips: tips.filter((t) => t.title.trim()),
      attachment: pdf ? { label: label.trim() || 'Allegato', url: pdf } : null,
    });
    setSaving(false);
    if (!res.ok) return toast.error(res.error);
    toast.success('Email dei biglietti salvata');
    router.refresh();
  }

  return (
    <Card>
      <AnnotatedSection
        title="Email dei biglietti"
        description="Logo e colori vengono dal format. Qui scegli la foto in testa, i consigli per chi viene e un PDF da allegare (per esempio il menu). Il testo d’apertura si cambia in Sistema → Email."
      >
        <div className="flex flex-col gap-5">
          <Field label="Foto in testa" help="Se non la scegli si usa la copertina dell’edizione. Meglio orizzontale.">
            {readOnly ? cover ? <img src={cover} alt="" className="max-h-48 rounded-lg object-cover" /> : <p className="text-body text-muted">Copertina dell’edizione</p> : <ImageUpload value={cover} onChange={setCover} folder="pro-loco-gasperina/email" label="Foto dell’email" />}
          </Field>

          <div className="flex flex-col gap-3">
            <div>
              <h3 className="text-body font-semibold text-fg">Prima di venire</h3>
              <p className="text-caption text-muted">Facoltativo, al massimo {MAX_TIPS}. Senza consigli la sezione non compare; il regolamento si aggiunge da solo se la pagina lo ha.</p>
            </div>
            {tips.map((t, i) => (
              <div key={i} className="grid gap-2 rounded-lg border border-border p-3 sm:grid-cols-[4rem_minmax(0,1fr)_auto]">
                <Field label="Icona" help="Un’emoji">
                  <Input value={t.icon} maxLength={8} disabled={readOnly} onChange={(e) => setTip(i, { icon: e.target.value })} placeholder="👟" />
                </Field>
                <div className="flex flex-col gap-2">
                  <Field label="Titolo">
                    <Input value={t.title} maxLength={60} disabled={readOnly} onChange={(e) => setTip(i, { title: e.target.value })} placeholder="Si cammina" />
                  </Field>
                  <Field label="Testo">
                    <Input value={t.text} maxLength={240} disabled={readOnly} onChange={(e) => setTip(i, { text: e.target.value })} placeholder="Il percorso è in salita: scarpe comode." />
                  </Field>
                </div>
                {!readOnly && (
                  <Button variant="ghost" size="sm" icon={Trash2} className="self-start" onClick={() => setTips((x) => x.filter((_, j) => j !== i))}>
                    Togli
                  </Button>
                )}
              </div>
            ))}
            {!readOnly && tips.length < MAX_TIPS && (
              <Button variant="secondary" size="sm" icon={Plus} className="self-start" onClick={() => setTips((x) => [...x, { icon: '', title: '', text: '' }])}>
                Aggiungi un consiglio
              </Button>
            )}
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <FileField label="PDF da allegare" help="Per esempio il menu delle tappe. Al massimo 5 MB." value={pdf} onChange={setPdf} folder="pro-loco-gasperina/email" accept="application/pdf" />
            <Field label="Nome del pulsante" help="Il pulsante apre lo stesso PDF.">
              <Input value={label} maxLength={40} disabled={readOnly || !pdf} onChange={(e) => setLabel(e.target.value)} placeholder="🍷 Menu e tappe" />
            </Field>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            {!readOnly && (
              <Button onClick={save} loading={saving}>
                Salva email dei biglietti
              </Button>
            )}
            <Link href="/admin/sistema/email/confirmation" className="text-body text-primary hover:underline">
              Vedi l’anteprima e invia una prova
            </Link>
          </div>
        </div>
      </AnnotatedSection>
    </Card>
  );
}
