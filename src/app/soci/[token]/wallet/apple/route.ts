import { walletCardFor } from '@/server/domain/soci/area';
import { siteUrl } from '@/server/email/send';
import { applePass, appleWalletReady } from '@/server/integrations/wallet/apple';
import { log } from '@/server/log';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/** Tessera per Apple Wallet (.pkpass firmato). */
export async function GET(_req: Request, { params }: { params: Promise<{ token: string }> }) {
  if (!appleWalletReady()) return new Response('Apple Wallet non è ancora attivo.', { status: 404 });
  const card = await walletCardFor((await params).token, siteUrl());
  if (!card) return new Response('Tessera non disponibile.', { status: 404 });
  try {
    const pass = applePass(card);
    return new Response(new Uint8Array(pass), {
      headers: { 'Content-Type': 'application/vnd.apple.pkpass', 'Content-Disposition': 'attachment; filename="tessera-pro-loco.pkpass"', 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer' },
    });
  } catch (error) {
    log.error('Tessera Apple Wallet non generata', { error });
    return new Response('Non riusciamo a creare la tessera ora. Riprova più tardi.', { status: 500 });
  }
}
