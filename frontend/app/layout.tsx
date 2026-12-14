import './globals.css';
import type { Metadata } from 'next';
import { NotificationProvider } from '../components/smoothui';

export const metadata: Metadata = {
  title: 'EquipShare - Nepal Heavy Equipment Marketplace',
  description: 'Peer-to-peer heavy machinery and construction equipment rental marketplace in Nepal',
  // Placeholder icon. Swap the file anytime at frontend/public/favicon.ico
  // (Vehicle-Share-main/frontend/public/favicon.ico).
  icons: {
    icon: '/favicon.ico',
    shortcut: '/favicon.ico',
  },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" style={{
      fontFamily: "'Plus Jakarta Sans', system-ui, sans-serif",
    }}>
      <body>
        <NotificationProvider>
          {children}
        </NotificationProvider>
      </body>
    </html>
  );
}
