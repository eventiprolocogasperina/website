import type { Metadata } from 'next';
import { PageHero, V3Page } from '@/components/site/ui';
import { verifyCard } from '@/server/domain/soci';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Verifica tessera', robots: { index: false, follow: false } };

/** Pagina aperta dal QR della tessera: in regola o no, con nome e numero. Niente altri dati. */
export default async function CardCheckPage({ params }: { params: Promise<{ code: string }> }) {
  const card = await verifyCard((await params).code);
  const ok = !!card && card.status === 'admitted' && card.validYear !== null;
  return (
    <V3Page>
      <PageHero eyebrow="Tessera socio" title={ok ? 'Socio' : 'Tessera'} accent={ok ? 'in regola.' : 'non valida.'} />
      <section className="panel p-white">
        <div className="vcard" role="status" style={{ maxWidth: 520, margin: '0 auto', textAlign: 'center', borderColor: ok ? '#15803d' : '#b91c1c' }}>
          {card ? (
            <>
              <h2 className="h3">{card.name}</h2>
              <p>Socio n. {card.number}</p>
              <p className="muted">{ok ? `Quota ${card.validYear} pagata.` : card.status === 'admitted' ? 'La quota dell’anno non risulta pagata.' : 'Non è più socio.'}</p>
            </>
          ) : (
            <p>Questa tessera non risulta nel libro soci.</p>
          )}
        </div>
      </section>
    </V3Page>
  );
}
