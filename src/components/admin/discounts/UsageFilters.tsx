import Link from 'next/link';
import { formatMoney } from '@/lib/money';
import { cn, focusRing } from '@/components/ui/cn';
import type { UsageFilters } from '@/server/domain/discounts/usage';

const control = cn('h-9 rounded-md border border-border-strong bg-surface px-3 text-body text-fg', focusRing, 'focus-visible:outline-offset-0');

/** Filtri per edizione e periodo: un modulo GET, i valori stanno nell'URL e si possono condividere. */
export function UsageFiltersForm({ action, filters, editions }: { action: string; filters: UsageFilters; editions: { slug: string; title: string }[] }) {
  const active = !!(filters.edition || filters.from || filters.to);
  return (
    <form action={action} method="get" className="mb-4 flex flex-wrap items-end gap-3 rounded-xl border border-border bg-surface p-3 shadow-sm">
      <label className="flex min-w-48 flex-1 flex-col gap-1 text-label text-muted">
        Edizione
        <select name="edizione" defaultValue={filters.edition ?? ''} className={control}>
          <option value="">Tutte le edizioni</option>
          {editions.map((e) => (
            <option key={e.slug} value={e.slug}>
              {e.title}
            </option>
          ))}
        </select>
      </label>
      <label className="flex flex-col gap-1 text-label text-muted">
        Dal
        <input type="date" name="dal" defaultValue={filters.from ?? ''} className={control} />
      </label>
      <label className="flex flex-col gap-1 text-label text-muted">
        Al
        <input type="date" name="al" defaultValue={filters.to ?? ''} className={control} />
      </label>
      <button type="submit" className={cn('h-9 rounded-lg bg-primary px-4 text-body font-medium text-primary-fg shadow-sm hover:bg-primary-hover', focusRing)}>
        Applica
      </button>
      {active && (
        <Link href={action} className={cn('h-9 rounded-lg px-3 text-body leading-9 text-muted hover:bg-surface-sunken hover:text-fg', focusRing)}>
          Azzera
        </Link>
      )}
    </form>
  );
}

/** Query string dei filtri, per i link (esportazione, dettaglio) che li conservano. */
export function filtersQuery(f: UsageFilters, extra: Record<string, string> = {}): string {
  const p = new URLSearchParams(extra);
  if (f.edition) p.set('edizione', f.edition);
  if (f.from) p.set('dal', f.from);
  if (f.to) p.set('al', f.to);
  const s = p.toString();
  return s ? `?${s}` : '';
}

/** "10%" oppure "5,00 €". */
export const discountValue = (d: { kind: 'percent' | 'fixed'; value: number }) => (d.kind === 'percent' ? `${d.value}%` : formatMoney(d.value));
