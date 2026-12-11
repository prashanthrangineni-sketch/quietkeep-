// Public guide pages for search engines and AI assistants (task B4).
//
// Every statement about QuietKeep below is what the public site already says
// (src/app/home-client.jsx feature lists, src/app/pricing/page.jsx plans and
// FAQs). Prices are the ones published on /pricing. No user counts, ratings or
// reviews. Business features that are not yet live for shops (for example the
// spoken payment confirmation) are deliberately not described here.
//
// Target search query and competitor pages for each guide: docs/seo/README.md.

export const SITE = 'https://www.quietkeep.com';
export const GUIDES_UPDATED = '2026-12-02';

export const GUIDES = [
  {
    slug: 'voice-reminder-app',
    title: 'Voice reminder app in Telugu, Hindi and English',
    metaTitle: 'Voice Reminder App in Telugu, Hindi & English | QuietKeep',
    description:
      'Set reminders by speaking, in Telugu, Hindi or English, and have them spoken back to you. How voice reminders work in QuietKeep, what is free and what Plus adds.',
    summary:
      'QuietKeep is a voice-first reminder and notes app for India. Say a reminder in Telugu, Hindi or English (for example "Call dad Sunday"), and QuietKeep sets it and speaks it aloud when it is due, instead of just buzzing. Voice input and up to 5 smart reminders a day are free; the Plus plan adds unlimited AI help, Hindi and Telugu voice input through Sarvam AI, and WhatsApp reminders.',
    sections: [
      {
        heading: 'Why voice reminders',
        paragraphs: [
          'Typing a reminder is slow, so most people do not do it, and a silent notification is easy to swipe away. Saying the reminder takes a second, and hearing it spoken back makes it hard to miss. For people who think in Telugu or Hindi, speaking in their own language is faster still.',
        ],
      },
      {
        heading: 'How it works in QuietKeep',
        bullets: [
          'Open Aaria, the assistant inside QuietKeep: long-press or tap the widget.',
          'Just talk, in your language. QuietKeep understands what you mean, not just keywords.',
          'It does the task: sets the reminder or alarm, stores the note, and tells you it is done.',
          'It speaks the reminder aloud when it is due, not just a buzz.',
          'Over time it suggests the reminder you usually set.',
        ],
      },
      {
        heading: 'What is free and what Plus adds',
        paragraphs: [
          'Free: unlimited keeps and notes, smart reminders (5 a day), the Indian calendar with Panchangam, a basic daily brief, Drive Mode, Emergency SOS, a family space for 2 members and voice input in the browser.',
          'Plus (₹99 a month, less when paid yearly): everything in Free, plus unlimited AI help, voice input through Sarvam AI for Hindi and Telugu, WhatsApp reminders, the warranty wallet with WhatsApp invoice reading, a 10-member family space, a 5 GB memory vault, a daily brief with AI summary and priority support.',
        ],
      },
    ],
    faqs: [
      {
        q: 'Can I set reminders in Telugu or Hindi?',
        a: 'Yes. QuietKeep takes voice input in Telugu, Hindi and English. The Plus plan adds Sarvam AI voice input for Hindi and Telugu.',
      },
      {
        q: 'Is QuietKeep free?',
        a: 'Yes. The Free plan is free forever, with no credit card. It includes up to 5 smart reminders a day. Paid plans start at ₹99 a month.',
      },
      {
        q: 'Does QuietKeep speak the reminder?',
        a: 'Yes. QuietKeep speaks the reminder aloud when it is due, instead of only showing a notification.',
      },
      {
        q: 'Is there an Android app?',
        a: 'Yes. QuietKeep is on Google Play, and also works in the browser at quietkeep.com.',
      },
    ],
  },
  {
    slug: 'panchangam-calendar-app',
    title: 'Panchangam calendar app with reminders: tithi and nakshatra over your own calendar',
    metaTitle: 'Panchangam Calendar App with Reminders | QuietKeep',
    description:
      'See tithi and nakshatra from the Telugu, Hindi, Tamil or Islamic calendar alongside your own appointments and reminders, with a spoken morning brief. Free in QuietKeep.',
    summary:
      'QuietKeep shows the Indian calendar (tithi and nakshatra from the Telugu, Hindi, Tamil or Islamic calendars) over your own calendar, so festivals and auspicious days sit next to your appointments and reminders. A spoken daily brief each morning reads out your reminders, calendar, weather and the Panchangam. The Indian calendar and Panchangam are part of the Free plan.',
    sections: [
      {
        heading: 'Why one calendar instead of two',
        paragraphs: [
          'Many Indian families check a printed or app Panchangam for tithi, nakshatra and festival days, and a separate phone calendar for work and appointments. Keeping them apart means checking twice, and missing the overlap: a family event on a day you have already booked, or a festival that needs planning ahead.',
        ],
      },
      {
        heading: 'What QuietKeep shows',
        bullets: [
          'Tithi and nakshatra for each day.',
          'Telugu, Hindi, Tamil and Islamic calendars, shown over your own calendar.',
          'Your reminders and appointments on the same view.',
          'A spoken morning card (the daily brief) with reminders, calendar, weather, Panchangam and nudges.',
        ],
      },
      {
        heading: 'Reminders for the days that matter',
        paragraphs: [
          'Say a reminder for a festival, a vratam or a family function in your own language, and QuietKeep sets it and speaks it back when it is due. With the Family plan, family members can share calendars and keeps.',
        ],
      },
    ],
    faqs: [
      {
        q: 'Is the Panchangam free in QuietKeep?',
        a: 'Yes. The Indian calendar with Panchangam is part of the Free plan.',
      },
      {
        q: 'Which Indian calendars does QuietKeep show?',
        a: 'Telugu, Hindi, Tamil and Islamic calendars, including tithi and nakshatra, over your own calendar.',
      },
      {
        q: 'What is the daily brief?',
        a: 'A spoken morning card with your reminders, calendar, weather, Panchangam and nudges. A basic brief is free; Plus adds an AI summary.',
      },
    ],
  },
  {
    slug: 'family-organiser-app',
    title: 'Family organiser app for Indian families: shared reminders, calendars and kids profiles',
    metaTitle: 'Family Organiser App for Indian Families | QuietKeep',
    description:
      'Share reminders, notes and calendars with your family, set up kids profiles with a PIN lock, and keep emergency contacts in one place. What QuietKeep Free, Plus and Family include.',
    summary:
      'QuietKeep has a family space for shared keeps (notes and reminders), shared calendars, kids profiles with a PIN lock, and emergency contacts and location. The Free plan covers a family of 2, Plus covers 10 members, and the Family plan (₹199 a month) covers unlimited members with sub-accounts and an admin dashboard.',
    sections: [
      {
        heading: 'What a family organiser should do',
        bullets: [
          'One place for shared lists, notes and reminders, so nothing lives only in one person\'s head.',
          'A shared calendar for school events, appointments and family functions.',
          'Safe profiles for children, which they cannot change or leave on their own.',
          'Emergency contacts and location for when something goes wrong.',
        ],
      },
      {
        heading: 'Family features in QuietKeep',
        bullets: [
          'Family space: shared keeps, kids profiles with PIN lock, emergency contacts and location.',
          'Emergency SOS and Drive Mode are in every plan, including Free.',
          'Family plan: unlimited family members, Kids Space with PIN lock, a 20 GB memory vault, an admin dashboard, shared keeps and calendars, and sub-accounts.',
        ],
      },
      {
        heading: 'Plans at a glance',
        bullets: [
          'Free: family space for 2 members.',
          'Plus, ₹99 a month: family space for 10 members.',
          'Family, ₹199 a month: unlimited members. Yearly billing costs less per month.',
          'Paid plans start with a 14-day free trial; after it ends you move to the Free plan unless you upgrade. Payment by UPI, cards, net banking or wallets, in rupees.',
        ],
      },
    ],
    faqs: [
      {
        q: 'How many family members can use QuietKeep?',
        a: 'Free covers 2 members, Plus covers 10, and the Family plan covers unlimited members.',
      },
      {
        q: 'Can children have their own profile?',
        a: 'Yes. QuietKeep has kids profiles with a PIN lock; the Family plan adds a full Kids Space.',
      },
      {
        q: 'What happens after the free trial?',
        a: 'After 14 days you automatically move to the Free plan, with no charge. You can cancel a paid plan any time from Settings; your data is not deleted.',
      },
    ],
  },
  {
    slug: 'voice-gst-billing-app-small-business',
    title: 'Voice billing and GST invoices for small shops: QuietKeep Business',
    metaTitle: 'Voice GST Billing App for Small Shops | QuietKeep Business',
    description:
      'Make GST bills, keep your khata and track stock by speaking, in your own language. What QuietKeep Business includes for kirana stores and small businesses, and what it costs.',
    summary:
      'QuietKeep Business lets a shop owner make GST-correct bills and keep the khata (ledger) by voice, in their own language, with inventory that updates on every sale and low-stock alerts. It also covers staff attendance with GPS check-in, payroll with PF and ESIC calculation, compliance reminders and a customer list. Business costs ₹299 a month; Business Team, for a business with staff or a fleet, costs ₹999 a month. Yearly billing costs less per month.',
    sections: [
      {
        heading: 'Why voice billing for small shops',
        paragraphs: [
          'At a busy counter there is no time to type item by item. Speaking the order ("Do Parle-G, ek Surf") is how the shopkeeper already thinks, and a voice bill keeps the counter moving while the ledger and stock stay correct in the background.',
        ],
      },
      {
        heading: 'What QuietKeep Business includes',
        bullets: [
          'GST invoicing with CGST and SGST.',
          'A voice business ledger (khata), in your language.',
          'Inventory management: every sale reduces stock, with low-stock alerts and reorder lists.',
          'Staff attendance with GPS check-in, payroll with PF and ESIC worked out, and payslips on WhatsApp.',
          'Compliance reminders, a customer list (CRM) and a team task board.',
          'One scanner that reads barcodes, UPI QR codes and invoices.',
        ],
      },
      {
        heading: 'Who it fits',
        paragraphs: [
          'QuietKeep Business is built to start as a shop khata and grow to multi-branch roles, approvals and GST reports. It is designed for retail and kirana stores, restaurants, salons and services, clinics and pharmacies, coaching centres and schools, logistics, construction and corporate operations, including people-only businesses with no cash counter.',
        ],
      },
    ],
    faqs: [
      {
        q: 'How much does QuietKeep Business cost?',
        a: 'Business costs ₹299 a month and Business Team, for a business with staff or a fleet, ₹999 a month. Paying yearly costs less per month; see the pricing page for the yearly price.',
      },
      {
        q: 'Can QuietKeep make GST invoices?',
        a: 'Yes. The Business plan includes GST invoicing with CGST and SGST.',
      },
      {
        q: 'Does it work in Telugu and Hindi?',
        a: 'Yes. QuietKeep takes voice input in Telugu, Hindi and English.',
      },
      {
        q: 'Does it work for businesses without a cash counter?',
        a: 'Yes. Attendance, task assignment and follow-up nudges work for service and operations businesses with no cash counter.',
      },
    ],
  },
];

export function guideBySlug(slug) {
  return GUIDES.find((g) => g.slug === slug) || null;
}

export function guideUrl(slug) {
  return `${SITE}/guides/${slug}`;
}

/** FAQPage + Article + BreadcrumbList structured data for one guide. */
export function guideJsonLd(g) {
  const url = guideUrl(g.slug);
  return [
    {
      '@context': 'https://schema.org',
      '@type': 'FAQPage',
      url,
      mainEntity: g.faqs.map((f) => ({
        '@type': 'Question',
        name: f.q,
        acceptedAnswer: { '@type': 'Answer', text: f.a },
      })),
    },
    {
      '@context': 'https://schema.org',
      '@type': 'Article',
      headline: g.title,
      description: g.description,
      url,
      dateModified: GUIDES_UPDATED,
      inLanguage: 'en-IN',
      about: { '@type': 'SoftwareApplication', name: 'QuietKeep', url: SITE },
      publisher: { '@type': 'Organization', name: 'Pranix AI Labs Private Limited', url: 'https://www.pranixailabs.com' },
    },
    {
      '@context': 'https://schema.org',
      '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'QuietKeep', item: SITE },
        { '@type': 'ListItem', position: 2, name: 'Guides', item: `${SITE}/guides` },
        { '@type': 'ListItem', position: 3, name: g.title, item: url },
      ],
    },
  ];
}
