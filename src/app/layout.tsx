import type { Metadata, Viewport } from 'next';
import localFont from 'next/font/local';
import { getSettings } from '@/lib/content';
import './globals.css';

// The fonts ship with the site (Latin variable fonts from Google Fonts, SIL Open Font License),
// so a build never depends on downloading them: some hosts' build servers cannot reach Google.
const montserrat = localFont({
  src: './fonts/montserrat-latin.woff2',
  weight: '400 800',
  variable: '--font-montserrat',
  display: 'swap',
});

const sourceSans = localFont({
  src: './fonts/source-sans-3-latin.woff2',
  weight: '300 700',
  variable: '--font-source-sans',
  display: 'swap',
});

export const viewport: Viewport = { themeColor: '#022667' };

export async function generateMetadata(): Promise<Metadata> {
  const s = await getSettings();
  const siteUrl = process.env.NEXT_PUBLIC_SITE_URL || s.siteUrl || 'https://iacecglobal.org';
  return {
    metadataBase: new URL(siteUrl),
    title: { default: s.defaultTitle, template: `%s${s.titleSuffix}` },
    description: s.defaultDescription,
    applicationName: s.organisationName,
    icons: { icon: s.favicon?.src || '/favicon.svg' },
    openGraph: {
      type: 'website',
      siteName: s.organisationName,
      title: s.defaultTitle,
      description: s.defaultDescription,
      url: siteUrl,
      images: s.ogImage?.src ? [{ url: s.ogImage.src }] : undefined,
    },
    twitter: { card: 'summary_large_image' },
    verification: s.googleSiteVerification ? { google: s.googleSiteVerification } : undefined,
  };
}

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${montserrat.variable} ${sourceSans.variable}`}>
      <body>
        <noscript>
          <style>{'.reveal{opacity:1!important;transform:none!important}'}</style>
        </noscript>
        {children}
      </body>
    </html>
  );
}
