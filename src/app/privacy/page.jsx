// src/app/privacy/page.jsx
import Link from 'next/link';

export const metadata = {
  title: 'Privacy Policy',
  description: 'How QuietKeep collects, uses, and protects your personal data under DPDP Act 2023.',
  robots: 'index, follow',
  alternates: {
    canonical: 'https://www.quietkeep.com/privacy',
  },
  openGraph: {
    title: 'Privacy Policy — QuietKeep',
    description: 'DPDP Act 2023 compliant privacy policy for QuietKeep by Pranix AI Labs.',
    url: 'https://www.quietkeep.com/privacy',
  },
};

const sections = [
  {
    title: '1. Who We Are',
    body: 'QuietKeep is a product of Pranix AI Labs Private Limited ("we", "our", "us"), incorporated in India. We build voice-first personal and business productivity software.\n\nUnder the Digital Personal Data Protection (DPDP) Act 2023:\n• QuietKeep Personal App:\n  - Data Controller: Pranix AI Labs Private Limited\n• QuietKeep Business App:\n  - Data Controller: Respective business or shop owners utilizing the app to manage their shop operations, staff, and customers.\n  - Data Processor: Pranix AI Labs Private Limited (acting on the instructions of the business data controller).\n\nContact: hello@quietkeep.com',
  },
  {
    title: '2. What Data We Collect',
    body: 'We collect:\n• Email address — for magic link authentication\n• Profile data — name, date of birth, city, language preference (all optional)\n• Keeps and notes — text and voice content you record\n• Reminders and calendar events — dates, times, recurrence\n• Finance data — expenses, budgets, subscriptions you enter manually\n• Health and mood logs — data you choose to log\n• Location — only when you use Drive Mode or Business Geo Check-in (not stored continuously)\n• Battery and screen state — battery level, whether the phone is charging and whether the screen is on, so reminders arrive at a sensible moment. QuietKeep does not read or store which other app is on your screen: that stopped on 13 November 2026 and the earlier records were deleted.\n• Habits Aaria learns — from your own keeps and reminders, Aaria works out patterns such as what you usually ask for at a time of day, people you often call and places you often mention, plus anything you teach her yourself. These are stored against your account and only you can see them, under More → What Aaria learned. There you choose how she learns and can approve, decline or forget each habit. A forgotten habit is hidden and no longer used; a marker is kept so that she does not learn it again. All of it is removed when your account is deleted.\n• Contacts — if you grant contact access, we read contact names and phone numbers so that voice commands such as "call Ravi" work and so that an incoming call can show you the notes and khata balance for that person. Names and numbers are stored on our servers against your account. Contact access is optional and the app works without it.\n• Payment notification text — if you turn on automatic expense tracking and grant notification access, QuietKeep reads the title and body text of notifications from banking and payment apps, and sends that text to our servers to extract the amount and merchant. This is off by default, it is never enabled without you switching it on, and you can revoke notification access at any time in your device settings.\n• Device info — type, OS, browser for app functionality\n\nWe do NOT collect:\n• Passwords (we use passwordless magic link authentication)\n• Payment card details (handled by Razorpay — we never see them)\n• Biometric data',
  },
  {
    title: '3. How We Use Your Data',
    body: '• To provide QuietKeep — storing keeps, sending reminders, generating daily briefs\n• To improve the product — anonymised usage analytics\n• To send transactional emails — OTP magic links, subscription confirmations (via Resend)\n• To send notifications — reminders and alerts (via Knock.app)\n• To process payments — subscription billing (via Razorpay)\n• To provide AI features — your keep text is sent to our AI subprocessors for intent parsing, summaries, and semantic analysis\n\nWe do NOT sell your data or use it for advertising.',
  },
  {
    title: '4. Data Storage and Security',
    body: 'Your data is stored in Supabase (PostgreSQL on AWS). All data is encrypted at rest and in transit (TLS). Row-Level Security (RLS) is enabled on every database table — your data is only accessible by your authenticated account. HTTPS for all connections. No plaintext storage of sensitive data.',
  },
  {
    title: '5. Data Retention',
    body: 'Data is retained while your account is active. On account deletion, all your data is permanently deleted within 30 days. Audit logs are retained for 90 days for security. Backup data is purged within 30 days of deletion.\n\nTo delete your account: Settings → Profile → Delete Account, or email hello@quietkeep.com',
  },
  {
    title: '6. Third-Party Services',
    body: 'QuietKeep uses the following third-party subprocessors for core functionalities:\n• Supabase — database and authentication hosting\n• Vercel — frontend application hosting\n• Sarvam AI — Indic speech recognition and translation APIs\n• OpenAI — intent extraction and semantic intelligence features\n• OpenRouter — AI inference fallback routing\n• Groq — AI inference processing fallback\n• Razorpay — subscription payment gateway processing\n• MSG91 — transactional SMS OTP notifications\n• OneSignal — in-app push notifications delivery\n• Knock — notification delivery orchestration\n• Resend — transactional email delivery\n• ElevenLabs — AI text-to-speech voice generation\n\nEach provider has their own privacy policy. We have data processing agreements with each provider.',
  },
  {
    title: '7. Your Rights (DPDP Act 2023)',
    body: 'Under India\'s Digital Personal Data Protection Act 2023, you have the right to:\n• Access — request a copy of all your personal data\n• Correction — update inaccurate data at any time via your profile settings\n• Deletion — permanently delete your account and all associated data\n• Portability — export your keeps and data in JSON format (Settings → Export)\n• Grievance redressal — contact our Data Protection Officer\n\nEmail: hello@quietkeep.com — we respond within 30 days.\nData Protection Officer: Prashanth Rangineni, Pranix AI Labs Pvt Ltd',
  },
  {
    title: '8. Children\'s Privacy',
    body: 'QuietKeep is not directed to children under 13. The Kids feature within the app is designed for parents to manage their minor children\'s profiles — it does not require children to create accounts.\n\nIf you believe a child under 13 has provided us personal data, contact hello@quietkeep.com immediately.',
  },
  {
    title: '9. Device Permissions We Request',
    body: 'QuietKeep requests these permissions and uses them only as described. Everything marked optional can be refused, and the app still works without it:\n• Microphone — to capture voice keeps and enable Drive Mode hands-free commands\n• Camera — to scan warranty invoices and capture documents\n• Location, including background location (optional) — for Drive Mode navigation, location-based reminders, and Business attendance geo check-in. Background access is only used while a location reminder or a check-in is active\n• Contacts (optional) — to let you call or message someone by name, and to show notes and khata balance when they call you\n• Notification access (optional) — to read the text of notifications from banking and payment apps so expenses can be logged automatically. This is off by default. QuietKeep only reads notifications from payment and banking apps for this purpose\n• App usage access — no longer used. Older versions of the Android app may still list it; it is being removed from the app, and you can switch it off in your phone settings at any time\n• Phone calls — to place a call when you ask for one by voice. QuietKeep never places a call you did not ask for\n• Notifications — to deliver your reminders and alarms at the times you set\n• Alarms and full-screen alerts — so an alarm-type reminder can wake the screen at the time you set it\n• Storage — to save offline content and downloaded documents\n\nYou can revoke any permission in your device settings at any time.',
  },
  {
    title: '10. Cookies and Local Storage',
    body: 'We use:\n• localStorage — to store your theme preference (qk_theme) and display language (qk_display_lang)\n• sessionStorage — to manage voice talkback state within a session\n• Supabase auth cookies — required for session persistence\n\nWe do not use advertising cookies or third-party tracking cookies.\n\nWe count page visits without cookies; no personal details are stored.',
  },
  {
    title: '11. Changes to This Policy',
    body: 'We may update this Privacy Policy. If we make material changes, we will notify you via email or in-app notification at least 14 days before the changes take effect.',
  },
  {
    title: '12. Contact Us',
    body: 'Pranix AI Labs Private Limited\nEmail: hello@quietkeep.com\nWebsite: https://www.quietkeep.com\nHyderabad, Telangana, India',
  },
];

export default async function PrivacyPage({ searchParams }) {
  const params = await searchParams;
  const isBusiness = params.app === 'business';
  return (
    <div
      style={{
        minHeight: '100vh',
        background: 'var(--bg)',
        color: 'var(--text)',
        fontFamily: "'Inter', system-ui, sans-serif",
        padding: '80px 20px 60px',
      }}
    >
      <div style={{ maxWidth: 760, margin: '0 auto' }}>
        {isBusiness && (
          <div style={{
            background: 'rgba(10, 166, 116, 0.1)',
            border: '1px solid #0aa674',
            color: '#0aa674',
            padding: '12px 16px',
            borderRadius: '8px',
            fontSize: '13px',
            fontWeight: 600,
            marginBottom: '24px',
            textAlign: 'center'
          }}>
            QuietKeep Business Edition Privacy Policy
          </div>
        )}
        <Link
          href="/"
          style={{ fontSize: 13, color: 'var(--text-muted)', textDecoration: 'none' }}
        >
          ← Back to QuietKeep
        </Link>

        <h1
          style={{
            fontSize: 30,
            fontWeight: 800,
            color: 'var(--text)',
            marginTop: 24,
            marginBottom: 6,
            letterSpacing: '-0.5px',
          }}
        >
          Privacy Policy
        </h1>
        <p style={{ fontSize: 13, color: 'var(--text-subtle)', marginBottom: 40 }}>
          Last updated: November 23, 2026 · Pranix AI Labs Pvt Ltd
        </p>

        {sections.map(({ title, body }) => (
          <section key={title} style={{ marginBottom: 32 }}>
            <h2
              style={{
                fontSize: 15,
                fontWeight: 700,
                color: 'var(--text)',
                marginBottom: 8,
              }}
            >
              {title}
            </h2>
            <p
              style={{
                fontSize: 13.5,
                color: 'var(--text-muted)',
                lineHeight: 1.85,
                whiteSpace: 'pre-line',
                margin: 0,
              }}
            >
              {body}
            </p>
          </section>
        ))}

        <div
          style={{
            borderTop: '1px solid var(--border)',
            paddingTop: 24,
            textAlign: 'center',
          }}
        >
          <p style={{ fontSize: 12, color: 'var(--text-subtle)' }}>
            © 2026 Pranix AI Labs ·{' '}
            <Link
              href="/terms"
              style={{ color: 'var(--text-muted)', textDecoration: 'none' }}
            >
              Terms of Service
            </Link>{' '}
            ·{' '}
            <Link
              href="/"
              style={{ color: 'var(--text-muted)', textDecoration: 'none' }}
            >
              Home
            </Link>
          </p>
        </div>
      </div>
    </div>
  );
}
