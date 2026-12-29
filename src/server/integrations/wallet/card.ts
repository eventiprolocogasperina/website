/** Dati della tessera per i wallet: solo quello che compare sulla tessera. */
export type WalletCard = {
  serial: string;
  name: string;
  typeLabel: string;
  numberLabel: string;
  validLabel: string;
  validUntil: Date | null;
  since: string | null;
  verifyUrl: string;
  areaUrl: string;
};
