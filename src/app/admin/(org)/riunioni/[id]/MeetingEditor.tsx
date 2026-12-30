'use client';

import { ArrowDown, ArrowUp, Copy, FileText, Plus, Sparkles, Trash2 } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Badge, Button, Card, Checkbox, Field, IconButton, Input, Select, Textarea, toast } from '@/components/ui';
import { formatDate, formatDateTime } from '@/lib/dates';
import { BODY_LABELS, deadlineState, type Deadline } from '@/lib/riunioni/statuto';
import type { AgendaItem } from '@/server/db/schema/riunioni';
import type { MeetingContext } from '@/server/domain/riunioni';
import type { AgendaSuggestion, AiKeyStatus, AiProvider } from '@/server/domain/riunioni/ai';
import { deleteMeetingAction, draftMinutesAction, markConvenedAction, publishConvocationAction, publishMinutesAction, saveMeetingAction, setMinutesApprovedAction, suggestAgendaAction } from '../actions';

export type EditorMeeting = {
  id: string | null;
  body: 'assembly' | 'board';
  status: 'proposed' | 'convened' | 'held' | 'cancelled';
  title: string;
  startsAt: string;
  secondCallAt: string;
  location: string;
  urgent: boolean;
  topics: string;
  agenda: AgendaItem[];
  attendees: string;
  notes: string;
  minutes: string;
  convenedAt: string | null;
  minutesApproved: boolean;
  convocationPostId: string | null;
  minutesPostId: string | null;
};

const STATUS_OPTIONS = [
  { value: 'proposed', label: 'Proposta' },
  { value: 'convened', label: 'Convocata' },
  { value: 'held', label: 'Tenuta' },
  { value: 'cancelled', label: 'Annullata' },
];

const toLocal = (iso: string | null) => {
  if (!iso) return '';
  const d = new Date(iso);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
};
const toIso = (local: string) => (local ? new Date(local).toISOString() : null);

const STATE_TEXT = {
  ok: ['Da inviare', 'neutral'],
  soon: ['Da inviare a breve', 'warning'],
  today: ['Da inviare oggi', 'warning'],
  late: ['Termine superato', 'danger'],
  sent_ok: ['Inviato nei termini', 'success'],
  sent_late: ['Inviato in ritardo', 'danger'],
} as const;

export function MeetingEditor({ meeting, context, deadline, convocation, ai }: { meeting: EditorMeeting; context: MeetingContext | null; deadline: Deadline | null; convocation: string | null; ai: AiKeyStatus }) {
  const router = useRouter();
  const [m, setM] = useState({ ...meeting, startsAt: toLocal(meeting.startsAt), secondCallAt: toLocal(meeting.secondCallAt || null) });
  const [busy, setBusy] = useState<string | null>(null);
  const [suggestion, setSuggestion] = useState<(AgendaSuggestion & { from: AiProvider }) | null>(null);
  const [sentAt, setSentAt] = useState(toLocal(meeting.convenedAt) || toLocal(new Date().toISOString()));
  const set = <K extends keyof typeof m>(k: K, v: (typeof m)[K]) => setM((x) => ({ ...x, [k]: v }));
  const saved = !!meeting.id;

  async function save(quiet = false): Promise<string | null> {
    if (!m.startsAt) {
      toast.error('Indica data e ora.');
      return null;
    }
    setBusy('save');
    const res = await saveMeetingAction({
      id: m.id,
      body: m.body,
      title: m.title,
      startsAt: toIso(m.startsAt)!,
      secondCallAt: m.body === 'assembly' ? toIso(m.secondCallAt) : null,
      location: m.location || null,
      urgent: m.urgent,
      topics: m.topics || null,
      agenda: m.agenda,
      attendees: m.attendees || null,
      notes: m.notes || null,
      minutes: m.minutes || null,
      status: m.status,
    });
    setBusy(null);
    if (!res.ok) {
      toast.error(res.error);
      return null;
    }
    const id = res.data!.id;
    if (!quiet) toast.success('Salvato.');
    if (!m.id) router.replace(`/admin/riunioni/${id}`);
    else router.refresh();
    return id;
  }

  async function run<T>(label: string, fn: () => Promise<{ ok: true; data?: T } | { ok: false; error: string }>, done?: (d: T | undefined) => void) {
    setBusy(label);
    const res = await fn();
    setBusy(null);
    if (!res.ok) return toast.error(res.error);
    done?.(res.data);
    router.refresh();
  }

  async function suggest(p: AiProvider) {
    const id = await save(true);
    if (!id) return;
    await run(`suggest-${p}`, () => suggestAgendaAction(id, p), (d) => setSuggestion(d ? { ...d, from: p } : null));
  }

  async function draft(mode: AiProvider | 'plain') {
    if (m.minutes && !window.confirm('La nuova bozza sostituisce il testo del verbale che c’è adesso. Continuare?')) return;
    const id = await save(true);
    if (!id) return;
    await run(`draft-${mode}`, () => draftMinutesAction(id, mode), (d) => {
      if (d?.minutes) set('minutes', d.minutes);
      toast.success('Bozza pronta: rileggila e correggila prima di approvarla.');
    });
  }

  const moveItem = (i: number, dir: -1 | 1) => {
    const a = [...m.agenda];
    const j = i + dir;
    if (j < 0 || j >= a.length) return;
    [a[i], a[j]] = [a[j], a[i]];
    set('agenda', a);
  };
  const addItems = (items: AgendaItem[]) => {
    const have = new Set(m.agenda.map((a) => a.title.toLowerCase()));
    const fresh = items.filter((i) => !have.has(i.title.toLowerCase()));
    const varie = m.agenda.findIndex((a) => /^varie/i.test(a.title));
    const list = [...m.agenda];
    for (const it of fresh) {
      if (/^varie/i.test(it.title)) list.push(it);
      else if (varie >= 0) list.splice(list.findIndex((a) => /^varie/i.test(a.title)), 0, it);
      else list.push(it);
    }
    set('agenda', list);
  };

  const state = deadline ? deadlineState(deadline, new Date(), meeting.convenedAt ? new Date(meeting.convenedAt) : null) : null;
  const providers = (['claude', 'gemini'] as const).filter((p) => ai.keys[p].configured);
  const NAME = { claude: 'Claude', gemini: 'Gemini' } as const;
  const aiNote = (
    <p className="text-caption text-fg-muted">
      {providers.length ? `Con le tue chiavi (${providers.map((p) => `${NAME[p]} ${ai.keys[p].hint}`).join(', ')}), a tuo carico sul fornitore. ` : 'Per Claude o Gemini aggiungi una chiave dal '}
      {!providers.length && (
        <Link href="/admin/profilo#claude" className="text-primary">
          Profilo
        </Link>
      )}
      {!providers.length && '.'}
    </p>
  );

  return (
    <div className="flex flex-col gap-4">
      <Card title="La riunione">
        <div className="grid gap-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Organo">
              <Select value={m.body} onValueChange={(v) => set('body', v as EditorMeeting['body'])} options={Object.entries(BODY_LABELS).map(([value, label]) => ({ value, label }))} />
            </Field>
            {saved && (
              <Field label="Stato">
                <Select value={m.status} onValueChange={(v) => set('status', v as EditorMeeting['status'])} options={STATUS_OPTIONS} />
              </Field>
            )}
          </div>
          <Field label="Titolo" required help="Es. “Assemblea ordinaria per il bilancio 2026” o “Consiglio di gennaio”.">
            <Input value={m.title} onChange={(e) => set('title', e.target.value)} />
          </Field>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={m.body === 'assembly' ? 'Prima convocazione' : 'Data e ora'} required>
              <Input type="datetime-local" value={m.startsAt} onChange={(e) => set('startsAt', e.target.value)} />
            </Field>
            {m.body === 'assembly' ? (
              <Field label="Seconda convocazione" help="Obbligatoria nell’avviso (art. 7.4). Di solito il giorno dopo o un’ora dopo: lo statuto non fissa un minimo.">
                <Input type="datetime-local" value={m.secondCallAt} onChange={(e) => set('secondCallAt', e.target.value)} />
              </Field>
            ) : (
              <div className="flex items-end pb-2">
                <Checkbox label="Convocazione d’urgenza (24 ore, art. 8.9)" checked={m.urgent} onCheckedChange={(c) => set('urgent', !!c)} />
              </div>
            )}
          </div>
          <Field label="Luogo" help="Riunioni a distanza solo dopo aver approvato un regolamento (art. 7.14 e 8.15).">
            <Input value={m.location} onChange={(e) => set('location', e.target.value)} />
          </Field>
          <Field label="Cose da discutere" help="Appunti liberi per preparare l’ordine del giorno. Restano qui, non vanno ai soci.">
            <Textarea rows={4} value={m.topics} onChange={(e) => set('topics', e.target.value)} />
          </Field>
        </div>
        <div className="mt-4 flex justify-between gap-2">
          {saved ? (
            <Button
              variant="ghost"
              icon={Trash2}
              onClick={() => window.confirm('Eliminare questa riunione?') && run('delete', () => deleteMeetingAction(meeting.id!), () => router.push('/admin/riunioni'))}
            >
              Elimina
            </Button>
          ) : (
            <span />
          )}
          <Button loading={busy === 'save'} onClick={() => save()}>
            {saved ? 'Salva' : 'Salva la proposta'}
          </Button>
        </div>
      </Card>

      {deadline && (
        <Card
          title="Convocazione"
          description={`${deadline.rule} (${deadline.article})`}
          actions={state && <Badge tone={STATE_TEXT[state][1]}>{STATE_TEXT[state][0]}</Badge>}
        >
          <p className="text-body">
            {meeting.convenedAt ? (
              <>Avviso inviato il {formatDateTime(meeting.convenedAt)}.</>
            ) : deadline.sendByInstant ? (
              <>
                Invia l’avviso entro <strong>{formatDateTime(deadline.sendByInstant)}</strong>.
              </>
            ) : (
              <>
                Invia l’avviso entro <strong>{formatDate(deadline.sendBy)}</strong> ({deadline.days} giorni pieni prima, calcolo prudente).
              </>
            )}
          </p>
          <ul className="mt-2 list-disc pl-5 text-label text-fg-muted">
            <li>L’avviso deve contenere: {deadline.mustContain.join(', ')}.</li>
            {deadline.alsoTo.map((a) => (
              <li key={a}>Mandalo anche a: {a}.</li>
            ))}
            {m.body === 'assembly' && <li>L’assemblea la convoca il Consiglio con una delibera (art. 7.4): mettila all’ordine del giorno di un Consiglio prima dell’invio.</li>}
            {deadline.note && <li>{deadline.note}</li>}
          </ul>
          {context && m.body === 'assembly' && context.quorum && (
            <p className="mt-3 text-label">
              Soci con diritto di voto oggi per quella data: <strong>{context.voters}</strong> su {context.admitted} ammessi (iscritti da 3 mesi e in regola con la quota, art. 7.1). Quorum in prima convocazione: <strong>{context.quorum.firstCall}</strong>, presenti o per delega; in seconda qualunque numero (art. 7.9).
            </p>
          )}
          {m.body === 'board' && <p className="mt-3 text-label">Quorum: 5 consiglieri su 8 presenti (art. 8.14). In parità prevale il voto del Presidente.</p>}
          {convocation && (
            <details className="mt-3">
              <summary className="cursor-pointer text-label font-medium text-primary">Testo dell’avviso</summary>
              <pre className="mt-2 whitespace-pre-wrap rounded-md bg-surface-sunken p-3 text-label">{convocation}</pre>
              <Button size="sm" variant="secondary" icon={Copy} className="mt-2" onClick={() => navigator.clipboard.writeText(convocation).then(() => toast.success('Copiato.'))}>
                Copia il testo
              </Button>
            </details>
          )}
          <div className="mt-4 flex flex-wrap items-end gap-2">
            <Field label="Avviso inviato il" className="w-56">
              <Input type="datetime-local" value={sentAt} onChange={(e) => setSentAt(e.target.value)} />
            </Field>
            <Button variant="secondary" loading={busy === 'convene'} onClick={() => run('convene', () => markConvenedAction(meeting.id!, toIso(sentAt)), () => toast.success('Segnato.'))}>
              {meeting.convenedAt ? 'Aggiorna la data' : 'Segna come inviato'}
            </Button>
            {meeting.convenedAt && (
              <Button variant="ghost" onClick={() => run('convene', () => markConvenedAction(meeting.id!, null))}>
                Togli
              </Button>
            )}
            {m.body === 'assembly' && (
              <Button variant="secondary" loading={busy === 'publish'} onClick={() => run('publish', () => publishConvocationAction(meeting.id!), () => toast.success('In bacheca. Per l’email ai soci usa “Avvisa i soci” nella bacheca.'))}>
                {meeting.convocationPostId ? 'Aggiorna in bacheca soci' : 'Pubblica in bacheca soci'}
              </Button>
            )}
            {meeting.convocationPostId && (
              <Link href="/admin/soci?vista=bacheca" className="pb-2 text-label text-primary">
                Apri la bacheca
              </Link>
            )}
          </div>
          <p className="mt-2 text-caption text-fg-muted">Nessuna email parte da qui. Dalla bacheca i soci rispondono presente, delega o assente.</p>
        </Card>
      )}

      <Card
        title="Ordine del giorno"
        actions={
          <div className="flex flex-wrap gap-2">
            {context && (
              <Button size="sm" variant="secondary" onClick={() => addItems(context.ruleItems)}>
                Aggiungi i punti dello statuto
              </Button>
            )}
            {m.topics.trim() && (
              <Button
                size="sm"
                variant="secondary"
                onClick={() =>
                  addItems(
                    m.topics
                      .split(/\r?\n/)
                      .map((l) => l.replace(/^[-*•\d.)\s]+/, '').trim())
                      .filter((l) => l.length > 2)
                      .map((title) => ({ title: title.charAt(0).toUpperCase() + title.slice(1), source: 'manual' as const })),
                  )
                }
              >
                Punti dalle cose da discutere
              </Button>
            )}
            {providers.map((p) => (
              <Button key={p} size="sm" icon={Sparkles} loading={busy === `suggest-${p}`} onClick={() => suggest(p)}>
                Suggerisci con {NAME[p]}
              </Button>
            ))}
          </div>
        }
      >
        {context && context.ruleItems.length > 0 && (
          <ul className="mb-3 text-label text-fg-muted">
            {context.ruleItems.map((i) => (
              <li key={i.title}>
                Dallo statuto: {i.title}
                {i.article ? ` (${i.article})` : ''}
                {i.note ? `. ${i.note}` : ''}
              </li>
            ))}
          </ul>
        )}
        {m.agenda.length === 0 ? (
          <p className="text-body text-fg-muted">Nessun punto. Si delibera solo su quello che è scritto nell’avviso.</p>
        ) : (
          <ol className="flex flex-col gap-2">
            {m.agenda.map((a, i) => (
              <li key={i} className="flex items-start gap-2">
                <span className="pt-2 text-label font-semibold">{i + 1}.</span>
                <div className="flex-1">
                  <Input value={a.title} aria-label={`Punto ${i + 1}`} onChange={(e) => set('agenda', m.agenda.map((x, j) => (j === i ? { ...x, title: e.target.value } : x)))} />
                  {(a.article || a.note) && (
                    <p className="mt-0.5 text-caption text-fg-muted">
                      {a.source === 'claude' ? 'Da Claude' : a.source === 'gemini' ? 'Da Gemini' : a.source === 'rule' ? 'Dallo statuto' : ''}
                      {a.article ? ` · ${a.article}` : ''}
                      {a.note ? ` · ${a.note}` : ''}
                    </p>
                  )}
                </div>
                <IconButton icon={ArrowUp} label="Su" size="sm" onClick={() => moveItem(i, -1)} />
                <IconButton icon={ArrowDown} label="Giù" size="sm" onClick={() => moveItem(i, 1)} />
                <IconButton icon={Trash2} label="Togli" size="sm" onClick={() => set('agenda', m.agenda.filter((_, j) => j !== i))} />
              </li>
            ))}
          </ol>
        )}
        <div className="mt-3 flex justify-between gap-2">
          <Button size="sm" variant="ghost" icon={Plus} onClick={() => set('agenda', [...m.agenda, { title: 'Nuovo punto', source: 'manual' }])}>
            Aggiungi un punto
          </Button>
          <Button size="sm" loading={busy === 'save'} onClick={() => save()}>
            Salva l’ordine del giorno
          </Button>
        </div>
        {aiNote}
        {!saved && providers.length > 0 && <p className="text-caption text-fg-muted">Il suggerimento salva prima la proposta.</p>}

        {suggestion && (
          <div className="mt-4 rounded-md border border-border bg-surface-sunken p-3">
            <p className="text-label font-semibold">Proposta di {NAME[suggestion.from]}</p>
            <ol className="mt-2 flex flex-col gap-2">
              {suggestion.items.map((s, i) => (
                <li key={i} className="flex items-start justify-between gap-2">
                  <span>
                    <span className="text-body">
                      {i + 1}. {s.title}
                    </span>
                    <span className="block text-caption text-fg-muted">
                      {s.why}
                      {s.article ? ` · ${s.article}` : ''}
                    </span>
                  </span>
                  <Button size="sm" variant="ghost" onClick={() => addItems([{ title: s.title, article: s.article, note: s.why, source: suggestion.from }])}>
                    Aggiungi
                  </Button>
                </li>
              ))}
            </ol>
            {suggestion.remarks && <p className="mt-2 text-label">{suggestion.remarks}</p>}
            <div className="mt-3 flex gap-2">
              <Button size="sm" onClick={() => (set('agenda', suggestion.items.map((s) => ({ title: s.title, article: s.article, note: s.why, source: suggestion.from }))), setSuggestion(null))}>
                Usa tutta la proposta
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setSuggestion(null)}>
                Chiudi
              </Button>
            </div>
            <p className="mt-2 text-caption text-fg-muted">Ricordati di salvare. I termini di invio non li decide il modello: sono quelli calcolati sopra.</p>
          </div>
        )}
      </Card>

      {saved && (
        <Card
          title="Verbale"
          description={m.body === 'assembly' ? 'Firmato da Presidente e Segretario, consultabile dai soci (art. 7.11).' : 'Firmato da Presidente e Segretario, approvato dal Consiglio di volta in volta (art. 8.16).'}
          actions={meeting.minutesApproved ? <Badge tone="success">Approvato</Badge> : meeting.minutes ? <Badge tone="warning">Bozza</Badge> : undefined}
        >
          <div className="grid gap-3">
            <Field label="Presenti, assenti e deleghe" help="Scrivi i nomi come vanno nel verbale. Con Claude o Gemini questi nomi vengono inviati al fornitore; con la bozza semplice no.">
              <Textarea rows={4} value={m.attendees} disabled={meeting.minutesApproved} onChange={(e) => set('attendees', e.target.value)} />
            </Field>
            <Field label="Appunti della riunione" help="Interventi, proposte, voti per ogni punto. Inizia le righe con il numero del punto (“1.”, “2.”) e la bozza semplice le mette al posto giusto.">
              <Textarea rows={8} value={m.notes} disabled={meeting.minutesApproved} onChange={(e) => set('notes', e.target.value)} />
            </Field>
            <div className="flex flex-wrap items-center gap-2">
              {providers.map((p) => (
                <Button key={p} icon={Sparkles} disabled={meeting.minutesApproved} loading={busy === `draft-${p}`} onClick={() => draft(p)}>
                  Bozza con {NAME[p]}
                </Button>
              ))}
              <Button variant="secondary" icon={FileText} disabled={meeting.minutesApproved} loading={busy === 'draft-plain'} onClick={() => draft('plain')}>
                Bozza semplice (senza AI)
              </Button>
              <Link href="/admin/riunioni/impostazioni" className="text-label text-primary">
                Modello di verbale
              </Link>
            </div>
            {aiNote}
            <Field label="Testo del verbale">
              <Textarea rows={18} value={m.minutes} disabled={meeting.minutesApproved} onChange={(e) => set('minutes', e.target.value)} className="font-mono" />
            </Field>
          </div>
          <div className="mt-3 flex flex-wrap justify-end gap-2">
            {m.minutes && (
              <Button variant="ghost" icon={Copy} onClick={() => navigator.clipboard.writeText(m.minutes).then(() => toast.success('Copiato.'))}>
                Copia
              </Button>
            )}
            {!meeting.minutesApproved && (
              <Button variant="secondary" loading={busy === 'save'} onClick={() => save()}>
                Salva il verbale
              </Button>
            )}
            {meeting.minutesApproved ? (
              <Button variant="ghost" onClick={() => window.confirm('Togliere l’approvazione per modificare il verbale?') && run('approve', () => setMinutesApprovedAction(meeting.id!, false))}>
                Togli l’approvazione
              </Button>
            ) : (
              <Button
                disabled={!meeting.minutes}
                loading={busy === 'approve'}
                onClick={() => window.confirm('Segnare il verbale come approvato e firmato? Dopo non si modifica più, a meno di togliere l’approvazione.') && run('approve', () => setMinutesApprovedAction(meeting.id!, true))}
              >
                Segna come approvato
              </Button>
            )}
            {meeting.minutesApproved && m.body === 'assembly' && (
              <Button variant="secondary" loading={busy === 'pubmin'} onClick={() => run('pubmin', () => publishMinutesAction(meeting.id!), () => toast.success('Verbale in bacheca soci.'))}>
                {meeting.minutesPostId ? 'Aggiorna in bacheca soci' : 'Pubblica in bacheca soci'}
              </Button>
            )}
          </div>
          {!meeting.minutesApproved && meeting.minutes !== m.minutes && <p className="mt-1 text-right text-caption text-warning">Modifiche non salvate.</p>}
        </Card>
      )}
    </div>
  );
}
