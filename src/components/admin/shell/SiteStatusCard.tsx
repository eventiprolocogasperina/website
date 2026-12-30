import { AlertTriangle, CheckCircle2, XCircle } from 'lucide-react';
import Link from 'next/link';
import { Card, cn, focusRing } from '@/components/ui';
import { systemMap } from '@/server/domain/notifications/systemMap';

/**
 * Stato del sito per la Panoramica (solo `settings.manage`): riassunto della Mappa del sistema.
 * Si carica a parte (Suspense) perché interroga anche Telegram.
 */
export async function SiteStatusCard() {
  const nodes = await systemMap().catch(() => null);
  const problems = (nodes ?? []).filter((n) => n.level !== 'ok');
  const link = (
    <Link href="/admin/sistema/mappa" className={cn('rounded text-label text-primary hover:underline', focusRing)}>
      Mappa del sistema
    </Link>
  );
  if (!nodes) {
    return (
      <Card title="Stato del sito" actions={link}>
        <p className="flex items-center gap-2 text-body text-danger">
          <XCircle size={18} aria-hidden /> Stato non leggibile: apri la mappa del sistema.
        </p>
      </Card>
    );
  }
  return (
    <Card title="Stato del sito" description={problems.length ? `${problems.length} ${problems.length === 1 ? 'parte da guardare' : 'parti da guardare'} su ${nodes.length}` : `Tutte le ${nodes.length} parti funzionano`} actions={link} flush={problems.length > 0}>
      {problems.length === 0 ? (
        <p className="flex items-center gap-2 text-body text-muted">
          <CheckCircle2 size={18} aria-hidden className="text-success" /> Nessun errore negli ultimi 7 giorni.
        </p>
      ) : (
        <ul className="divide-y divide-border">
          {problems.map((n) => {
            const failed = n.signals.find((s) => !s.ok);
            const detail = failed ? `${failed.name}: ${failed.detail}` : n.errors[0] ? `${n.errors.length === 1 ? '1 errore' : `${n.errors.length} errori`} negli ultimi 7 giorni` : n.role;
            const Icon = n.level === 'error' ? XCircle : AlertTriangle;
            return (
              <li key={n.id} className="flex items-start gap-3 px-4 py-3">
                <Icon size={18} aria-hidden className={cn('mt-0.5 shrink-0', n.level === 'error' ? 'text-danger' : 'text-warning')} />
                <span className="min-w-0 flex-1">
                  <span className="block text-body font-medium text-fg">{n.label}</span>
                  <span className="block truncate text-label text-muted">{detail}</span>
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}
