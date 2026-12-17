import type { Metadata } from 'next';
import { AdminProviders } from '@/components/providers';
import './globals.css';

export const metadata: Metadata = {
  title: 'Sweety Admin — Trust, Safety & Operations',
  description: 'Administrative console for Sweety social voice platform.',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <AdminProviders>{children}</AdminProviders>
      </body>
    </html>
  );
}
