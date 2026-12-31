'use client';

import { Download, Mail, Plus, UserCheck, Users } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Badge, type BadgeTone, Button, ButtonLink, Card, Checkbox, EmptyState, Field, Input, KeyValue, Select, Sheet, SheetContent, Stat, Tabs, Textarea, toast } from '@/components/ui';
import { formatDate } from '@/lib/dates';
import { formatMoney } from '@/lib/money';
import { FEE_METHOD_LABELS, FEE_STATUS_LABELS, MEMBER_STATUS_LABELS, type MemberStatus } from '@/lib/soci/rules';
import type { MemberRow } from '@/server/domain/soci';
import { taxCodeAction } from '@/server/public/soci-actions';
import { addMemberAction, admitMemberAction, setReapplyAction, endMembershipAction, recordFeeAction, refundFeeAction, rejectMemberAction, resendLinkAction, updateMemberAction } from './actions';

const TONES: Record<MemberStatus, BadgeTone> = { awaiting_payment: 'warning', applied: 'info', admitted: 'success', rejected: 'neutral', withdrawn: 'neutral', excluded: 'danger' };

type Person = {
  firstName: string;
  lastName: string;
  birthPlace: string;
  birthProvince: string;
  birthDate: string;
  taxCode: string;
  city: string;
  province: string;
  postalCode: string;
  address: string;
  streetNumber: string;
  phone: string;
  email: string;
  memberType: 'ordinario' | 'sostenitore';
  wantsPaperCard: boolean;
};

const EMPTY: Person = { firstName: '', lastName: '', birthPlace: '', birthProvince: '', birthDate: '', taxCode: '', city: 'Gasperina', province: 'CZ', postalCode: '88060', address: '', streetNumber: '', phone: '', email: '', memberType: 'ordinario', wantsPaperCard: false };

const toPerson = (r: MemberRow): Person => ({
  firstName: r.firstName,
  lastName: r.lastName,
  birthPlace: r.birthPlace,
  birthProvince: r.birthProvince ?? '',
  birthDate: r.birthDate,
  taxCode: r.taxCode,
  city: r.city,
  province: r.province ?? '',
  postalCode: r.postalCode ?? '',
  address: r.address,
  streetNumber: r.streetNumber ?? '',
  phone: r.phone,
  email: r.email,
  memberType: r.memberType === 'sostenitore' ? 'sostenitore' : 'ordinario',
  wantsPaperCard: r.wantsPaperCard,
});

function PersonFields({ value, onChange }: { value: Person; onChange: (p: Person) => void }) {
  const [sex, setSex] = useState<'' | 'M' | 'F'>('');
  const [cfNote, setCfNote] = useState('');
  const calcola = async () => {
    if (!sex) return setCfNote('Scegli il sesso.');
    const res = await taxCodeAction({ firstName: value.firstName, lastName: value.lastName, birthDate: value.birthDate, birthPlace: value.birthPlace, birthProvince: value.birthProvince, sex });
    if (!res.ok) return setCfNote(res.error);
    onChange({ ...value, taxCode: res.data.code });
    setCfNote(res.data.code === value.taxCode ? 'Coincide con quello calcolato.' : 'Calcolato: per le omocodie può essere diverso, confrontalo con la tessera sanitaria.');
  };
  const f = (k: keyof Person, label: string, opts: { type?: string; required?: boolean } = {}) => (
    <Field label={label} required={opts.required}>
      <Input type={opts.type ?? 'text'} value={String(value[k])} onChange={(e) => onChange({ ...value, [k]: e.target.value })} />
    </Field>
  );
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      {f('firstName', 'Nome', { required: true })}
      {f('lastName', 'Cognome', { required: true })}
      {f('birthPlace', 'Luogo di nascita', { required: true })}
      {f('birthProvince', 'Provincia di nascita')}
      {f('birthDate', 'Data di nascita', { type: 'date', required: true })}
      <Field label="Sesso (per calcolare il codice fiscale)">
        <Select value={sex} onValueChange={(v) => setSex(v as 'M' | 'F')} placeholder="—" options={[{ value: 'F', label: 'Femmina' }, { value: 'M', label: 'Maschio' }]} />
      </Field>
      <div>
        {f('taxCode', 'Codice fiscale', { required: true })}
        <p className="mt-1 text-label text-muted">
          {cfNote}{' '}
          <button type="button" className="font-semibold text-primary underline" onClick={() => void calcola()}>Calcola dai dati</button>
        </p>
      </div>
      {f('address', 'Indirizzo', { required: true })}
      {f('streetNumber', 'Civico')}
      {f('city', 'Comune', { required: true })}
      {f('postalCode', 'CAP')}
      {f('province', 'Provincia')}
      {f('phone', 'Telefono', { required: true })}
      {f('email', 'Email', { type: 'email', required: true })}
      <Field label="Tipo di socio">
        <Select value={value.memberType} onValueChange={(v) => onChange({ ...value, memberType: v as Person['memberType'] })} options={[{ value: 'ordinario', label: 'Ordinario' }, { value: 'sostenitore', label: 'Sostenitore' }]} />
      </Field>
      <Checkbox className="sm:col-span-2" label="Vuole la tessera UNPLI cartacea" checked={value.wantsPaperCard} onCheckedChange={(c) => onChange({ ...value, wantsPaperCard: c })} />
    </div>
  );
}

function useRun() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  return {
    busy,
    async run<T>(fn: () => Promise<{ ok: true; data?: T } | { ok: false; error: string }>, success: string | ((d: T | undefined) => string)) {
      setBusy(true);
      const res = await fn();
      setBusy(false);
      if (!res.ok) {
        toast.error(res.error);
        return false;
      }
      toast.success(typeof success === 'string' ? success : success(res.data));
      router.refresh();
      return true;
    },
  };
}

function NewMemberSheet({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const [person, setPerson] = useState<Person>(EMPTY);
  const [admitted, setAdmitted] = useState(true);
  const [admittedOn, setAdmittedOn] = useState('');
  const { busy, run } = useRun();
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        title="Nuovo socio"
        description="Per una domanda su carta o un socio già ammesso. La quota si registra dopo, dalla scheda del socio."
        size="lg"
        footer={
          <Button
            disabled={busy}
            onClick={async () => {
              const ok = await run(() => addMemberAction({ ...person, admitted, admittedOn: admittedOn || null }), 'Socio inserito');
              if (ok) {
                setPerson(EMPTY);
                onOpenChange(false);
              }
            }}
          >
            Salva
          </Button>
        }
      >
        <div className="flex flex-col gap-4">
          <PersonFields value={person} onChange={setPerson} />
          <Checkbox label="Già ammesso dal Consiglio direttivo (riceve subito il numero)" checked={admitted} onCheckedChange={setAdmitted} />
          {admitted && (
            <Field label="Data della delibera" help="Vuota = oggi.">
              <Input type="date" value={admittedOn} onChange={(e) => setAdmittedOn(e.target.value)} />
            </Field>
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}

function MemberSheet({ row, feeYear, onClose }: { row: MemberRow; feeYear: number; onClose: () => void }) {
  const { busy, run } = useRun();
  const [person, setPerson] = useState<Person>(toPerson(row));
  const [card, setCard] = useState(row.paperCardNumber ?? '');
  const [notes, setNotes] = useState(row.notes ?? '');
  const [editing, setEditing] = useState(false);
  const [notify, setNotify] = useState(true);
  const [reason, setReason] = useState('');
  const [feeMethod, setFeeMethod] = useState<'cash' | 'bank_transfer'>('cash');
  const [feeYearSel, setFeeYearSel] = useState(String(row.fees.find((f) => f.status === 'pending')?.year ?? feeYear));
  const [refundNote, setRefundNote] = useState('');
  const open = ['awaiting_payment', 'applied', 'admitted'].includes(row.status);
  const pendingRefund = row.fees.filter((f) => f.status === 'refund_due');

  return (
    <Sheet open onOpenChange={(o) => !o && onClose()}>
      <SheetContent title={`${row.lastName} ${row.firstName}`} description={`${MEMBER_STATUS_LABELS[row.status]}${row.number ? ` · n. ${row.number}` : ''}`} size="lg">
        <div className="flex flex-col gap-5">
          {(row.status === 'applied' || row.status === 'awaiting_payment') && (
            <Card title="Domanda da valutare">
              {row.guardian && (
                <p className={`mb-3 text-label ${row.guardian.confirmedAt ? 'text-muted' : 'font-semibold text-warning'}`}>
                  Minorenne · genitore {row.guardian.name} ({row.guardian.email}):{' '}
                  {row.guardian.confirmedAt ? `ha confermato il ${formatDate(row.guardian.confirmedAt, 'short')}` : 'non ha ancora confermato, non si può ammettere'}
                </p>
              )}
              <p className="mb-3 text-label text-muted">
                {row.status === 'applied'
                  ? 'Quota pagata. Ammettila o respingila come deciso dal Consiglio direttivo.'
                  : 'La quota non è ancora pagata: per ammettere prima segnala pagata qui sotto (contanti o bonifico), poi compare “Ammetti”. Puoi già respingerla.'}
              </p>
              <Checkbox label="Avvisa per email" checked={notify} onCheckedChange={setNotify} />
              <div className="mt-3 flex flex-wrap gap-2">
                <Button icon={UserCheck} disabled={busy || row.status !== 'applied' || (!!row.guardian && !row.guardian.confirmedAt)} onClick={() => run(() => admitMemberAction(row.id, notify), (d) => `Socio ammesso con il numero ${(d as { number: number } | undefined)?.number ?? ''}`).then((ok) => ok && onClose())}>
                  Ammetti
                </Button>
              </div>
              <div className="mt-4 flex flex-col gap-2">
                <Field label="Motivo del rifiuto" help={row.status === 'applied' ? 'Va comunicato a chi ha fatto domanda (art. 23 CTS). La quota passa tra quelle da restituire.' : 'Va comunicato a chi ha fatto domanda (art. 23 CTS). La quota non pagata viene annullata.'}>
                  <Textarea rows={2} value={reason} onChange={(e) => setReason(e.target.value)} />
                </Field>
                <div>
                  <Button variant="danger" disabled={busy || reason.trim().length < 3} onClick={() => run(() => rejectMemberAction({ id: row.id, reason, notify }), 'Domanda respinta').then((ok) => ok && onClose())}>
                    Respingi
                  </Button>
                </div>
              </div>
            </Card>
          )}

          {open && (
            <Card title={row.status === 'awaiting_payment' ? 'Quota da incassare' : 'Registra una quota'}>
              <p className="mb-3 text-label text-muted">Contanti o bonifico: la quota risulta pagata e si crea la ricevuta. Con la carta paga il socio dal sito.</p>
              <div className="grid gap-3 sm:grid-cols-3">
                <Field label="Anno">
                  <Input type="number" value={feeYearSel} onChange={(e) => setFeeYearSel(e.target.value)} />
                </Field>
                <Field label="Metodo">
                  <Select value={feeMethod} onValueChange={(v) => setFeeMethod(v as typeof feeMethod)} options={[{ value: 'cash', label: 'Contanti' }, { value: 'bank_transfer', label: 'Bonifico' }]} />
                </Field>
                <div className="flex items-end">
                  <Button disabled={busy} onClick={() => run(() => recordFeeAction({ memberId: row.id, year: Number(feeYearSel), method: feeMethod }), 'Quota registrata')}>
                    Segna pagata
                  </Button>
                </div>
              </div>
            </Card>
          )}

          {row.status === 'excluded' && (
            <Card title="Nuova domanda">
              <p className="mb-3 text-label text-muted">Per lo statuto (art. 5.2) chi è escluso non può ripresentare domanda. Attivalo solo se il Consiglio lo consente.</p>
              <Checkbox
                label="Può ripresentare la domanda dal sito"
                checked={row.canReapply}
                onCheckedChange={(c) => run(() => setReapplyAction(row.id, !!c), c ? 'Potrà ripresentare la domanda' : 'Non potrà ripresentare la domanda')}
              />
            </Card>
          )}

          {pendingRefund.length > 0 && (
            <Card title="Quota da restituire">
              {pendingRefund.map((f) => (
                <div key={f.id} className="flex flex-col gap-2">
                  <p className="text-label">
                    {f.year} · {formatMoney(f.totalCents)} · {FEE_METHOD_LABELS[f.method ?? ''] ?? f.method} · {f.code}
                  </p>
                  <Field label="Come l’hai restituita" help="Es. storno dal portale Nexi del 30/12, bonifico, contanti.">
                    <Input value={refundNote} onChange={(e) => setRefundNote(e.target.value)} />
                  </Field>
                  <div>
                    <Button disabled={busy || refundNote.trim().length < 3} onClick={() => run(() => refundFeeAction({ feeId: f.id, note: refundNote }), 'Quota segnata come restituita')}>
                      Segna restituita
                    </Button>
                  </div>
                </div>
              ))}
            </Card>
          )}

          <Card title="Quote">
            {row.fees.length ? (
              <ul className="divide-y divide-border">
                {row.fees.map((f) => (
                  <li key={f.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-label">
                    <span>
                      <strong>{f.year}</strong> · {formatMoney(f.totalCents)} · {FEE_STATUS_LABELS[f.status]}
                      {f.method ? ` · ${FEE_METHOD_LABELS[f.method] ?? f.method}` : ''} · <code>{f.code}</code>
                    </span>
                    {f.receipt && (
                      <a href={`/admin/soci/ricevuta/${f.id}`} target="_blank" rel="noopener" className="text-primary hover:underline">
                        Ricevuta {f.receipt}
                      </a>
                    )}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-label text-muted">Nessuna quota.</p>
            )}
          </Card>

          <Card
            title="Dati"
            actions={
              !editing && (
                <Button size="sm" variant="secondary" onClick={() => setEditing(true)}>
                  Modifica
                </Button>
              )
            }
          >
            {editing ? (
              <div className="flex flex-col gap-3">
                <PersonFields value={person} onChange={setPerson} />
                <Field label="Numero tessera UNPLI">
                  <Input value={card} onChange={(e) => setCard(e.target.value)} />
                </Field>
                <Field label="Note interne">
                  <Textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />
                </Field>
                <div className="flex gap-2">
                  <Button disabled={busy} onClick={() => run(() => updateMemberAction({ id: row.id, ...person, paperCardNumber: card, notes }), 'Dati salvati').then((ok) => ok && setEditing(false))}>
                    Salva
                  </Button>
                  <Button variant="secondary" onClick={() => setEditing(false)}>
                    Annulla
                  </Button>
                </div>
              </div>
            ) : (
              <KeyValue
                items={[
                  { label: 'Nato/a', value: `${row.birthPlace}${row.birthProvince ? ` (${row.birthProvince})` : ''}, ${row.birthDate.split('-').reverse().join('/')}` },
                  { label: 'Codice fiscale', value: row.taxCode },
                  { label: 'Residenza', value: `${row.address}${row.streetNumber ? ` ${row.streetNumber}` : ''}, ${row.postalCode ?? ''} ${row.city}${row.province ? ` (${row.province})` : ''}` },
                  { label: 'Telefono', value: row.phone },
                  { label: 'Email', value: row.email },
                  { label: 'Tipo', value: row.memberType },
                  { label: 'Tessera UNPLI', value: row.paperCardNumber ?? (row.wantsPaperCard ? 'Richiesta, da consegnare' : 'Non richiesta') },
                  { label: 'Domanda', value: formatDate(row.appliedAt, 'short') },
                  ...(row.admittedAt ? [{ label: 'Ammissione', value: formatDate(row.admittedAt, 'short') }] : []),
                  ...(row.endedAt ? [{ label: 'Uscita', value: `${formatDate(row.endedAt, 'short')}${row.endReason ? `: ${row.endReason}` : ''}` }] : []),
                  ...(row.notes ? [{ label: 'Note', value: row.notes }] : []),
                ]}
              />
            )}
          </Card>

          {open && (
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="secondary" icon={Mail} disabled={busy} onClick={() => run(() => resendLinkAction(row.id), 'Link all’area soci inviato')}>
                Rimanda il link dell’area soci
              </Button>
            </div>
          )}

          {row.status === 'admitted' && (
            <Card title={row.withdrawalRequestedAt ? 'Recesso richiesto dal socio' : 'Recesso o esclusione'}>
              <Field label="Motivo">
                <Textarea rows={2} value={reason} onChange={(e) => setReason(e.target.value)} placeholder={row.withdrawalRequestedAt ? 'Richiesta del socio dall’area soci' : ''} />
              </Field>
              <div className="mt-2 flex gap-2">
                <Button variant="secondary" disabled={busy || reason.trim().length < 3} onClick={() => run(() => endMembershipAction({ id: row.id, kind: 'withdrawn', reason }), 'Recesso registrato').then((ok) => ok && onClose())}>
                  Registra il recesso
                </Button>
                <Button variant="danger" disabled={busy || reason.trim().length < 3} onClick={() => run(() => endMembershipAction({ id: row.id, kind: 'excluded', reason }), 'Esclusione registrata').then((ok) => ok && onClose())}>
                  Escludi
                </Button>
              </div>
            </Card>
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}

function List({ rows, feeYear, onOpen, empty }: { rows: MemberRow[]; feeYear: number; onOpen: (r: MemberRow) => void; empty: string }) {
  if (!rows.length) return <p className="py-6 text-center text-label text-muted">{empty}</p>;
  return (
    <ul className="divide-y divide-border">
      {rows.map((r) => (
        <li key={r.id}>
          <button type="button" onClick={() => onOpen(r)} className="flex w-full items-center justify-between gap-3 py-3 text-left hover:bg-surface-sunken">
            <span className="min-w-0">
              <span className="font-medium text-fg">
                {r.number ? <span className="tabular-nums text-muted">{r.number}. </span> : null}
                {r.lastName} {r.firstName}
              </span>
              <span className="block truncate text-label text-muted">
                {r.email} · {r.phone}
                {r.wantsPaperCard && !r.paperCardNumber ? ' · tessera cartacea da fare' : ''}
                {r.withdrawalRequestedAt && r.status === 'admitted' ? ' · ha chiesto il recesso' : ''}
              </span>
            </span>
            <span className="flex shrink-0 items-center gap-2">
              {r.status === 'admitted' && <Badge tone={r.paidYears.includes(feeYear) ? 'success' : 'warning'}>{r.paidYears.includes(feeYear) ? `Quota ${feeYear}` : `${feeYear} da pagare`}</Badge>}
              {r.status !== 'admitted' && <Badge tone={TONES[r.status]}>{MEMBER_STATUS_LABELS[r.status]}</Badge>}
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}

export function MembersClient({ rows, feeYear }: { rows: MemberRow[]; feeYear: number }) {
  const [openId, setOpenId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [q, setQ] = useState('');
  const match = (r: MemberRow) => !q.trim() || `${r.firstName} ${r.lastName} ${r.email} ${r.taxCode} ${r.number ?? ''}`.toLowerCase().includes(q.trim().toLowerCase());
  const shown = rows.filter(match);
  const pending = shown.filter((r) => r.status === 'applied' || r.status === 'awaiting_payment');
  const members = shown.filter((r) => r.status === 'admitted');
  const refunds = shown.filter((r) => r.fees.some((f) => f.status === 'refund_due'));
  const out = shown.filter((r) => ['rejected', 'withdrawn', 'excluded'].includes(r.status));
  const current = rows.find((r) => r.id === openId) ?? null;
  const open = (r: MemberRow) => setOpenId(r.id);

  return (
    <div className="flex flex-col gap-4">
      <div className="grid gap-3 sm:grid-cols-3">
        <Stat label={`Soci in regola ${feeYear}`} value={rows.filter((r) => r.status === 'admitted' && r.paidYears.includes(feeYear)).length} help={`${rows.filter((r) => r.status === 'admitted').length} soci in tutto`} />
        <Stat label="Domande da valutare" value={rows.filter((r) => r.status === 'applied').length} help={`${rows.filter((r) => r.status === 'awaiting_payment').length} in attesa della quota`} />
        <Stat label="Quote da restituire" value={rows.filter((r) => r.fees.some((f) => f.status === 'refund_due')).length} />
      </div>
      <Card
        title="Libro soci"
        actions={
          <div className="flex gap-2">
            <ButtonLink href="/admin/soci/esporta" prefetch={false} variant="secondary" size="sm" icon={Download}>
              Scarica CSV
            </ButtonLink>
            <Button size="sm" icon={Plus} onClick={() => setCreating(true)}>
              Nuovo socio
            </Button>
          </div>
        }
      >
        {rows.length === 0 ? (
          <EmptyState icon={Users} title="Ancora nessun socio" description="Le domande fatte dal sito (/iscriviti) arrivano qui. Puoi anche inserire a mano un socio già ammesso." />
        ) : (
          <>
            <Input aria-label="Cerca" placeholder="Cerca per nome, email, codice fiscale o numero" value={q} onChange={(e) => setQ(e.target.value)} className="mb-2" />
            <Tabs
              defaultValue={pending.length ? 'domande' : 'soci'}
              items={[
                { value: 'domande', label: 'Da valutare', count: pending.length, content: <List rows={pending} feeYear={feeYear} onOpen={open} empty="Nessuna domanda da valutare." /> },
                { value: 'soci', label: 'Soci', count: members.length, content: <List rows={members} feeYear={feeYear} onOpen={open} empty="Nessun socio." /> },
                { value: 'rimborsi', label: 'Quote da restituire', count: refunds.length, content: <List rows={refunds} feeYear={feeYear} onOpen={open} empty="Nessuna quota da restituire." /> },
                { value: 'usciti', label: 'Respinti e usciti', count: out.length, content: <List rows={out} feeYear={feeYear} onOpen={open} empty="Nessuno." /> },
              ]}
            />
          </>
        )}
      </Card>
      {current && <MemberSheet key={current.id + current.status + current.fees.length} row={current} feeYear={feeYear} onClose={() => setOpenId(null)} />}
      <NewMemberSheet open={creating} onOpenChange={setCreating} />
    </div>
  );
}
