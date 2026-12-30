import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { PageHero, V3Page } from '@/components/site/ui';
import { guardianRequest } from '@/server/domain/soci';
import { ConfirmButton } from './ConfirmButton';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Conferma del genitore', robots: { index: false, follow: false }, referrer: 'no-referrer' };

/** Il genitore conferma la domanda d'iscrizione del minorenne (art. 3.9 dello statuto). */
export default async function GuardianPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const req = await guardianRequest(token);
  if (!req) notFound();
  return (
    <V3Page>
      <PageHero eyebrow="Iscrizione di un minorenne" title="Conferma del" accent="genitore." />
      <section className="panel p-white">
        <div className="vcard" style={{ maxWidth: 720 }}>
          {req.confirmed ? (
            <p role="status">Hai già confermato la domanda di {req.minorName}. Grazie!</p>
          ) : (
            <>
              <p>
                Gentile {req.name}, confermi la domanda d’iscrizione alla Pro Loco Gasperina APS di <strong>{req.minorName}</strong>? Confermando dichiari di avere la responsabilità genitoriale e di aver letto e accettato lo{' '}
                <a href="/documenti/statuto-pro-loco-gasperina.pdf" target="_blank" rel="noopener" style={{ fontWeight: 700, color: 'var(--blue)', textDecoration: 'underline' }}>
                  statuto
                </a>
                . Fino ai 18 anni il diritto di voto lo eserciti tu (art. 4.2).
              </p>
              <ConfirmButton token={token} />
            </>
          )}
        </div>
      </section>
    </V3Page>
  );
}
