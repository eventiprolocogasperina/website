import 'server-only';
import { createSign } from 'node:crypto';
import type { WalletCard } from './card';

/*
 * Tessera socio per Google Wallet: link "Aggiungi a Google Wallet" con un JWT firmato dal service
 * account dell'emittente (classe e oggetto dentro il JWT, nessuna chiamata alle API). Serve un
 * account emittente nella Google Pay & Wallet Console e un service account con la chiave.
 * GOOGLE_WALLET_ISSUER_ID, GOOGLE_WALLET_SA_EMAIL, GOOGLE_WALLET_SA_KEY (chiave PEM in base64).
 */

export function googleWalletReady(): boolean {
  return !!(process.env.GOOGLE_WALLET_ISSUER_ID && process.env.GOOGLE_WALLET_SA_EMAIL && process.env.GOOGLE_WALLET_SA_KEY);
}

const b64url = (v: string | Buffer) => Buffer.from(v).toString('base64url');

export function googleSaveUrl(card: WalletCard, origin: string): string {
  if (!googleWalletReady()) throw new Error('Google Wallet non configurato');
  const issuer = process.env.GOOGLE_WALLET_ISSUER_ID!;
  const classId = `${issuer}.tessera_socio`;
  const text = (s: string) => ({ defaultValue: { language: 'it-IT', value: s } });
  const object = {
    id: `${issuer}.${card.serial.replace(/[^\w.-]/g, '_')}`,
    classId,
    state: 'ACTIVE',
    hexBackgroundColor: '#14348c',
    logo: { sourceUri: { uri: `${origin}/wallet/logo.png` }, contentDescription: text('Pro Loco Gasperina') },
    heroImage: { sourceUri: { uri: `${origin}/wallet/hero.png` }, contentDescription: text('Pro Loco Gasperina') },
    cardTitle: text('Pro Loco Gasperina APS'),
    subheader: text(card.typeLabel),
    header: text(card.name),
    textModulesData: [
      { id: 'tessera', header: 'Tessera', body: card.numberLabel },
      { id: 'valida', header: 'Valida fino al', body: card.validLabel },
      ...(card.since ? [{ id: 'dal', header: 'Socio dal', body: card.since }] : []),
    ],
    linksModuleData: { uris: [{ uri: card.areaUrl, description: 'Area soci' }] },
    barcode: { type: 'QR_CODE', value: card.verifyUrl, alternateText: card.numberLabel },
    ...(card.validUntil ? { validTimeInterval: { end: { date: card.validUntil.toISOString() } } } : {}),
  };
  const claims = {
    iss: process.env.GOOGLE_WALLET_SA_EMAIL,
    aud: 'google',
    typ: 'savetowallet',
    origins: [origin],
    payload: { genericClasses: [{ id: classId }], genericObjects: [object] },
  };
  const head = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const body = b64url(JSON.stringify(claims));
  const key = Buffer.from(process.env.GOOGLE_WALLET_SA_KEY!, 'base64').toString('utf8');
  const sig = createSign('RSA-SHA256').update(`${head}.${body}`).sign(key).toString('base64url');
  return `https://pay.google.com/gp/v/save/${head}.${body}.${sig}`;
}
