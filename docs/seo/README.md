# QuietKeep: search and AI-assistant pages

Last updated 2 Dec 2026 (tasks B4 and B5).

## Guide pages

All guides live in one data file, `src/lib/seo/guides.js`, and are rendered by
`src/app/guides/[slug]/page.jsx` as static pages built at deploy time (they also
work in the APK's static export). Each has FAQPage, Article and BreadcrumbList
structured data and its own canonical address, is listed in `public/sitemap.xml`
and `public/llms.txt`, and is linked from the home page footer
(`src/app/home-client.jsx`) and the footer of every guide
(`src/components/seo/GuideShell.jsx`). Index: `/guides`.

| Page | Target search query (India) | Competitor pages looked at |
|---|---|---|
| `/guides/voice-reminder-app` | "voice reminder app", "reminder app in Telugu / Hindi" | Google Assistant reminders, AudioTask, Soniox Telugu / Hindi voice notes |
| `/guides/panchangam-calendar-app` | "Panchangam app with reminders", "Telugu calendar app" | Telugu Calendar apps on Google Play, Drik Panchang |
| `/guides/family-organiser-app` | "family organiser app India", "shared family reminders app" | Cozi, FamilyWall |
| `/guides/voice-gst-billing-app-small-business` | "GST billing app for kirana shop", "voice billing app" | Khatabook, Vyapar, OkCredit |

## Rules for the content

- Only what the public site already says (`home-client.jsx` feature lists,
  `pricing/page.jsx` plans and FAQs). Monthly prices are the published ones;
  `tests/seo-guides.test.mjs` fails if a guide quotes a price that is not on
  `/pricing`. Yearly prices are not quoted (the pricing page's yearly figures
  are rounded per month), only "yearly billing costs less per month".
- Features not yet live for shops (spoken payment confirmation) and the
  wake word are not described.
- No user counts, ratings or reviews.

## Search and AI files (B5)

- `public/llms.txt`: rewritten in the llmstxt.org layout with plans and prices,
  key pages, guides, support contact and the Hyderabad registered office (it said
  Vijayawada and described only the voice engine).
- `public/sitemap.xml`: adds `/guides`, each guide and `/contact`.
- `public/robots.txt`: explicitly allows `/guides`, `/contact` and `/llms.txt`.
- `src/app/layout.jsx` JSON-LD: Organization now has the Hyderabad address and
  Pranix logo (it said Vijayawada); SoftwareApplication now lists the Free, Plus
  and Family prices and the Play Store link.
