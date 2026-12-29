'use client';

import { Mail, RefreshCw, TicketPercent } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Badge, Button, ButtonLink, Card, ConfirmDialog, EmptyState, Stat, toast } from '@/components/ui';
import { sendMemberCodesAction, syncMemberCodesAction } from '@/app/admin/e/[edition]/m/[module]/actions';
import type { MemberCodesView } from '@/modules/member-codes/server';

export function MemberCodesClient({ edition, view }: { edition: string; view: MemberCodesView }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [confirmSend, setConfirmSend] = useState(false);
  const unused = view.codes.filter((c) => c.active && !c.used).length;

  async function sync() {
    setBusy(true);
    const res = await syncMemberCodesAction(edition);
    setBusy(false);
    if (!res.ok) return toast.error(res.error);
    const { created, updated, disabled } = res.data!;
    toast.success(`Codici aggiornati: ${created} nuovi, ${updated} aggiornati${disabled ? `, ${disabled} disattivati` : ''}.`);
    router.refresh();
  }

  async function send() {
    const res = await sendMemberCodesAction(edition);
    if (!res.ok) {
      toast.error(res.error);
      return;
    }
    toast.success(`Email inviate: ${res.data!.sent}.`);
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="grid gap-3 sm:grid-cols-3">
        <Stat label="Sconto" value={view.valueLabel ?? 'Da decidere'} help="Su un solo biglietto, il più caro" />
        <Stat label={`Soci in regola ${view.year}`} value={view.eligible} help={view.missing ? `${view.missing} ancora senza codice` : 'Tutti hanno il codice'} />
        <Stat label="Codici usati" value={view.codes.filter((c) => c.used).length} help={`${unused} ancora da usare`} />
      </div>
      {!view.valueLabel && (
        <Card title="Prima scegli lo sconto">
          <p className="text-label text-muted">Lo sconto si imposta nelle impostazioni del modulo (percentuale o euro). Finché vale 0 i codici non si creano e nessun socio ha sconti.</p>
          <div className="mt-3">
            <ButtonLink href={`/admin/e/${edition}/impostazioni`} variant="secondary" size="sm">
              Apri le impostazioni
            </ButtonLink>
          </div>
        </Card>
      )}
      <Card
        title="Codici"
        actions={
          <div className="flex gap-2">
            <Button size="sm" variant="secondary" icon={RefreshCw} onClick={sync} disabled={busy || !view.valueLabel}>
              {view.codes.length ? 'Aggiorna i codici' : 'Crea i codici'}
            </Button>
            <Button size="sm" icon={Mail} onClick={() => setConfirmSend(true)} disabled={!unused}>
              Invia per email
            </Button>
          </div>
        }
      >
        {view.ticketProducts === 0 && <p className="mb-2 text-label text-warning">L’edizione non ha biglietti d’ingresso attivi: il codice socio sconta un biglietto.</p>}
        {view.codes.length ? (
          <ul className="divide-y divide-border">
            {view.codes.map((c) => (
              <li key={c.id} className="flex items-center justify-between gap-3 py-2">
                <span className="min-w-0">
                  <span className="font-medium text-fg">{c.name}</span> <span className="text-label text-muted">· n. {c.number}</span>
                </span>
                <span className="flex items-center gap-2">
                  <code className="text-label tabular-nums">{c.code}</code>
                  <Badge tone={c.used ? 'success' : c.active ? 'info' : 'neutral'}>{c.used ? 'Usato' : c.active ? 'Da usare' : 'Disattivato'}</Badge>
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <EmptyState icon={TicketPercent} title="Nessun codice" description="Scegli lo sconto e premi “Crea i codici”: ne nasce uno per ogni socio con la quota pagata." />
        )}
      </Card>
      <ConfirmDialog
        open={confirmSend}
        onOpenChange={setConfirmSend}
        tone="primary"
        title={`Inviare il codice a ${unused} soci?`}
        description="Ogni socio riceve un’email con il suo codice e il link per acquistare. Chi l’ha già usato non la riceve."
        confirmLabel="Invia le email"
        onConfirm={send}
      />
    </div>
  );
}
