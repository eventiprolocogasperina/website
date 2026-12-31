'use client';

import { PowerOff } from 'lucide-react';
import { EmptyState } from '@/components/ui';
import { Shell } from './CassaApp';

/**
 * Edizione conclusa: lo schermo (cassa, tablet del reparto) è scollegato. Non chiede più niente al
 * server; per usarlo di nuovo serve un'altra edizione e un nuovo abbinamento.
 */
export function ScreenClosed({ what, children, onLogout }: { /** Es. «Questa cassa è scollegata». */ what: string; children?: React.ReactNode; onLogout?: () => void }) {
  return (
    <Shell onLogout={onLogout}>
      <EmptyState icon={PowerOff} title="Edizione conclusa" description={`${what}: non riceve più ordini né aggiornamenti. Puoi chiudere questa pagina.`} />
      {children && <div className="mx-auto mt-4 max-w-md">{children}</div>}
    </Shell>
  );
}
