import { walletCardFor } from '@/server/domain/soci/area';
import { siteUrl } from '@/server/email/send';
import { googleSaveUrl, googleWalletReady } from '@/server/integrations/wallet/google';
import { log } from '@/server/log';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/** Tessera per Google Wallet: rimanda al link "Salva su Google Wallet" firmato. */
export async function GET(_req: Request, { params }: { params: Promise<{ token: string }> }) {
  if (!googleWalletReady()) return new Response('Google Wallet non è ancora attivo.', { status: 404 });
  const card = await walletCardFor((await params).token, siteUrl());
  if (!card) return new Response('Tessera non disponibile.', { status: 404 });
  try {
    return new Response(null, { status: 303, headers: { Location: googleSaveUrl(card, siteUrl()), 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer' } });
  } catch (error) {
    log.error('Tessera Google Wallet non generata', { error });
    return new Response('Non riusciamo a creare la tessera ora. Riprova più tardi.', { status: 500 });
  }
}
