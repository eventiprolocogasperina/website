'use client';

import { FileText, HandHeart, Mail, Plus } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Badge, Button, Card, Checkbox, EmptyState, Field, Input, Select, Sheet, SheetContent, Textarea, toast } from '@/components/ui';
import { formatDate, formatDateTime } from '@/lib/dates';
import type { BoardRow, VolunteerRow } from '@/server/domain/soci/board';
import { deleteBoardPostAction, notifyBoardPostAction } from './actions';

const KINDS = { notice: 'Avviso', meeting: 'Convocazione d’assemblea', minutes: 'Verbale', report: 'Rendiconto o bilancio', statute: 'Statuto e regolamenti', document: 'Documento' } as const;
type Kind = keyof typeof KINDS;
type Draft = { id: string | null; kind: Kind; title: string; body: string; meetingAt: string; location: string; publish: boolean; fileName: string | null };
const EMPTY: Draft = { id: null, kind: 'notice', title: '', body: '', meetingAt: '', location: '', publish: true, fileName: null };
const REPLY = { present: 'Presente', delegate: 'Delega', absent: 'Assente' } as const;

const toLocal = (iso: string | null) => {
  if (!iso) return '';
  const d = new Date(iso);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
};

/** Bacheca dei soci: avvisi, convocazioni con risposte, verbali, rendiconti, statuto. */
export function BoardClient({ rows }: { rows: BoardRow[] }) {
  const router = useRouter();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [removeFile, setRemoveFile] = useState(false);
  const [busy, setBusy] = useState(false);

  async function save() {
    if (!draft) return;
    setBusy(true);
    const form = new FormData();
    form.set('meta', JSON.stringify({ id: draft.id, kind: draft.kind, title: draft.title, body: draft.body || null, meetingAt: draft.kind === 'meeting' && draft.meetingAt ? new Date(draft.meetingAt).toISOString() : null, location: draft.location || null, publish: draft.publish }));
    if (file) form.set('file', file);
    if (removeFile) form.set('removeFile', '1');
    const res = await fetch('/api/admin/soci/bacheca', { method: 'POST', body: form });
    setBusy(false);
    const json = await res.json().catch(() => ({}));
    if (!res.ok) return toast.error(json.error ?? 'Salvataggio non riuscito.');
    toast.success(draft.publish ? 'Pubblicato in bacheca.' : 'Bozza salvata.');
    setDraft(null);
    router.refresh();
  }

  async function notify(id: string) {
    if (!window.confirm('Mandare un’email a tutti i soci ammessi che vogliono gli avvisi?')) return;
    const res = await notifyBoardPostAction(id);
    if (!res.ok) return toast.error(res.error);
    toast.success(`Email inviate: ${res.data?.sent ?? 0}.`);
  }

  async function remove(id: string) {
    if (!window.confirm('Eliminare questo elemento dalla bacheca? Le risposte all’assemblea si perdono.')) return;
    const res = await deleteBoardPostAction(id);
    if (!res.ok) return toast.error(res.error);
    toast.success('Eliminato.');
    setDraft(null);
    router.refresh();
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex justify-end">
        <Button icon={Plus} onClick={() => (setFile(null), setRemoveFile(false), setDraft(EMPTY))}>
          Nuovo in bacheca
        </Button>
      </div>
      {rows.length === 0 ? (
        <EmptyState icon={FileText} title="Bacheca vuota" description="Pubblica avvisi, convocazioni delle assemblee (i soci rispondono presente, delega o assente), verbali, rendiconti e lo statuto. I soci li vedono nella loro area." />
      ) : (
        rows.map((r) => (
          <Card
            key={r.id}
            title={r.title}
            description={`${KINDS[r.kind]}${r.meetingAt ? ` · ${formatDateTime(r.meetingAt)}${r.location ? `, ${r.location}` : ''}` : ''}${r.publishedAt ? ` · pubblicato il ${formatDate(r.publishedAt, 'short')}` : ''}`}
            actions={
              <div className="flex flex-wrap gap-2">
                {!r.publishedAt && <Badge tone="warning">Bozza</Badge>}
                {r.fileName && (
                  <a className="inline-flex items-center gap-1 text-label text-primary" href={`/admin/soci/bacheca/${r.id}`} target="_blank" rel="noopener">
                    <FileText className="size-4" /> {r.fileName}
                  </a>
                )}
                {r.publishedAt && (
                  <Button size="sm" variant="secondary" icon={Mail} onClick={() => notify(r.id)}>
                    Avvisa i soci
                  </Button>
                )}
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => (setFile(null), setRemoveFile(false), setDraft({ id: r.id, kind: r.kind, title: r.title, body: r.body ?? '', meetingAt: toLocal(r.meetingAt), location: r.location ?? '', publish: !!r.publishedAt, fileName: r.fileName }))}
                >
                  Modifica
                </Button>
              </div>
            }
          >
            {r.body && <p className="whitespace-pre-line text-body text-fg-muted">{r.body}</p>}
            {r.kind === 'meeting' && (
              <div className="mt-3">
                <p className="text-label font-semibold">
                  Risposte: {r.replies.present} presenti · {r.replies.delegate} deleghe · {r.replies.absent} assenti · voti validi {r.replies.votes}
                </p>
                {r.replies.list.length > 0 && (
                  <ul className="mt-2 grid gap-1 text-body">
                    {r.replies.list.map((x) => (
                      <li key={x.name}>
                        {x.name}: <strong>{REPLY[x.reply as keyof typeof REPLY] ?? x.reply}</strong>
                        {x.delegateTo ? ` a ${x.delegateTo}` : ''}
                        {!x.canVote && <span className="text-warning"> · senza diritto di voto</span>}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </Card>
        ))
      )}

      {draft && (
        <Sheet open onOpenChange={(o) => !o && setDraft(null)}>
          <SheetContent
            title={draft.id ? 'Modifica in bacheca' : 'Nuovo in bacheca'}
            description="Lo vedono solo i soci ammessi, nella loro area. L’email ai soci parte solo dal pulsante “Avvisa i soci”."
            size="lg"
            footer={
              <div className="flex w-full justify-between gap-2">
                {draft.id ? (
                  <Button variant="danger" onClick={() => remove(draft.id!)}>
                    Elimina
                  </Button>
                ) : (
                  <span />
                )}
                <Button loading={busy} onClick={save}>
                  {draft.publish ? 'Pubblica' : 'Salva bozza'}
                </Button>
              </div>
            }
          >
            <div className="grid gap-3">
              <Field label="Tipo">
                <Select value={draft.kind} onValueChange={(v) => setDraft({ ...draft, kind: v as Kind })} options={Object.entries(KINDS).map(([value, label]) => ({ value, label }))} />
              </Field>
              <Field label="Titolo" required>
                <Input value={draft.title} onChange={(e) => setDraft({ ...draft, title: e.target.value })} />
              </Field>
              {draft.kind === 'meeting' && (
                <div className="grid gap-3 sm:grid-cols-2">
                  <Field label="Data e ora">
                    <Input type="datetime-local" value={draft.meetingAt} onChange={(e) => setDraft({ ...draft, meetingAt: e.target.value })} />
                  </Field>
                  <Field label="Luogo">
                    <Input value={draft.location} onChange={(e) => setDraft({ ...draft, location: e.target.value })} />
                  </Field>
                </div>
              )}
              <Field label="Testo" help={draft.kind === 'meeting' ? 'Ordine del giorno, prima e seconda convocazione.' : undefined}>
                <Textarea rows={7} value={draft.body} onChange={(e) => setDraft({ ...draft, body: e.target.value })} />
              </Field>
              <Field label="Documento (PDF, JPG o PNG, fino a 4 MB)" help={draft.fileName && !removeFile ? `Allegato: ${draft.fileName}. Caricane un altro per sostituirlo.` : undefined}>
                <Input type="file" accept="application/pdf,image/jpeg,image/png" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
              </Field>
              {draft.fileName && <Checkbox label="Togli il documento allegato" checked={removeFile} onCheckedChange={(c) => setRemoveFile(!!c)} />}
              <Checkbox label="Pubblica ora (se lo togli resta una bozza)" checked={draft.publish} onCheckedChange={(c) => setDraft({ ...draft, publish: !!c })} />
            </div>
          </SheetContent>
        </Sheet>
      )}
    </div>
  );
}

/** Disponibilità dei soci per gli eventi. */
export function VolunteersView({ rows }: { rows: VolunteerRow[] }) {
  if (!rows.length) return <EmptyState icon={HandHeart} title="Nessuna disponibilità" description="I soci ammessi dicono dalla loro area in quali giorni e per cosa possono dare una mano agli eventi in arrivo." />;
  return (
    <div className="flex flex-col gap-4">
      {rows.map((e) => (
        <Card key={e.editionId} title={e.edition} description={`${e.people.length} ${e.people.length === 1 ? 'socio disponibile' : 'soci disponibili'}${e.startsAt ? ` · ${formatDate(e.startsAt, 'short')}` : ''}`}>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-body">
              <thead className="text-label text-fg-muted">
                <tr>
                  <th className="py-1 pr-3">Socio</th>
                  <th className="py-1 pr-3">Contatti</th>
                  <th className="py-1 pr-3">Giorni</th>
                  <th className="py-1 pr-3">Cosa</th>
                  <th className="py-1">Note</th>
                </tr>
              </thead>
              <tbody>
                {e.people.map((p) => (
                  <tr key={p.email + p.name} className="border-t border-border align-top">
                    <td className="py-1.5 pr-3 font-medium">{p.name}</td>
                    <td className="py-1.5 pr-3">
                      <a href={`tel:${p.phone}`}>{p.phone}</a>
                      <br />
                      <a href={`mailto:${p.email}`} className="text-fg-muted">
                        {p.email}
                      </a>
                    </td>
                    <td className="py-1.5 pr-3">{p.days.join(', ') || 'Tutti'}</td>
                    <td className="py-1.5 pr-3">{p.tasks.join(', ') || 'Dove serve'}</td>
                    <td className="py-1.5">{p.note}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      ))}
    </div>
  );
}
