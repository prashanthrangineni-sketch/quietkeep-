// Own title and canonical address for the pricing page. Without this it inherited the
// home page's canonical, which tells search engines the page is a copy of the home page.
export const metadata = {
  title: 'Pricing: Free, Personal and Business Plans', // the site template adds " | QuietKeep"
  description: 'QuietKeep plans and prices in rupees: start free, then pick a monthly or yearly plan for personal use, family or your shop.',
  alternates: { canonical: 'https://www.quietkeep.com/pricing' },
  openGraph: { title: 'QuietKeep Pricing', url: 'https://www.quietkeep.com/pricing' },
};

export default function PricingLayout({ children }) {
  return children;
}
