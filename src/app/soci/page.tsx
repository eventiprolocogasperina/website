import type { Metadata } from 'next';
import Link from 'next/link';
import { PageHero, V3Page } from '@/components/site/ui';
import { AccessLinkForm } from './AccessLinkForm';

export const metadata: Metadata = { title: 'Area soci', description: 'Tessera digitale, quote, ricevute e codici sconto dei soci della Pro Loco Gasperina.' };

/** Ingresso all'area soci: si riceve il link personale per email, senza password. */
export default function SociPage() {
  return (
    <V3Page>
      <PageHero eyebrow="Soci" title="Area" accent="soci." lede="Tessera digitale, quote e ricevute, rinnovo e codici sconto per gli eventi. Ti mandiamo il link personale per email: niente password da ricordare." />
      <section className="panel p-white">
        <div className="split" style={{ gridTemplateColumns: '1.4fr 1fr', alignItems: 'start' }}>
          <div className="vcard">
            <h2 className="h3">Ricevi il link</h2>
            <p className="muted">Scrivi l’email che hai usato per iscriverti.</p>
            <AccessLinkForm />
          </div>
          <div className="vcard" style={{ background: 'var(--blue-xl)', borderColor: 'var(--blue-xl)' }}>
            <h3 className="h3">Non sei ancora socio?</h3>
            <p>Puoi fare domanda online e versare la quota con carta o in contanti.</p>
            <Link href="/iscriviti" style={{ fontWeight: 700, color: 'var(--blue)' }}>Diventa socio →</Link>
          </div>
        </div>
      </section>
    </V3Page>
  );
}
