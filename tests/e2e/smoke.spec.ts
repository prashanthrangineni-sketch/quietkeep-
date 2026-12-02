/**
 * Signed-out smoke suite for the LIVE site (or any preview).
 *
 *   BASE_URL=https://www.example.com npx playwright test -c playwright.smoke.config.ts
 *
 * Read-only: it opens pages and fetches public files. It never submits a form,
 * signs in, or pays. Each check is written so a non-technical reader can see
 * what "working" means from the test name alone.
 */
import { test, expect, type Page } from '@playwright/test'
import { SITE } from './site'

const BASE = (process.env.BASE_URL || SITE.defaultBase).replace(/\/$/, '')

// Console messages from things outside our control (browser extensions, ad blockers, a test
// machine that has no internet for third-party scripts).
const IGNORE_CONSOLE = [/chrome-extension:\/\//, /net::ERR_(TUNNEL_CONNECTION_FAILED|NAME_NOT_RESOLVED|INTERNET_DISCONNECTED|PROXY_CONNECTION_FAILED)/, /favicon\.ico/, /was preloaded using link preload but not used/]

async function open(page: Page, path: string) {
  const errors: string[] = []
  page.on('console', (m) => {
    if (m.type() !== 'error') return
    const t = m.text()
    if (!IGNORE_CONSOLE.some((r) => r.test(t))) errors.push(t)
  })
  page.on('pageerror', (e) => errors.push(String(e)))
  const res = await page.goto(BASE + path, { waitUntil: 'load' })
  await page.waitForTimeout(1500)
  return { res, errors }
}

for (const p of SITE.pages) {
  test.describe(`page ${p.path}`, () => {
    test('opens, has a title, no script errors, no blocked scripts', async ({ page }) => {
      const { res, errors } = await open(page, p.path)
      expect(res?.status(), 'page status').toBeLessThan(400)
      await expect(page).toHaveTitle(/\S/)
      expect(errors, 'console errors (including Content Security Policy blocks)').toEqual([])
      for (const s of p.expect ?? []) await expect(page.locator('body')).toContainText(s)
    })

    test('search basics: one canonical address that points at this page, valid structured data', async ({ page }) => {
      await open(page, p.path)
      if (p.canonical !== false) {
        const canon = await page.locator('link[rel=canonical]').getAttribute('href')
        const want = new URL(p.path, SITE.canonicalBase).pathname.replace(/\/$/, '')
        expect(new URL(canon ?? '', SITE.canonicalBase).pathname.replace(/\/$/, ''), 'canonical path').toBe(want)
      }
      const blocks = await page.locator('script[type="application/ld+json"]').allTextContents()
      for (const b of blocks) expect(() => JSON.parse(b), 'JSON-LD parses').not.toThrow()
    })

    test('fits a 360px-wide phone without sideways scrolling', async ({ browser }) => {
      const ctx = await browser.newContext({ viewport: { width: 360, height: 740 }, isMobile: true, hasTouch: true })
      const page = await ctx.newPage()
      await open(page, p.path)
      const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
      expect(over, 'pixels of sideways overflow').toBeLessThanOrEqual(1)
      await ctx.close()
    })
  })
}

test('sitemap lists only pages that open', async ({ request }) => {
  const xml = await (await request.get(BASE + '/sitemap.xml')).text()
  const locs = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => new URL(m[1]).pathname)
  expect(locs.length).toBeGreaterThan(0)
  for (const path of locs) {
    const r = await request.get(BASE + path, { maxRedirects: 0 })
    expect(r.status(), `sitemap entry ${path}`).toBe(200)
  }
})

for (const f of SITE.files ?? []) {
  test(`public file ${f.path} is reachable`, async ({ request }) => {
    const r = await request.get(BASE + f.path)
    expect(r.status()).toBe(f.status ?? 200)
    if (f.contains) expect(await r.text()).toContain(f.contains)
  })
}

for (const g of SITE.guarded ?? []) {
  test(`signed-out visitor is kept out of ${g.path}`, async ({ request }) => {
    const r = await request.fetch(BASE + g.path, { method: g.method ?? 'GET', maxRedirects: 0, data: g.method === 'POST' ? {} : undefined })
    if (g.expect === 'redirect') {
      expect([301, 302, 303, 307, 308]).toContain(r.status())
      expect(r.headers()['location'] ?? '').toMatch(g.to ?? /login|sign/i)
    } else {
      expect([401, 403, 404, 405]).toContain(r.status())
    }
  })
}

test('home page sends basic security headers', async ({ request }) => {
  const h = (await request.get(BASE + '/')).headers()
  // HSTS is added by the host (Vercel) on https only, so a local http run skips it.
  const want = (SITE.headers ?? ['strict-transport-security', 'x-content-type-options']).filter(
    (k) => BASE.startsWith('https://') || k !== 'strict-transport-security',
  )
  for (const k of want) expect(h[k], k).toBeTruthy()
})

// QuietKeep only: the visitor counter must skip the signed-in app.
test('visitor counter tag lists the signed-in app as excluded', async ({ page }) => {
  await page.goto(BASE + '/')
  const exclude = await page.locator('script[data-site="quietkeep"]').getAttribute('data-exclude')
  for (const p of ['/dashboard', '/reminders', '/settings', '/b/', '/auth/']) expect(exclude?.split(',')).toContain(p)
})

test('installable app: manifest has a name, start address and icons', async ({ request }) => {
  const m = await (await request.get(BASE + '/manifest.json')).json()
  expect(m.name || m.short_name).toBeTruthy()
  expect(m.start_url).toBeTruthy()
  expect((m.icons ?? []).length).toBeGreaterThan(0)
})
