import Link from 'next/link';

const TABS = [
  { value: 'soci', label: 'Libro soci', href: '/admin/soci' },
  { value: 'bacheca', label: 'Bacheca e assemblee', href: '/admin/soci?vista=bacheca' },
  { value: 'volontari', label: 'Volontari', href: '/admin/soci?vista=volontari' },
  { value: 'riunioni', label: 'Riunioni e verbali', href: '/admin/riunioni' },
];

export function SociTabs({ current }: { current: string }) {
  return (
    <nav aria-label="Sezioni soci" className="mb-4 flex gap-1 overflow-x-auto border-b border-border">
      {TABS.map((t) => (
        <Link
          key={t.value}
          href={t.href}
          aria-current={t.value === current ? 'page' : undefined}
          className={`-mb-px whitespace-nowrap border-b-2 px-3 py-2 text-body font-medium ${t.value === current ? 'border-primary text-fg' : 'border-transparent text-fg-muted hover:text-fg'}`}
        >
          {t.label}
        </Link>
      ))}
    </nav>
  );
}
