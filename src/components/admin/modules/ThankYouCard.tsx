'use client';

import { Eye, FlaskConical, Heart, Send } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Badge, Button, Card, ConfirmDialog, Field, Input, RadioGroup, toast } from '@/components/ui';
import { formatDateTime } from '@/lib/dates';
import { previewThankYouAction, sendThankYouBatchAction, sendThankYouTestAction } from '@/app/admin/e/[edition]/m/[module]/actions';

type Preview = { recipients: number; alreadySent: number; subject: string; html: string; customized: boolean; ready: boolean; status: string };

/**
 * Email di ringraziamento dopo l'evento: foto e recensione. Non parte mai da sola: anteprima, prova a sé
 * stessi, poi invio confermato. L'invio va a lotti e si può riprendere; chi l'ha già ricevuta è escluso.
 */
export function ThankYouCard({ edition, defaultPageUrl, summary }: { edition: { slug: string; id: string; readOnly: boolean }; defaultPageUrl: string; summary: { sent: number; failed: number; lastAt: string | null } }) {
  const router = useRouter();
  const [checkedIn, setCheckedIn] = useState<'in' | 'any'>('in');
  const [pageUrl, setPageUrl] = useState(defaultPageUrl);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [loading, setLoading] = useState<'preview' | 'test' | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [progress, setProgress] = useState<{ sent: number; failed: number; total: number } | null>(null);
  const input = { editionId: edition.id, checkedIn, pageUrl };

  function change(fn: () => void) {
    fn();
    setPreview(null);
  }

  async function calc() {
    setLoading('preview');
    const res = await previewThankYouAction(input);
    setLoading(null);
    if (!res.ok || !res.data) return toast.error(res.ok ? 'Riprova.' : res.error);
    setPreview(res.data);
  }

  async function test() {
    setLoading('test');
    const res = await sendThankYouTestAction(input);
    setLoading(null);
    if (!res.ok || !res.data) return toast.error(res.ok ? 'Riprova.' : res.error);
    toast.success(`Email di prova inviata a ${res.data.to}`);
  }

  async function send() {
    const total = preview!.recipients;
    let sent = 0;
    let failed = 0;
    let rehearsal = false;
    setConfirm(false);
    setProgress({ sent, failed, total });
    for (let first = true; ; first = false) {
      const res = await sendThankYouBatchAction(edition.slug, { ...input, expectedRecipients: first ? total : undefined });
      if (!res.ok || !res.data) {
        toast.error(res.ok ? 'Invio interrotto: riprova, chi l’ha già ricevuta non la riceve di nuovo.' : res.error);
        break;
      }
      sent += res.data.sent;
      failed = res.data.failed;
      rehearsal = !!res.data.rehearsal;
      setProgress({ sent, failed, total });
      // Fine, oppure un lotto senza nessuna email partita: inutile insistere ora.
      if (res.data.remaining === 0 || res.data.sent === 0) break;
    }
    if (rehearsal) toast.success(`Prova sul sito di anteprima: ${sent} email all’indirizzo di prova, nessun cliente l’ha ricevuta.`);
    else if (failed) toast.error(`${failed} email non partite: controlla il registro in Sistema → Notifiche e riprova più tardi.`);
    else toast.success(`Ringraziamento inviato a ${sent} ${sent === 1 ? 'persona' : 'persone'}.`);
    setProgress(null);
    setPreview(null);
    router.refresh();
  }

  const busy = !!progress;
  return (
    <Card
      title="Email dopo l’evento"
      description="Grazie, link alle foto e richiesta di recensione. Non parte mai da sola: la invii tu da qui, una volta sola per persona."
    >
      <div className="grid gap-4 md:grid-cols-2">
        <Field label="A chi" className="md:col-span-2">
          <RadioGroup
            value={checkedIn}
            onValueChange={(v) => change(() => setCheckedIn(v as typeof checkedIn))}
            options={[
              { value: 'in', label: 'Solo chi è entrato' },
              { value: 'any', label: 'Tutti gli ordini pagati' },
            ]}
          />
        </Field>
        <Field label="Pagina con foto e recensione" help="Di solito la pagina del format con il blocco “Grazie e ricordi”. I pulsanti portano alle foto e al modulo della recensione." className="md:col-span-2">
          <Input value={pageUrl} onChange={(e) => change(() => setPageUrl(e.target.value))} inputMode="url" />
        </Field>
      </div>
      <div className="mt-4 flex flex-wrap gap-2">
        <Button variant="secondary" icon={Eye} loading={loading === 'preview'} disabled={busy} onClick={calc}>
          Anteprima e destinatari
        </Button>
        <Button variant="secondary" icon={FlaskConical} loading={loading === 'test'} disabled={busy} onClick={test}>
          Mandala a me per prova
        </Button>
        <Button icon={Send} disabled={!preview || !preview.ready || preview.recipients === 0 || edition.readOnly || busy} loading={busy} onClick={() => setConfirm(true)}>
          {progress ? `Invio… ${progress.sent} di ${progress.total}` : preview ? `Invia a ${preview.recipients} ${preview.recipients === 1 ? 'persona' : 'persone'}` : 'Invia'}
        </Button>
      </div>
      {preview && (
        <div className="mt-4 flex flex-col gap-3">
          <div className="text-body text-muted">
            <p>
              <strong className="text-fg">{preview.recipients}</strong> {preview.recipients === 1 ? 'indirizzo email' : 'indirizzi email'} (uno per persona, anche con più ordini).
              {preview.alreadySent > 0 && <> {preview.alreadySent} l’hanno già ricevuta e sono esclusi.</>}
            </p>
            {!preview.ready && <p className="text-warning">Si può inviare quando l’edizione è in corso o conclusa.</p>}
            <p>
              Testo dal modello <strong className="text-fg">Ringraziamento</strong>
              {preview.customized ? ' (modificato)' : ' (predefinito)'}: lo cambi in{' '}
              <Link href="/admin/sistema/notifiche" className="text-primary underline">
                Sistema → Notifiche
              </Link>
              . Nell’anteprima nome e codice sono d’esempio.
            </p>
          </div>
          <iframe title="Anteprima dell’email" srcDoc={preview.html} sandbox="" className="h-[520px] w-full rounded-lg border border-border bg-white" />
        </div>
      )}
      {summary.lastAt && (
        <p className="mt-4 flex flex-wrap items-center gap-2 border-t border-border pt-3 text-body text-muted">
          <Heart className="size-4" aria-hidden />
          Ultimo invio {formatDateTime(summary.lastAt)}
          <Badge tone="success">{summary.sent} ricevute</Badge>
          {summary.failed > 0 && <Badge tone="danger">{summary.failed} tentativi non riusciti</Badge>}
        </p>
      )}
      {preview && (
        <ConfirmDialog
          open={confirm}
          onOpenChange={setConfirm}
          tone="primary"
          title={`Inviare il ringraziamento a ${preview.recipients} ${preview.recipients === 1 ? 'persona' : 'persone'}?`}
          description="Le email partono subito e non si possono ritirare. Chi l’ha già ricevuta non la riceve di nuovo."
          confirmLabel={`Invia a ${preview.recipients}`}
          confirmText={preview.recipients > 100 ? String(preview.recipients) : undefined}
          onConfirm={send}
        />
      )}
    </Card>
  );
}
