// Shared frame for the public guide pages (/guides, /guides/<slug>).
// Server-rendered, no client JavaScript: fast, and fully readable by search
// engines and AI assistants. Colours follow the light theme CSS variables.
import Link from 'next/link';
import { GUIDES } from '@/lib/seo/guides';

const PLAY_URL = 'https://play.google.com/store/apps/details?id=com.pranix.quietkeep';

export default function GuideShell({ children }) {
  return (
    <div style={{ minHeight: '100vh', background: 'var(--bg, #f8fafc)', color: 'var(--text, #0f172a)' }}>
      <header style={{ maxWidth: 780, margin: '0 auto', padding: '18px 20px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
        <Link href="/" style={{ fontWeight: 800, fontSize: 18, color: 'inherit', textDecoration: 'none' }}>QuietKeep</Link>
        <nav style={{ display: 'flex', gap: 16, alignItems: 'center', fontSize: 14 }}>
          <Link href="/pricing" style={{ color: 'inherit' }}>Pricing</Link>
          <Link href="/login" style={{ background: '#6366f1', color: '#fff', padding: '8px 14px', borderRadius: 10, textDecoration: 'none', fontWeight: 700 }}>Start free</Link>
        </nav>
      </header>
      <main style={{ maxWidth: 780, margin: '0 auto', padding: '8px 20px 48px' }}>{children}</main>
      <footer style={{ maxWidth: 780, margin: '0 auto', padding: '24px 20px 40px', borderTop: '1px solid var(--border, #e2e8f0)', fontSize: 13, color: 'var(--text-muted, #475569)' }}>
        <p style={{ fontWeight: 700, margin: '0 0 8px' }}>Guides</p>
        <ul style={{ listStyle: 'none', padding: 0, margin: '0 0 16px', display: 'flex', flexDirection: 'column', gap: 6 }}>
          {GUIDES.map((g) => (
            <li key={g.slug}><Link href={`/guides/${g.slug}`} style={{ color: 'inherit' }}>{g.metaTitle.split(' | ')[0]}</Link></li>
          ))}
        </ul>
        <p style={{ margin: 0 }}>
          A product of Pranix AI Labs Private Limited, Banjara Hills, Hyderabad ·{' '}
          <a href={PLAY_URL} target="_blank" rel="noopener noreferrer" style={{ color: 'inherit' }}>Google Play</a> ·{' '}
          <Link href="/privacy" style={{ color: 'inherit' }}>Privacy</Link> ·{' '}
          <Link href="/terms" style={{ color: 'inherit' }}>Terms</Link> ·{' '}
          <Link href="/contact" style={{ color: 'inherit' }}>Contact</Link>
        </p>
      </footer>
    </div>
  );
}
