// src/app/about/page.jsx
// Public About / Team page. Plain facts only: what QuietKeep is, who builds it,
// how to get it and how to reach us. Prices live on /pricing, not here.
import Link from 'next/link';

const PLAY_URL = 'https://play.google.com/store/apps/details?id=com.pranix.quietkeep';
const FOUNDER_LINKEDIN = 'https://www.linkedin.com/in/prashanth-rao-rangineni-9a3b5266';
const COMPANY_LINKEDIN = 'https://www.linkedin.com/company/pranix-ai-labs-private-limited';

export const metadata = {
  title: 'About QuietKeep and the Team',
  description:
    'QuietKeep is a voice assistant for your home and your shop, built in Hyderabad by Pranix AI Labs Private Limited. Meet the founder and see how to reach us.',
  robots: 'index, follow',
  alternates: { canonical: 'https://www.quietkeep.com/about' },
  openGraph: {
    title: 'About QuietKeep',
    description: 'What QuietKeep does, who builds it, and how to reach us.',
    url: 'https://www.quietkeep.com/about',
  },
};

const label = {
  fontSize: 12,
  fontWeight: 700,
  letterSpacing: '0.06em',
  textTransform: 'uppercase',
  color: 'var(--text-subtle)',
  marginBottom: 8,
};

const body = {
  fontSize: 14,
  lineHeight: 1.8,
  color: 'var(--text-muted)',
};

const card = {
  border: '1px solid var(--border, #e2e8f0)',
  borderRadius: 14,
  padding: '18px 20px',
  background: 'var(--surface, transparent)',
};

export default function AboutPage() {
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
        <Link href="/" style={{ fontSize: 13, color: 'var(--text-muted)', textDecoration: 'none' }}>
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
          About QuietKeep
        </h1>
        <p style={{ fontSize: 13, color: 'var(--text-subtle)', marginBottom: 40 }}>
          Built in Hyderabad, India.
        </p>

        <section style={{ marginBottom: 34 }}>
          <div style={label}>What it is</div>
          <p style={body}>
            QuietKeep is a voice assistant on your phone. You tell Aaria, the assistant inside it,
            what you need in Telugu, Hindi or English, and it does the task: it sets the reminder,
            notes the expense, keeps your documents and warranties, and tells you about your day.
          </p>
          <p style={body}>
            There are two versions. <b>QuietKeep Personal</b> is for you and your family:
            reminders, money, documents, the Indian calendar, Drive Mode and emergency SOS.{' '}
            <b>QuietKeep Business</b> is for shops and service businesses: GST bills and khata by
            voice, live stock, spoken UPI payment confirmation and staff attendance.
          </p>
        </section>

        <section style={{ marginBottom: 34 }}>
          <div style={label}>Get the app</div>
          <p style={body}>
            QuietKeep is on Google Play and also works in the browser at quietkeep.com. You can
            start free.{' '}
            <a href={PLAY_URL} target="_blank" rel="noopener noreferrer">
              Get QuietKeep on Google Play
            </a>{' '}
            · <Link href="/pricing">See plans and prices</Link>
          </p>
        </section>

        <section style={{ marginBottom: 34 }}>
          <div style={label}>Team</div>
          <div style={card}>
            <p style={{ fontSize: 16, fontWeight: 700, color: 'var(--text)', margin: 0 }}>
              Prashanth Rao Rangineni
            </p>
            <p style={{ ...body, margin: '2px 0 10px' }}>
              Founder, Pranix AI Labs Private Limited
            </p>
            <a href={FOUNDER_LINKEDIN} target="_blank" rel="noopener noreferrer" style={{ fontSize: 14 }}>
              LinkedIn profile →
            </a>
          </div>
        </section>

        <section style={{ marginBottom: 34 }}>
          <div style={label}>Company</div>
          <p style={body}>
            QuietKeep is a product of Pranix AI Labs Private Limited, a DPIIT-recognised startup
            based in Hyderabad.
          </p>
          <address style={{ ...body, fontStyle: 'normal' }}>
            D. No. 8-2-618/2, 2nd Floor, Reliance Humsafar Building,
            <br />
            Road No. 11, Banjara Hills, Hyderabad, Telangana 500034, India
          </address>
          <p style={{ ...body, fontSize: 12, marginTop: 12, color: 'var(--text-subtle)' }}>
            CIN U62011TS2026PTC209631 · DPIIT DIPP241828
          </p>
          <p style={body}>
            <a href={COMPANY_LINKEDIN} target="_blank" rel="noopener noreferrer">
              Company on LinkedIn →
            </a>
          </p>
        </section>

        <section style={{ marginBottom: 34 }}>
          <div style={label}>Contact</div>
          <p style={body}>
            <a href="mailto:hello@quietkeep.com">hello@quietkeep.com</a>
            <br />
            More ways to reach us are on the <Link href="/contact">contact page</Link>.
          </p>
        </section>

        <p style={{ fontSize: 13, color: 'var(--text-subtle)', marginTop: 48 }}>
          See also our <Link href="/pricing">Pricing</Link>, <Link href="/terms">Terms of Service</Link>{' '}
          and <Link href="/privacy">Privacy Policy</Link>.
        </p>
      </div>
    </div>
  );
}
