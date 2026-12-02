import Link from 'next/link';
import GuideShell from '@/components/seo/GuideShell';
import { GUIDES, SITE } from '@/lib/seo/guides';

export const metadata = {
  title: { absolute: 'Guides: Voice Reminders, Panchangam, Family and Shop Billing | QuietKeep' },
  description:
    'Plain guides from QuietKeep: voice reminders in Telugu, Hindi and English, a Panchangam calendar with reminders, a family organiser, and voice GST billing for small shops.',
  alternates: { canonical: `${SITE}/guides` },
};

export default function GuidesIndex() {
  return (
    <GuideShell>
      <h1 style={{ fontSize: 'clamp(28px, 5vw, 40px)', fontWeight: 900, margin: '8px 0 12px' }}>Guides</h1>
      <p style={{ fontSize: 16, lineHeight: 1.7, margin: '0 0 22px' }}>How QuietKeep helps at home and at work, explained simply.</p>
      {GUIDES.map((g) => (
        <div key={g.slug} style={{ borderTop: '1px solid var(--border, #e2e8f0)', padding: '16px 0' }}>
          <h2 style={{ fontSize: 19, fontWeight: 800, margin: '0 0 6px' }}>
            <Link href={`/guides/${g.slug}`} style={{ color: 'inherit', textDecoration: 'none' }}>{g.title}</Link>
          </h2>
          <p style={{ fontSize: 14.5, lineHeight: 1.65, margin: 0, color: 'var(--text-muted, #475569)' }}>{g.description}</p>
        </div>
      ))}
    </GuideShell>
  );
}
