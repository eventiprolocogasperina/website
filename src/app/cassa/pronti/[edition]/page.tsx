import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { ReadyScreen } from '@/components/field/cassa/ReadyScreen';
import { readyNumbers } from '@/server/domain/cash/departments';
import { validProntiKey } from '@/server/domain/cash/screens';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = { title: 'Pronti', robots: { index: false, follow: false } };

/**
 * Schermo pubblico "Pronti" (§12.2), da proiettare vicino al ritiro: solo numeri, nessun dato
 * personale. Esiste solo se il modulo reparti ha lo schermo acceso. Aperto con `?tv=<chiave>` (il
 * link dell'admin) diventa il TV dell'eliminacode: suono, voce, schermo sempre acceso e segnale
 * «sono vivo» per Cassa › Schermi.
 */
export default async function ReadyPage({ params, searchParams }: { params: Promise<{ edition: string }>; searchParams: Promise<{ tv?: string }> }) {
  const slug = (await params).edition;
  if (!/^[a-z0-9-]{1,80}$/.test(slug)) notFound();
  const initial = await readyNumbers(slug);
  if (!initial) notFound();
  const { tv } = await searchParams;
  return <ReadyScreen slug={slug} initial={initial} tvKey={tv && validProntiKey(slug, tv) ? tv : null} />;
}
