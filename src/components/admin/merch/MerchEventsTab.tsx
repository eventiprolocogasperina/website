'use client';

import { CalendarPlus, Download } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { bringMerchToEditionAction, importMerchFromProductsAction, linkProductToMerchAction } from '@/app/admin/(org)/merchandising/actions';
import { Button, Card, Checkbox, ConfirmDialog, EmptyState, Field, Input, Select, toast } from '@/components/ui';
import { MERCH_CHANNEL_LABELS } from '@/lib/merch';
import { formatMoney } from '@/lib/money';
import type { LinkableProduct, MerchOverview } from '@/server/domain/merch';
import type { EditionOption } from './MerchClient';

/** Vendite per evento e canale, "Porta a un evento" e collegamento dei prodotti merch già creati negli eventi. */
export function MerchEventsTab({ overview, editions, linkable, canWrite }: { overview: MerchOverview; editions: EditionOption[]; linkable: LinkableProduct[]; canWrite: boolean }) {
  const router = useRouter();
  const [bringing, setBringing] = useState(false);
  const names = new Map(overview.items.map((i) => [i.id, i.name]));
  const variantLabel = new Map(overview.items.flatMap((i) => i.variants.map((v) => [v.id, v.label ? `${i.name} · ${v.label}` : i.name] as const)));

  // Per evento e canale, sommando le varianti dello stesso articolo.
  const groups = new Map<
    string,
    {
      edition: string;
      channel: string;
      items: Map<string, { qty: number; cents: number }>;
    }
  >();
  for (const b of overview.breakdown) {
    const key = `${b.editionSlug}|${b.channel}`;
    const g = groups.get(key) ?? {
      edition: b.editionTitle,
      channel: MERCH_CHANNEL_LABELS[b.channel],
      items: new Map(),
    };
    const it = g.items.get(b.itemId) ?? { qty: 0, cents: 0 };
    it.qty += b.quantity;
    it.cents += b.cents;
    g.items.set(b.itemId, it);
    groups.set(key, g);
  }

  async function link(productId: string, variantId: string) {
    const res = await linkProductToMerchAction(productId, variantId === 'none' ? null : variantId);
    if (!res.ok) return void toast.error(res.error);
    toast.success(variantId === 'none' ? 'Prodotto scollegato' : 'Prodotto collegato: ora conta nella scheda');
    router.refresh();
  }

  return (
    <div className="mt-4 flex flex-col gap-4">
      <Card
        title="Vendite per evento e canale"
        description="Pezzi venduti e incassati: a mano, in cassa e online. Contano i prodotti degli eventi collegati a un articolo."
        actions={
          canWrite && editions.length ? (
            <Button size="sm" variant="secondary" icon={CalendarPlus} onClick={() => setBringing(true)}>
              Porta a un evento
            </Button>
          ) : undefined
        }
        flush
      >
        {groups.size === 0 ? (
          <EmptyState
            icon={CalendarPlus}
            title="Ancora nessuna vendita"
            description="Porta un articolo a un evento: compare nel catalogo dell’edizione e in cassa, e ogni vendita scala il magazzino."
          />
        ) : (
          <table className="w-full text-body">
            <thead className="text-left text-label text-muted">
              <tr>
                <th className="px-4 py-2 font-medium">Dove</th>
                <th className="px-4 py-2 font-medium">Articolo</th>
                <th className="px-4 py-2 text-right font-medium">Pezzi</th>
                <th className="px-4 py-2 text-right font-medium">Incasso</th>
              </tr>
            </thead>
            <tbody>
              {[...groups.values()].flatMap((g) =>
                [...g.items.entries()].map(([itemId, v], i) => (
                  <tr key={`${g.edition}|${g.channel}|${itemId}`} className="border-t border-border">
                    <td className="px-4 py-2">
                      {i === 0 && <span className="text-fg">{g.edition}</span>}
                      {i === 0 && <span className="block text-label text-muted">{g.channel}</span>}
                    </td>
                    <td className="px-4 py-2">{names.get(itemId) ?? '—'}</td>
                    <td className="px-4 py-2 text-right tabular-nums">{v.qty}</td>
                    <td className="px-4 py-2 text-right tabular-nums">{formatMoney(v.cents)}</td>
                  </tr>
                )),
              )}
            </tbody>
          </table>
        )}
      </Card>
      {canWrite && linkable.some((p) => !p.merchVariantId) && <LinkableCard linkable={linkable} variantLabel={variantLabel} onLink={link} onImported={() => router.refresh()} />}
      {bringing && <BringDialog items={overview.items.filter((i) => i.active)} editions={editions} onClose={() => setBringing(false)} onDone={() => router.refresh()} />}
    </div>
  );
}

function BringDialog({ items, editions, onClose, onDone }: { items: MerchOverview['items']; editions: EditionOption[]; onClose: () => void; onDone: () => void }) {
  const [itemId, setItemId] = useState(items[0]?.id ?? '');
  const [edition, setEdition] = useState(editions[0]?.slug ?? '');
  const registers = editions.find((e) => e.slug === edition)?.registers ?? [];
  const limited = registers.filter((r) => r.limited);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  async function confirm() {
    const res = await bringMerchToEditionAction(
      itemId,
      edition,
      [...picked].filter((id) => limited.some((r) => r.id === id)),
    );
    if (!res.ok) return void toast.error(res.error);
    const added = res.data?.added ?? 0;
    const regs = res.data?.registers ?? 0;
    toast.success(
      `${added ? `${added} prodotti aggiunti al catalogo dell’evento` : 'L’articolo era già nel catalogo dell’evento'}${regs ? `, in vendita su ${regs === 1 ? '1 cassa' : `${regs} casse`} in più` : ''}`,
    );
    onClose();
    onDone();
  }
  return (
    <ConfirmDialog
      open
      onOpenChange={(o) => !o && onClose()}
      title="Portare un articolo a un evento?"
      description="Nel catalogo dell’edizione si aggiunge un prodotto di cassa per ogni taglia, con il prezzo di listino. Prezzo, canali e pezzi si cambiano poi nel catalogo dell’edizione."
      confirmLabel="Aggiungi al catalogo"
      onConfirm={confirm}
    >
      <div className="flex flex-col gap-3">
        <Field label="Articolo" required>
          <Select value={itemId} onValueChange={setItemId} options={items.map((i) => ({ value: i.id, label: i.name }))} />
        </Field>
        <Field label="Evento" required>
          <Select value={edition} onValueChange={(v) => (setEdition(v), setPicked(new Set()))} options={editions.map((e) => ({ value: e.slug, label: e.title }))} />
        </Field>
        <div>
          <p className="mb-1 text-label font-medium">Casse</p>
          {registers.length === 0 ? (
            <p className="text-label text-muted">Questo evento non ha ancora casse: quando le crei, quelle che vendono tutto il listino avranno subito l’articolo.</p>
          ) : (
            <ul className="flex flex-col gap-2">
              {registers.map((r) =>
                r.limited ? (
                  <li key={r.id}>
                    <Checkbox
                      label={r.name}
                      description="Vende solo i prodotti scelti: spunta per aggiungere le taglie"
                      checked={picked.has(r.id)}
                      onCheckedChange={(c) =>
                        setPicked((s) => {
                          const n = new Set(s);
                          if (c) n.add(r.id);
                          else n.delete(r.id);
                          return n;
                        })
                      }
                    />
                  </li>
                ) : (
                  <li key={r.id}>
                    <Checkbox label={r.name} description="Vende tutto il listino: avrà l’articolo in automatico" checked disabled />
                  </li>
                ),
              )}
            </ul>
          )}
        </div>
      </div>
    </ConfirmDialog>
  );
}

type Group = { key: string; baseName: string; edition: string; products: LinkableProduct[] };

/** I prodotti merch creati nei cataloghi degli eventi, raggruppati per articolo (nome senza taglia). */
function LinkableCard({
  linkable,
  variantLabel,
  onLink,
  onImported,
}: {
  linkable: LinkableProduct[];
  variantLabel: Map<string, string>;
  onLink: (productId: string, variantId: string) => Promise<void>;
  onImported: () => void;
}) {
  const [importing, setImporting] = useState<Group | null>(null);
  const groups: Group[] = [];
  for (const p of linkable) {
    const key = `${p.editionSlug}|${p.baseName.toLowerCase()}`;
    const g = groups.find((x) => x.key === key);
    if (g) g.products.push(p);
    else groups.push({ key, baseName: p.baseName, edition: p.editionTitle, products: [p] });
  }
  // Solo gli articoli con qualcosa da collegare: quelli portati con «Porta a un evento» sono già a posto.
  const open = groups.filter((g) => g.products.some((p) => !p.merchVariantId));
  const options = [{ value: 'none', label: 'Non collegato' }, ...[...variantLabel.entries()].map(([value, label]) => ({ value, label }))];
  return (
    <Card
      title="Prodotti merch creati negli eventi"
      description="Prodotti di tipo Merchandising aggiunti a mano nei cataloghi delle edizioni. «Importa nel merch» crea l’articolo con le sue taglie e li collega: da lì le vendite contano nella scheda e scalano il magazzino."
      flush
    >
      <div className="divide-y divide-border">
        {open.map((g) => {
          const unlinked = g.products.filter((p) => !p.merchVariantId);
          return (
            <section key={g.key} className="px-4 py-3">
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0">
                  <h3 className="text-body font-semibold text-fg">{g.baseName}</h3>
                  <p className="text-label text-muted">
                    {g.edition} · {g.products.length === 1 ? '1 prodotto' : `${g.products.length} prodotti`} · {g.products.reduce((s, p) => s + p.sold, 0)} venduti
                  </p>
                </div>
                {unlinked.length > 0 && (
                  <Button size="sm" icon={Download} onClick={() => setImporting({ ...g, products: unlinked })}>
                    Importa nel merch
                  </Button>
                )}
              </div>
              <ul className="flex flex-col gap-1">
                {g.products.map((p) => (
                  <li key={p.id} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 sm:grid-cols-[minmax(0,1fr)_6rem_6rem_16rem]">
                    <span className="truncate text-body text-fg" title={p.name}>
                      {p.variantLabel || p.name}
                    </span>
                    <span className="text-right text-label text-muted tabular-nums sm:text-body">{formatMoney(p.priceCents)}</span>
                    <span className="hidden text-right text-body text-muted tabular-nums sm:block">{p.sold} venduti</span>
                    <Select
                      value={p.merchVariantId ?? 'none'}
                      onValueChange={(v) => void onLink(p.id, v)}
                      options={options}
                      className="col-span-2 w-full sm:col-span-1"
                      aria-label={`Articolo collegato a ${p.name}`}
                    />
                  </li>
                ))}
              </ul>
            </section>
          );
        })}
      </div>
      {importing && <ImportDialog group={importing} onClose={() => setImporting(null)} onDone={onImported} />}
    </Card>
  );
}

function ImportDialog({ group, onClose, onDone }: { group: Group; onClose: () => void; onDone: () => void }) {
  const [name, setName] = useState(group.baseName);
  async function confirm() {
    const res = await importMerchFromProductsAction({ productIds: group.products.map((p) => p.id), name });
    if (!res.ok) return void toast.error(res.error);
    toast.success(`Articolo «${name.trim()}» creato: ${res.data?.linked ?? 0} prodotti collegati. Ora carica i pezzi in magazzino.`);
    onClose();
    onDone();
  }
  return (
    <ConfirmDialog
      open
      onOpenChange={(o) => !o && onClose()}
      title="Importare nel merch?"
      description={`Nasce un articolo con ${group.products.length === 1 ? 'una taglia' : `${group.products.length} taglie`}, al prezzo di ${formatMoney(group.products[0]?.priceCents ?? 0)}. I prodotti di ${group.edition} restano dove sono e ne diventano le taglie; le vendite già fatte entrano nella scheda.`}
      confirmLabel="Importa"
      onConfirm={confirm}
    >
      <div className="flex flex-col gap-3">
        <Field label="Nome dell’articolo" required>
          <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={120} />
        </Field>
        <div>
          <p className="mb-1 text-label font-medium">Taglie</p>
          <p className="text-body text-fg">{group.products.map((p) => p.variantLabel || 'Unica').join(' · ')}</p>
        </div>
      </div>
    </ConfirmDialog>
  );
}
