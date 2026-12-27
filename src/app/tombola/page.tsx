import type { Metadata } from 'next';
import Tombola from './Tombola';

export const metadata: Metadata = {
  title: 'Tombola',
  description: 'Il tabellone della tombola della Pro Loco Gasperina, da proiettare.',
  robots: { index: false, follow: false },
};

export default function TombolaPage() {
  return <Tombola />;
}
