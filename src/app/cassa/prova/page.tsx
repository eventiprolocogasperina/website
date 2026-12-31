import type { Metadata } from 'next';
import { DemoQueue } from '@/components/field/cassa/DemoQueue';

export const metadata: Metadata = { title: 'Prova eliminacode', robots: { index: false, follow: false } };

/**
 * Prova dell'eliminacode senza edizione (§12.2): cassa, tablet del reparto e TV simulati nel
 * browser, senza database. Come il resto di /cassa la apre solo chi è entrato in admin o un
 * dispositivo abbinato (proxy). `?vista=cassa|tablet|tv` apre una sola parte in una scheda.
 */
export default async function DemoQueuePage({ searchParams }: { searchParams: Promise<{ vista?: string }> }) {
  const { vista } = await searchParams;
  const view = vista === 'cassa' || vista === 'tablet' || vista === 'tv' ? vista : 'tutto';
  return <DemoQueue view={view} />;
}
