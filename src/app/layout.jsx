import localFont from 'next/font/local';
import Script from 'next/script';
import BiometricGate from '@/components/BiometricGate'; // Step 9: biometric lock gate
import { NextIntlClientProvider } from 'next-intl';
import { getMessages } from 'next-intl/server';
import { cookies } from 'next/headers';
import { LanguageProvider } from '@/lib/context/language';
import { AuthProvider } from '@/lib/context/auth';
// Aaria lives here, at the root, so she is present on every screen by
// construction. Before this she was imported by src/app/dashboard/page.jsx and
// nowhere else — the assistant existed on one page out of eighty.
import { AariaProvider } from '@/lib/context/aaria';
import AariaDock from '@/components/AariaDock';
import ClonedVoiceLabel from '@/components/ClonedVoiceLabel';
// Back belongs to the whole app, not to each page. Mounted once here so every
// screen has a working back arrow and the hardware back never exits the app
// from an inner screen.
import AppBackGuard from '@/components/AppBackGuard';
import './globals.css';
import './design-refinements.css';

// Use local font for both APK and Vercel builds.
// Local font: zero network call during static export (APK build).
// The APK WebView loads live Vercel CSS at runtime — fonts display correctly.
const inter = localFont({
  src: '../../public/fonts/inter-fallback.woff2',
  variable: '--font-inter',
  display: 'swap',
});

const BASE_URL = 'https://www.quietkeep.com';

export const metadata = {
  metadataBase: new URL(BASE_URL),
  title: { default: 'QuietKeep — Your Personal Life OS', template: '%s | QuietKeep' },
  description: 'Voice-first personal keeper. Reminders, finance, family, documents, driving mode and more — all in one private, offline-ready app.',
  keywords: ['personal organiser', 'voice notes', 'reminders app', 'family app India', 'life OS', 'QuietKeep', 'Pranix AI'],
  authors: [{ name: 'Pranix AI Labs Private Limited', url: 'https://www.quietkeep.com/about' }],
  creator: 'Pranix AI Labs',
  publisher: 'Pranix AI Labs',
  robots: { index: true, follow: true, googleBot: { index: true, follow: true, 'max-image-preview': 'large' } },
  openGraph: {
    type: 'website', locale: 'en_IN', url: BASE_URL, siteName: 'QuietKeep',
    title: 'QuietKeep — Your Personal Life OS',
    description: 'Voice-first personal keeper. Reminders, finance, family, documents and more.',
    images: [{ url: `${BASE_URL}/api/og`, width: 1200, height: 630, alt: 'QuietKeep — Your Personal Life OS' }],
  },
  twitter: {
    card: 'summary_large_image', site: '@quietkeepapp', creator: '@pranixai',
    title: 'QuietKeep — Your Personal Life OS',
    description: 'Voice-first personal keeper. Reminders, finance, family, documents and more.',
    images: [`${BASE_URL}/api/og`],
  },
  appleWebApp: { capable: true, statusBarStyle: 'default', title: 'QuietKeep' },
  icons: {
    icon: [{ url: '/icon-192.png', sizes: '192x192', type: 'image/png' }, { url: '/icon-512.png', sizes: '512x512', type: 'image/png' }],
    apple: [{ url: '/icon-192.png', sizes: '192x192' }],
  },
  manifest: '/manifest.json',
  alternates: { canonical: BASE_URL },
};

export const viewport = {
  themeColor: '#5b5ef4', width: 'device-width',
  initialScale: 1,
};

export default async function RootLayout({ children }) {
  // Read the qk_display_lang cookie set by LanguageProvider on language change.
  // Falls back to 'en' so SSR always has a valid locale.
  // CAPACITOR_BUILD guard: cookies() is server-only and crashes during
  // output:'export' static generation. Skip it for APK builds — the APK
  // uses localStorage (LanguageProvider) for language, not cookies.
  let displayLocale = 'en';
  if (process.env.CAPACITOR_BUILD !== '1') {
    try {
      const cookieStore = await cookies();
      const lang = cookieStore.get('qk_display_lang')?.value;
      if (lang && ['en', 'hi', 'te'].includes(lang)) displayLocale = lang;
    } catch {}
  }

  let messages = {};
  if (process.env.CAPACITOR_BUILD !== '1') {
    try { messages = await getMessages(); } catch {}
  } else {
    // Static export (APK build): load English messages directly, no server calls.
    try { messages = (await import('../messages/en.json')).default; } catch {}
  }

  // Map display locale back to full voice lang code for LanguageProvider
  const initialLang =
    displayLocale === 'hi' ? 'hi-IN' :
    displayLocale === 'te' ? 'te-IN' : 'en-IN';

  return (
    <html lang={displayLocale}>
      <head>
        <link rel="manifest" href="/manifest.json" />
        <meta name="apple-mobile-web-app-capable" content="yes" />
        <meta name="apple-mobile-web-app-status-bar-style" content="default" />
        <meta name="apple-mobile-web-app-title" content="QuietKeep" />
        <link rel="apple-touch-icon" href="/icon-192.png" />
        <link rel="apple-touch-startup-image" href="/icon-512.png" />
        {/* AEO Phase 3 (T6-R3): Organization + SoftwareApplication structured data */}
        <script type="application/ld+json" dangerouslySetInnerHTML={{
          __html: JSON.stringify([
            {
              '@context': 'https://schema.org',
              '@type': 'Organization',
              name: 'Pranix AI Labs',
              url: 'https://www.pranixailabs.com',
              legalName: 'Pranix AI Labs Private Limited',
              logo: 'https://www.pranixailabs.com/logo-transparent.png',
              address: { '@type': 'PostalAddress', streetAddress: 'D. No. 8-2-618/2, 2nd Floor, Reliance Humsafar Building, Road No. 11, Banjara Hills', addressLocality: 'Hyderabad', addressRegion: 'Telangana', postalCode: '500034', addressCountry: 'IN' },
              contactPoint: { '@type': 'ContactPoint', contactType: 'customer support', email: 'hello@quietkeep.com', areaServed: 'IN', availableLanguage: ['en', 'hi', 'te'] },
            },
            {
              '@context': 'https://schema.org',
              '@type': 'SoftwareApplication',
              name: 'QuietKeep',
              url: 'https://www.quietkeep.com',
              applicationCategory: 'LifestyleApplication',
              operatingSystem: 'Web, Android',
              description: 'Voice-first personal keeper: reminders, notes, finance, family and documents with wake-word voice interaction in English, Hindi and Telugu.',
              downloadUrl: 'https://play.google.com/store/apps/details?id=com.pranix.quietkeep',
              offers: [
                { '@type': 'Offer', name: 'Free', price: '0', priceCurrency: 'INR' },
                { '@type': 'Offer', name: 'Plus', price: '99', priceCurrency: 'INR', description: 'per month' },
                { '@type': 'Offer', name: 'Family', price: '199', priceCurrency: 'INR', description: 'per month' },
              ],
              publisher: { '@type': 'Organization', name: 'Pranix AI Labs' },
              inLanguage: ['en', 'hi', 'te'],
            },
          ])
        }} />
        <script dangerouslySetInnerHTML={{
          __html: `(function(){try{if(!localStorage.getItem('qk_theme_reset_v2')){localStorage.setItem('qk_theme','light');localStorage.setItem('qk_theme_reset_v2','1');}var t=localStorage.getItem('qk_theme')||'light';document.documentElement.setAttribute('data-theme',t);}catch(e){document.documentElement.setAttribute('data-theme','light');}})();`
        }} />
        <script dangerouslySetInnerHTML={{
          __html: `(function(){
            if (window.Capacitor && typeof window.Capacitor.isNativePlatform === 'function' && window.Capacitor.isNativePlatform()) { return; }
            var s = document.createElement('script');
            s.src = 'https://cdn.onesignal.com/sdks/web/v16/OneSignalSDK.page.js';
            s.defer = true;
            document.head.appendChild(s);
            window.OneSignalDeferred = window.OneSignalDeferred || [];
            OneSignalDeferred.push(async function(OneSignal) {
              try {
                await OneSignal.init({ appId: "b93dd23f-ca74-4210-822f-1e7604a7d02f", notifyButton: { enable: false }, welcomeNotification: { disable: true } });
              } catch(e) {}
            });
          })();`
        }} />
      </head>
      <body className={inter.className} style={{ margin: 0, padding: 0 }}>
        <NextIntlClientProvider messages={messages} locale={displayLocale}>
          <LanguageProvider initialLang={initialLang}>
            <AuthProvider>
              <AariaProvider>
                <BiometricGate>
                  {children}
                  {/* INSIDE the gate, deliberately. BiometricGate returns a lock
                      screen *instead of* its children when the app is locked, so
                      a sibling here would float a live microphone button over
                      that lock screen. Nesting makes "no assistant while locked"
                      structural rather than something to remember. */}
                  <AppBackGuard />
              <ClonedVoiceLabel />
              <AariaDock />
                </BiometricGate>
              </AariaProvider>
            </AuthProvider>
          </LanguageProvider>
        </NextIntlClientProvider>
        {/* Visitor counter: Pranix's own, free and cookieless (served from pranixailabs.com).
            Counts visits to the public pages only; the signed-in app is excluded. */}
        <Script
          src="https://www.pranixailabs.com/v.js"
          data-site="quietkeep"
          data-exclude="/admin,/dashboard,/b/,/bills,/calendar,/camera,/contacts,/daily-brief,/documents,/drive,/driving,/emergency,/family,/finance,/health,/kids,/memories,/messages,/mood,/more,/nearby,/news,/profile,/reminders,/ride,/settings,/smart-home,/sos,/subscription,/trips,/voice,/warranty,/business,/connectors,/compass,/geo,/lifecycle,/audit,/caller-context,/aaria-stage,/aaria-consent,/ask-aaria,/onboarding,/auth/,/offline,/design/"
          strategy="afterInteractive"
        />
        <script dangerouslySetInnerHTML={{
          __html: `if('serviceWorker'in navigator){window.addEventListener('load',function(){navigator.serviceWorker.register('/sw.js').catch(function(){});});}`
        }} />
      </body>
    </html>
  );
}
