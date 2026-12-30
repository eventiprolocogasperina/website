'use client';

import { LayoutTemplate, Layers, Plus } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';
import { EditionDot } from '@/components/admin/shell/EditionDot';
import { Button, ConfirmDialog, DataTable, dataTableColumns, EmptyState, Field, Input, PageHeader, RadioGroup, Sheet, SheetContent, Switch, Textarea, toast } from '@/components/ui';
import type { SeriesRow } from '@/server/domain/editions/series';
import { deleteSeriesAction, saveSeriesAction } from '../edizioni/actions';
import { setPublicV2Action } from './actions';
import { LogoField } from './LogoField';

const DOTS = [
  { value: 'orange', label: 'Arancione' },
  { value: 'blue', label: 'Blu' },
  { value: 'gold', label: 'Oro' },
  { value: 'gray', label: 'Grigio' },
] as const;

export function FormatsClient({ rows, publicV2, canToggle }: { rows: SeriesRow[]; publicV2: boolean; canToggle: boolean }) {
  const router = useRouter();
  const [editing, setEditing] = useState<SeriesRow | 'new' | null>(null);
  const [v2, setV2] = useState(publicV2);
  async function toggleV2(on: boolean) {
    setV2(on);
    const res = await setPublicV2Action(on);
    if (!res.ok) {
      setV2(!on);
      return void toast.error(res.error);
    }
    toast.success(on ? 'Pagine nuove accese su /zuccaland e /assaggia-e-passeggia' : 'Tornate le pagine di prima');
    router.refresh();
  }
  const columns = useMemo(() => {
    const col = dataTableColumns<SeriesRow>();
    return [
      col.accessor('name', {
        header: 'Format',
        meta: { label: 'Format' },
        size: 260,
        cell: (c) => (
          <span className="flex items-center gap-2">
            <EditionDot dot={c.row.original.dot} />
            <span className="font-medium text-fg">{c.getValue()}</span>
          </span>
        ),
      }),
      col.accessor('slug', { header: 'Slug', meta: { label: 'Slug' }, size: 200 }),
      col.accessor('landingPath', { header: 'Pagina pubblica', meta: { label: 'Pagina pubblica' }, size: 200, cell: (c) => c.getValue() ?? <span className="text-muted">Nessuna</span> }),
      col.accessor('editions', {
        header: 'Edizioni',
        meta: { label: 'Edizioni' },
        size: 100,
        cell: (c) => (
          <Link href={`/admin/edizioni?format=${c.row.original.slug}`} className="text-primary underline-offset-2 hover:underline" onClick={(e) => e.stopPropagation()}>
            {c.getValue()}
          </Link>
        ),
      }),
      col.display({
        id: 'page',
        header: 'Pagina',
        meta: { label: 'Pagina' },
        size: 160,
        cell: (c) => (
          <Link href={`/admin/format/${c.row.original.slug}/pagina`} className="inline-flex items-center gap-1 text-primary underline-offset-2 hover:underline" onClick={(e) => e.stopPropagation()}>
            <LayoutTemplate size={15} aria-hidden /> Modifica
          </Link>
        ),
      }),
    ];
  }, []);

  return (
    <>
      <PageHeader
        title="Format"
        count={rows.length}
        back={{ href: '/admin/edizioni', label: 'Edizioni' }}
        subtitle="Gli eventi che si ripetono ogni anno. Ogni format ha la sua pagina pubblica stabile e raccoglie le edizioni."
        primaryAction={
          <Button icon={Plus} onClick={() => setEditing('new')}>
            Nuovo format
          </Button>
        }
      />
      {canToggle && (
        <div className="mb-4 rounded-lg border border-border bg-surface px-4 py-3">
          <Switch
            label="Pagine nuove del sito"
            description="Acceso: /zuccaland e /assaggia-e-passeggia mostrano le pagine a blocchi (edizione in corso o fuori stagione). Spento: le pagine di oggi. Da accendere dopo il 25 ottobre, quando Zuccaland 2026 ha finito di vendere."
            checked={v2}
            onCheckedChange={toggleV2}
          />
        </div>
      )}
      <DataTable
        label="Format"
        data={rows}
        columns={columns}
        getRowId={(r) => r.id}
        onRowClick={setEditing}
        empty={<EmptyState icon={Layers} title="Nessun format ancora" description="Un format raccoglie le edizioni di un evento che si ripete, come Zuccaland." action={<Button onClick={() => setEditing('new')}>Nuovo format</Button>} />}
      />
      {editing && <FormatSheet row={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
    </>
  );
}

function FormatSheet({ row, onClose }: { row: SeriesRow | null; onClose: () => void }) {
  const router = useRouter();
  const [form, setForm] = useState({
    name: row?.name ?? '',
    slug: row?.slug ?? '',
    description: row?.description ?? '',
    landingPath: row?.landingPath ?? '',
    dot: row?.dot ?? 'gray',
    logo: row?.logo ?? null,
    logoOnDark: row?.logoOnDark ?? null,
    emailCover: row?.emailCover ?? null,
  });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const set = (patch: Partial<typeof form>) => setForm((f) => ({ ...f, ...patch }));

  async function remove() {
    const res = await deleteSeriesAction(row!.id);
    if (!res.ok) {
      toast.error(res.error);
      throw new Error('stop');
    }
    toast.success('Format eliminato');
    onClose();
    router.refresh();
  }

  async function submit() {
    setBusy(true);
    setError('');
    const res = await saveSeriesAction(row?.id ?? null, form);
    setBusy(false);
    if (!res.ok) return setError(res.error);
    toast.success(row ? 'Format salvato' : 'Format creato');
    onClose();
    router.refresh();
  }

  return (
    <Sheet open onOpenChange={(o) => !o && onClose()}>
      <SheetContent
        title={row ? row.name : 'Nuovo format'}
        footer={
          <>
            {row && (
              <Button
                variant="danger"
                className="mr-auto"
                disabled={row.editions > 0}
                title={row.editions > 0 ? 'Il format ha delle edizioni: elimina o sposta prima quelle.' : undefined}
                onClick={() => setConfirmDelete(true)}
              >
                Elimina
              </Button>
            )}
            <Button variant="secondary" onClick={onClose}>
              Annulla
            </Button>
            <Button onClick={submit} loading={busy}>
              Salva
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-4">
          <Field label="Nome" required>
            <Input value={form.name} onChange={(e) => set({ name: e.target.value })} placeholder="Es. Zuccaland" />
          </Field>
          <Field label="Slug" required help={row && row.editions > 0 ? 'Il format ha già delle edizioni: lo slug non si cambia più.' : 'Lettere minuscole, numeri e trattini.'}>
            <Input value={form.slug} onChange={(e) => set({ slug: e.target.value.toLowerCase() })} disabled={!!row && row.editions > 0} />
          </Field>
          <Field label="Descrizione">
            <Textarea value={form.description} onChange={(e) => set({ description: e.target.value })} rows={3} />
          </Field>
          <Field label="Pagina pubblica" help="Il percorso stabile sul sito, es. /zuccaland. Vuoto se il format non ha una pagina sua.">
            <Input value={form.landingPath} onChange={(e) => set({ landingPath: e.target.value })} placeholder="/nome-del-format" />
          </Field>
          <Field label="Colore nell’admin">
            <RadioGroup
              orientation="horizontal"
              value={form.dot}
              onValueChange={(v) => set({ dot: v as typeof form.dot })}
              options={DOTS.map((d) => ({ value: d.value, label: <span className="flex items-center gap-1.5"><EditionDot dot={d.value} /> {d.label}</span> }))}
            />
          </Field>
          <LogoField
            label="Logo"
            help="Compare nelle pagine d’acquisto, di conferma e in “I miei biglietti”. Meglio un PNG trasparente. Senza logo si vede quello della Pro Loco."
            value={form.logo}
            onChange={(logo) => set({ logo })}
          />
          <LogoField
            label="Logo su fondo scuro"
            help="Per la testata scura del PDF dei biglietti, di solito la versione bianca. Se manca si usa il logo normale."
            value={form.logoOnDark}
            onChange={(logoOnDark) => set({ logoOnDark })}
            dark
          />
          <LogoField
            label="Foto per le email dei biglietti"
            help="In testa all’email con i biglietti e alle altre email delle edizioni. Meglio orizzontale, con le decorazioni dell’evento. Ogni edizione può sceglierne un’altra nelle sue impostazioni."
            value={form.emailCover}
            onChange={(emailCover) => set({ emailCover })}
          />
          {error && (
            <p role="alert" className="text-body text-danger">
              {error}
            </p>
          )}
          {row && row.editions > 0 && <p className="text-label text-muted">Per eliminare il format elimina o sposta prima le sue {row.editions} edizioni.</p>}
        </div>
      </SheetContent>
      {row && (
        <ConfirmDialog
          open={confirmDelete}
          onOpenChange={setConfirmDelete}
          title={`Eliminare il format “${row.name}”?`}
          description="Il format e la sua pagina fuori stagione spariscono dall’admin e dal sito. Non si può annullare."
          confirmLabel="Elimina definitivamente"
          confirmText={row.name}
          onConfirm={remove}
        />
      )}
    </Sheet>
  );
}
