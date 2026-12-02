export interface SiteConfig {
  defaultBase: string
  canonicalBase: string
  pages: { path: string; expect?: string[]; canonical?: false }[]
  files?: { path: string; status?: number; contains?: string }[]
  guarded?: { path: string; method?: 'GET' | 'POST'; expect: 'redirect' | 'refuse'; to?: RegExp }[]
  headers?: string[]
}

export const SITE: SiteConfig = {
  defaultBase: 'https://quietkeep.com',
  canonicalBase: 'https://quietkeep.com',
  pages: [
    { path: '/', expect: ['Aaria'] },
    { path: '/pricing' },
    { path: '/guides' },
    { path: '/guides/voice-reminder-app' },
    { path: '/guides/panchangam-calendar-app' },
    { path: '/guides/family-organiser-app' },
    { path: '/guides/voice-gst-billing-app-small-business' },
    { path: '/contact', expect: ['81436 19595'] },
    { path: '/privacy' },
    { path: '/terms' },
  ],
  files: [
    { path: '/robots.txt', contains: 'Sitemap:' },
    { path: '/manifest.json' },
    { path: '/sw.js' },
  ],
  guarded: [],
  headers: ['strict-transport-security', 'x-content-type-options', 'referrer-policy'],
}
