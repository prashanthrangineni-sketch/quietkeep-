import Link from 'next/link';
import { notFound } from 'next/navigation';
import GuideShell from '@/components/seo/GuideShell';
import { GUIDES, GUIDES_UPDATED, guideBySlug, guideJsonLd, guideUrl } from '@/lib/seo/guides';

// Built once at deploy time; any other slug is a 404.
export const dynamicParams = false;

export function generateStaticParams() {
  return GUIDES.map((g) => ({ slug: g.slug }));
}

export async function generateMetadata({ params }) {
  const g = guideBySlug((await params).slug);
  if (!g) return {};
  return {
    title: { absolute: g.metaTitle },
    description: g.description,
    alternates: { canonical: guideUrl(g.slug) },
    openGraph: { title: g.metaTitle, description: g.description, url: guideUrl(g.slug), type: 'article', siteName: 'QuietKeep', locale: 'en_IN' },
  };
}

const h2 = { fontSize: 22, fontWeight: 800, margin: '30px 0 10px' };
const p = { fontSize: 15.5, lineHeight: 1.75, margin: '0 0 12px' };

export default async function GuidePage({ params }) {
  const g = guideBySlug((await params).slug);
  if (!g) notFound();
  const others = GUIDES.filter((o) => o.slug !== g.slug);
  return (
    <GuideShell>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(guideJsonLd(g)) }} />
      <article>
        <nav aria-label="Breadcrumb" style={{ fontSize: 13, color: 'var(--text-muted, #475569)', margin: '8px 0 14px' }}>
          <Link href="/" style={{ color: 'inherit' }}>QuietKeep</Link> › <Link href="/guides" style={{ color: 'inherit' }}>Guides</Link>
        </nav>
        <h1 style={{ fontSize: 'clamp(26px, 4.6vw, 38px)', fontWeight: 900, lineHeight: 1.2, margin: '0 0 8px' }}>{g.title}</h1>
        <p style={{ fontSize: 12.5, color: 'var(--text-muted, #475569)', margin: '0 0 18px' }}>Updated {GUIDES_UPDATED}</p>
        <p style={{ ...p, fontSize: 17, background: 'rgba(99,102,241,0.08)', borderRadius: 12, padding: '16px 18px' }}>{g.summary}</p>
        {g.sections.map((s) => (
          <section key={s.heading}>
            <h2 style={h2}>{s.heading}</h2>
            {s.paragraphs?.map((t) => <p key={t.slice(0, 40)} style={p}>{t}</p>)}
            {s.bullets && (
              <ul style={{ paddingLeft: 20, margin: '0 0 12px' }}>
                {s.bullets.map((b) => <li key={b.slice(0, 40)} style={{ ...p, margin: '0 0 6px' }}>{b}</li>)}
              </ul>
            )}
          </section>
        ))}
        <section>
          <h2 style={h2}>Questions and answers</h2>
          {g.faqs.map((f) => (
            <div key={f.q} style={{ borderTop: '1px solid var(--border, #e2e8f0)', padding: '14px 0' }}>
              <h3 style={{ fontSize: 16.5, fontWeight: 700, margin: '0 0 6px' }}>{f.q}</h3>
              <p style={{ ...p, margin: 0 }}>{f.a}</p>
            </div>
          ))}
        </section>
        <p style={{ margin: '26px 0' }}>
          <Link href="/login" style={{ background: '#6366f1', color: '#fff', padding: '13px 24px', borderRadius: 12, fontWeight: 700, textDecoration: 'none', display: 'inline-block', marginRight: 12 }}>Start free →</Link>
          <Link href="/pricing" style={{ color: '#6366f1', fontWeight: 700 }}>See all plans</Link>
        </p>
        <section>
          <h2 style={h2}>More guides</h2>
          <ul style={{ paddingLeft: 20 }}>
            {others.map((o) => (
              <li key={o.slug} style={{ ...p, margin: '0 0 6px' }}><Link href={`/guides/${o.slug}`} style={{ color: '#6366f1' }}>{o.title}</Link></li>
            ))}
          </ul>
        </section>
      </article>
    </GuideShell>
  );
}
