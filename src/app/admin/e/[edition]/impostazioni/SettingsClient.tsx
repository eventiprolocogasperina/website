'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import ImageUpload from '@/components/admin/ImageUpload';
import { ArchivedNotice } from '@/components/admin/edition/common';
import {
  AnnotatedSection,
  Button,
  Card,
  ConfirmDialog,
  ContextualSaveBar,
  DatePicker,
  Field,
  Input,
  PageHeader,
  RadioGroup,
  Select,
  StatusBadge,
  Textarea,
  toast,
} from '@/components/ui';
import { formatDateTime } from '@/lib/dates';
import type { EditionStatus } from '@/server/domain/editions/types';
import type { ClosingChecklist } from '@/server/domain/editions/closing';
import type { ModuleView } from '@/server/domain/editions/modules';
import { changeStatusAction, setSetupKindAction, updateEditionAction } from '../actions';
import { ClosingSection } from './ClosingSection';
import { CATEGORY_LABELS, EVENT_CATEGORIES } from '@/lib/public/editions';
import type { UpdateEditionInput } from '@/server/domain/editions';
import { ModulesSection, type ModuleFieldOptions } from './ModulesSection';

type Form = {
  title: string;
  subtitle: string;
  location: string;
  coverImage: string;
  seriesId: string;
  startsDate: string;
  startsTime: string;
  endsDate: string;
  endsTime: string;
  publicPageMode: 'generic' | 'landing';
  category: string;
};
type Transition = { to: EditionStatus; label: string; description: string; typeToConfirm: boolean; disabledReason: string | null };
type EditionInfo = { slug: string; title: string; status: EditionStatus; readOnly: boolean; concludedAt: string | null; archivedAt: string | null; posOnly: boolean };

const NONE = '__nessuno';

export function SettingsClient({
  edition,
  initial,
  formats,
  transitions,
  modules,
  moduleOptions,
  canManageModules,
  closing,
  canSkipChecks,
}: {
  edition: EditionInfo;
  initial: Form;
  formats: Array<{ id: string; name: string; landingPath: string | null }>;
  transitions: Transition[];
  modules: ModuleView[];
  moduleOptions: ModuleFieldOptions;
  canManageModules: boolean;
  closing: ClosingChecklist | null;
  canSkipChecks: boolean;
}) {
  const router = useRouter();
  const [form, setForm] = useState(initial);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [pending, setPending] = useState<Transition | null>(null);
  const [reason, setReason] = useState('');
  const [converting, setConverting] = useState(false);
  const dirty = JSON.stringify(form) !== JSON.stringify(initial);
  const set = (patch: Partial<Form>) => setForm((f) => ({ ...f, ...patch }));
  const ro = edition.readOnly;
  const format = formats.find((f) => f.id === form.seriesId);

  async function save() {
    setSaving(true);
    setError('');
    const res = await updateEditionAction(edition.slug, {
      ...form,
      seriesId: form.seriesId || null,
      startsDate: form.startsDate || null,
      startsTime: form.startsDate ? form.startsTime || '00:00' : null,
      endsDate: form.endsDate || null,
      endsTime: form.endsDate ? form.endsTime || '23:59' : null,
      category: (form.category || null) as UpdateEditionInput['category'],
    });
    setSaving(false);
    if (!res.ok) return setError(res.error);
    toast.success('Impostazioni salvate');
    router.refresh();
  }

  async function changeStatus() {
    const res = await changeStatusAction(edition.slug, pending!.to, reason || null);
    if (!res.ok) {
      toast.error(res.error);
      throw new Error(res.error);
    }
    toast.success(`Stato aggiornato: ${pending!.label.toLowerCase()}`);
    setReason('');
    router.refresh();
  }

  /** "Trasforma in edizione completa": da solo cassa a con vendite, le vendite fatte restano. */
  async function convertToFull() {
    const res = await setSetupKindAction(edition.slug, 'sales');
    if (!res.ok) {
      toast.error(res.error);
      throw new Error(res.error);
    }
    toast.success('Ora è un’edizione completa: completa pagina e biglietti dalla procedura guidata');
    router.push(`/admin/e/${edition.slug}`);
  }

  return (
    <>
      <ContextualSaveBar dirty={dirty} saving={saving} onSave={save} onDiscard={() => (setForm(initial), setError(''))} />
      <PageHeader title="Impostazioni" badge={<StatusBadge status={edition.status} />} subtitle={edition.title} />
      {ro && <ArchivedNotice />}
      {error && (
        <p role="alert" className="rounded-lg bg-danger-bg px-4 py-3 text-body text-danger">
          {error}
        </p>
      )}
      <Card>
        <AnnotatedSection title="Generale" description="Come si chiama l’edizione, dove e quando si svolge.">
          <div className="flex flex-col gap-4">
            <Field label="Titolo" required>
              <Input value={form.title} onChange={(e) => set({ title: e.target.value })} disabled={ro} />
            </Field>
            <Field label="Sottotitolo">
              <Input value={form.subtitle} onChange={(e) => set({ subtitle: e.target.value })} disabled={ro} placeholder="Es. Il villaggio delle zucche" />
            </Field>
            <Field label="Luogo">
              <Input value={form.location} onChange={(e) => set({ location: e.target.value })} disabled={ro} />
            </Field>
            <div className="grid gap-4 sm:grid-cols-[1fr_8rem]">
              <Field label="Inizio">
                <DatePicker value={form.startsDate} onValueChange={(startsDate) => set({ startsDate })} disabled={ro} />
              </Field>
              <Field label="Ora">
                <Input type="time" value={form.startsTime} onChange={(e) => set({ startsTime: e.target.value })} disabled={ro || !form.startsDate} />
              </Field>
            </div>
            <div className="grid gap-4 sm:grid-cols-[1fr_8rem]">
              <Field label="Fine">
                <DatePicker value={form.endsDate} onValueChange={(endsDate) => set({ endsDate })} disabled={ro} />
              </Field>
              <Field label="Ora">
                <Input type="time" value={form.endsTime} onChange={(e) => set({ endsTime: e.target.value })} disabled={ro || !form.endsDate} />
              </Field>
            </div>
            <Field label="Immagine di copertina" help="La foto della card nel calendario e in home: caricala o incolla un indirizzo (Cloudinary o /img/…).">
              {ro ? (
                form.coverImage && <img src={form.coverImage} alt="" className="max-h-48 rounded-lg object-cover" />
              ) : (
                <ImageUpload value={form.coverImage} onChange={(coverImage) => set({ coverImage })} folder="pro-loco-gasperina/edizioni" label="Copertina" />
              )}
            </Field>
            <Field label="Format" help="Le edizioni dello stesso format condividono la pagina pubblica e l’archivio.">
              <Select
                value={form.seriesId || NONE}
                onValueChange={(v) => set({ seriesId: v === NONE ? '' : v })}
                disabled={ro}
                options={[{ value: NONE, label: 'Nessuno (evento singolo)' }, ...formats.map((f) => ({ value: f.id, label: f.name }))]}
              />
            </Field>
            <Field label="Categoria" help="Serve al filtro del calendario /eventi.">
              <Select
                value={form.category || NONE}
                onValueChange={(v) => set({ category: v === NONE ? '' : v })}
                disabled={ro}
                options={[{ value: NONE, label: 'Nessuna' }, ...EVENT_CATEGORIES.map((c) => ({ value: c, label: CATEGORY_LABELS[c] }))]}
              />
            </Field>
            <Field label="Slug" help="Non si può cambiare: lo usano ruoli, dispositivi e indirizzi.">
              <Input value={edition.slug} disabled readOnly />
            </Field>
          </div>
        </AnnotatedSection>

        <AnnotatedSection title="Pagina pubblica" description="Come appare l’edizione sul sito. Con il sito nuovo acceso, la scheda nel calendario porta alla pagina dedicata.">
          <RadioGroup
            aria-label="Pagina pubblica"
            value={form.publicPageMode}
            onValueChange={(v) => set({ publicPageMode: v as Form['publicPageMode'] })}
            disabled={ro}
            options={[
              { value: 'generic', label: 'Scheda nel calendario', description: 'La pagina standard degli eventi, in /eventi.' },
              {
                value: 'landing',
                label: 'Pagina dedicata',
                description: format?.landingPath ? `Una pagina a blocchi con lo stile del format, in ${format.landingPath}.` : 'Una pagina a blocchi con il suo indirizzo. Serve un format con una pagina pubblica.',
              },
            ]}
          />
        </AnnotatedSection>

        <AnnotatedSection
          title="Stato"
          description="Il ciclo di vita dell’edizione: bozza, pubblicata, in vendita, in corso, conclusa, archiviata. “Esaurita” scatta da sola quando i posti finiscono e si toglie se se ne liberano."
        >
          <div className="flex flex-col gap-3">
            {edition.posOnly && (
              <div className="flex flex-col gap-2 rounded-lg border border-border bg-surface-sunken px-3 py-2 text-body">
                <p>
                  <span className="font-medium">Edizione solo cassa.</span> Non compare sul sito e non vende online: dalla bozza si apre direttamente la cassa.
                </p>
                {!ro && (
                  <Button variant="secondary" size="sm" className="self-start" onClick={() => setConverting(true)} disabled={dirty}>
                    Trasforma in edizione completa
                  </Button>
                )}
              </div>
            )}
            <p className="flex flex-wrap items-center gap-2 text-body">
              Stato attuale: <StatusBadge status={edition.status} />
              {edition.concludedAt && <span className="text-label text-muted">conclusa il {formatDateTime(edition.concludedAt)}</span>}
              {edition.archivedAt && <span className="text-label text-muted">· archiviata il {formatDateTime(edition.archivedAt)}</span>}
            </p>
            {transitions.length > 0 ? (
              <div className="flex flex-wrap gap-2">
                {transitions.map((t, i) => (
                  <Button
                    key={t.to}
                    variant={i === 0 && t.to !== 'archived' ? 'primary' : 'secondary'}
                    onClick={() => setPending(t)}
                    disabled={dirty || !!t.disabledReason}
                    title={t.disabledReason ?? undefined}
                  >
                    {t.label}
                  </Button>
                ))}
              </div>
            ) : (
              !ro && <p className="text-label text-muted">Non hai i permessi per cambiare lo stato.</p>
            )}
            {dirty && transitions.length > 0 && <p className="text-label text-muted">Salva le modifiche prima di cambiare lo stato.</p>}
            {transitions
              .filter((t) => t.disabledReason)
              .map((t) => (
                <p key={t.to} className="text-label text-muted">
                  {t.disabledReason}
                </p>
              ))}
          </div>
        </AnnotatedSection>

        {closing && (
          <AnnotatedSection
            title="Chiusura e archivio"
            description="I controlli prima di archiviare: cassa, ordini, rimborsi, rendiconto e quelli dei moduli attivi. Solo owner e admin possono saltarne uno, scrivendo il motivo."
          >
            <ClosingSection edition={edition.slug} list={closing} canSkip={canSkipChecks} readOnly={ro} />
          </AnnotatedSection>
        )}

        <AnnotatedSection title="Moduli" description="Funzioni in più per questa edizione. Spegnere un modulo non cancella niente: dati e impostazioni tornano quando lo riaccendi.">
          <ModulesSection edition={edition.slug} modules={modules} options={moduleOptions} disabled={ro || !canManageModules} />
        </AnnotatedSection>
      </Card>

      {pending && (
        <ConfirmDialog
          open
          onOpenChange={(o) => !o && setPending(null)}
          title={`${pending.label}: ${edition.title}?`}
          description={pending.description}
          confirmLabel={pending.label}
          tone={pending.to === 'archived' || pending.to === 'suspended' || pending.to === 'concluded' ? 'danger' : 'primary'}
          confirmText={pending.typeToConfirm ? edition.title : undefined}
          onConfirm={changeStatus}
        >
          {(pending.to === 'suspended' || pending.to === 'archived' || pending.to === 'concluded') && (
            <Field label="Motivo" help="Resta nel registro attività.">
              <Textarea value={reason} onChange={(e) => setReason(e.target.value)} rows={2} />
            </Field>
          )}
        </ConfirmDialog>
      )}
      {converting && (
        <ConfirmDialog
          open
          onOpenChange={(o) => !o && setConverting(false)}
          title={`Trasformare ${edition.title} in edizione completa?`}
          description={
            edition.status === 'draft'
              ? 'Si aggiungono i passi di biglietti online, pagina e regolamento. Casse, prodotti e vendite restano come sono.'
              : 'L’edizione compare subito sul sito con il suo stato attuale. Si aggiungono i passi di biglietti online, pagina e regolamento; casse, prodotti e vendite restano come sono.'
          }
          confirmLabel="Trasforma"
          tone="primary"
          onConfirm={convertToFull}
        />
      )}
    </>
  );
}
