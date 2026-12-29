import type { Metadata } from 'next';
import { cookies } from 'next/headers';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { PageHero, V3Page } from '@/components/site/ui';
import { familyByEmail, readSession, SESSION_COOKIE } from '@/server/domain/soci/area';
import { LoginForm } from './LoginForm';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Area soci', description: 'Tessera digitale, quote, ricevute e codici sconto dei soci della Pro Loco Gasperina.' };

/** Ingresso all'area soci: codice di 6 cifre via email (o link personale), senza password. */
export default async function SociPage() {
  const email = readSession((await cookies()).get(SESSION_COOKIE)?.value);
  const family = email ? await familyByEmail(email) : [];
  if (family.length === 1) redirect(`/soci/${family[0].token}`);

  return (
    <V3Page>
      <PageHero eyebrow="Soci" title="Area" accent="soci." lede="Tessera digitale anche nel Wallet, ricevute, rinnovo, assemblee, volontariato e codici sconto per gli eventi. Niente password: ti mandiamo un codice per email." />
      <section className="panel p-white">
        <div className="split" style={{ gridTemplateColumns: '1.4fr 1fr', alignItems: 'start' }}>
          {family.length > 1 ? (
            <div className="vcard">
              <h2 className="h3">Chi entra?</h2>
              <p className="muted">Con {email} sono iscritte più persone.</p>
              <ul style={{ listStyle: 'none', padding: 0, margin: '12px 0 0', display: 'grid', gap: 10 }}>
                {family.map((f) => (
                  <li key={f.token}>
                    <Link className="vbtn" href={`/soci/${f.token}`} style={{ display: 'inline-block' }}>
                      {f.firstName} {f.lastName}
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          ) : (
            <div className="vcard">
              <h2 className="h3">Entra</h2>
              <p className="muted">Scrivi l’email che hai usato per iscriverti.</p>
              <LoginForm />
            </div>
          )}
          <div className="vcard" style={{ background: 'var(--blue-xl)', borderColor: 'var(--blue-xl)' }}>
            <h3 className="h3">Non sei ancora socio?</h3>
            <p>Puoi fare domanda online e versare la quota con carta o in contanti.</p>
            <Link href="/iscriviti" style={{ fontWeight: 700, color: 'var(--blue)' }}>
              Diventa socio →
            </Link>
          </div>
        </div>
      </section>
    </V3Page>
  );
}
