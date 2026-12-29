import 'server-only';
import { PKPass } from 'passkit-generator';
import { PASS_IMAGES } from './assets';
import type { WalletCard } from './card';

/*
 * Tessera socio per Apple Wallet (.pkpass, stile "storeCard"). Serve l'Apple Developer Program:
 * un Pass Type ID e il suo certificato. Senza le variabili il pulsante non compare.
 * APPLE_PASS_TYPE_ID, APPLE_TEAM_ID, APPLE_PASS_CERT e APPLE_PASS_KEY (PEM in base64),
 * APPLE_PASS_KEY_PASSPHRASE (facoltativa), APPLE_WWDR_CERT (PEM in base64, certificato Apple WWDR G4).
 */

const pem = (v: string | undefined) => (v ? Buffer.from(v, 'base64').toString('utf8') : '');

export function appleWalletReady(): boolean {
  return !!(process.env.APPLE_PASS_TYPE_ID && process.env.APPLE_TEAM_ID && process.env.APPLE_PASS_CERT && process.env.APPLE_PASS_KEY && process.env.APPLE_WWDR_CERT);
}

export function applePass(card: WalletCard): Buffer {
  if (!appleWalletReady()) throw new Error('Apple Wallet non configurato');
  const files = Object.fromEntries(Object.entries(PASS_IMAGES).map(([name, b64]) => [name, Buffer.from(b64, 'base64')]));
  const pass = new PKPass(
    files,
    {
      wwdr: pem(process.env.APPLE_WWDR_CERT),
      signerCert: pem(process.env.APPLE_PASS_CERT),
      signerKey: pem(process.env.APPLE_PASS_KEY),
      signerKeyPassphrase: process.env.APPLE_PASS_KEY_PASSPHRASE || undefined,
    },
    {
      formatVersion: 1,
      passTypeIdentifier: process.env.APPLE_PASS_TYPE_ID!,
      teamIdentifier: process.env.APPLE_TEAM_ID!,
      organizationName: 'Pro Loco Gasperina APS',
      description: 'Tessera socio Pro Loco Gasperina',
      serialNumber: card.serial,
      logoText: 'Pro Loco Gasperina',
      backgroundColor: 'rgb(20, 52, 140)',
      foregroundColor: 'rgb(255, 255, 255)',
      labelColor: 'rgb(232, 169, 26)',
    },
  );
  pass.type = 'storeCard';
  pass.primaryFields.push({ key: 'name', label: card.typeLabel.toUpperCase(), value: card.name });
  pass.secondaryFields.push({ key: 'number', label: 'TESSERA', value: card.numberLabel }, { key: 'valid', label: 'VALIDA FINO AL', value: card.validLabel });
  if (card.since) pass.auxiliaryFields.push({ key: 'since', label: 'SOCIO DAL', value: card.since });
  pass.backFields.push(
    { key: 'area', label: 'Area soci', value: card.areaUrl },
    { key: 'info', label: 'Pro Loco Gasperina APS', value: 'Via Raffaele Milano SNC, 88060 Gasperina (CZ). Il QR permette allo staff di verificare la tessera.' },
  );
  pass.setBarcodes({ message: card.verifyUrl, format: 'PKBarcodeFormatQR', messageEncoding: 'iso-8859-1', altText: card.numberLabel });
  if (card.validUntil) pass.setExpirationDate(card.validUntil);
  return pass.getAsBuffer();
}
