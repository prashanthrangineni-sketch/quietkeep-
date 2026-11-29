// tests/nearby-map.test.mjs - "Shops near me" map and shop card (nearby plan, map step, 29 Nov 2026).
import { readFileSync } from 'node:fs';
import { cleanPhone, callUrl, whatsappUrl, directionsUrl, formatPrice, formatDistance, availabilityLabel, pinnable } from '../src/lib/nearby/shop-links.js';

let pass = 0, fail = 0;
function check(name, ok) { console.log((ok ? 'PASS' : 'FAIL') + '  ' + name); ok ? pass++ : fail++; }
const root = new URL('../', import.meta.url);
const read = (p) => readFileSync(new URL(p, root), 'utf8');
const code = (s) => s.replace(/\/\*[^]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

// --- phone, call and WhatsApp links
check('phone numbers are cleaned to 10 digits', cleanPhone('+91 98480 22338') === '9848022338' && cleanPhone('09848022338') === '9848022338' && cleanPhone('040-2345 6789') === '4023456789');
check('an unusable phone number gives no button', cleanPhone('12345') === '' && callUrl('') === null && callUrl(null) === null && whatsappUrl('abc') === null);
check('Call opens the dialler with the shop number', callUrl('98480 22338') === 'tel:+919848022338');
check('WhatsApp only for mobile numbers', whatsappUrl('4023456789') === null && whatsappUrl('9848022338').startsWith('https://wa.me/919848022338'));
check('WhatsApp message names the item and is safely encoded', whatsappUrl('9848022338', 'Dolo 650 & more') === 'https://wa.me/919848022338?text=' + encodeURIComponent('Hi, is Dolo 650 & more available?'));

// --- directions carry the shop's position only
check('Directions go to the shop position', directionsUrl({ shop_lat: 17.45, shop_lng: 78.39 }) === 'https://www.google.com/maps/dir/?api=1&destination=17.45,78.39');
check('Directions fall back to the shop address', directionsUrl({ address: 'Kondapur, Hyderabad' }) === 'https://www.google.com/maps/dir/?api=1&destination=' + encodeURIComponent('Kondapur, Hyderabad'));
check('Directions never include a starting point (the person\'s position)', !/origin=/.test(directionsUrl({ shop_lat: 17.45, shop_lng: 78.39 })));
check('no position and no address gives no Directions button', directionsUrl({}) === null && directionsUrl({ shop_lat: 0, shop_lng: 0 }) === null);

// --- price, distance, availability
check('price shown in rupees', formatPrice(20) === '₹20' && formatPrice(1250.5) === '₹1,250.5');
check('no price or zero price is not shown as ₹0', formatPrice(null) === null && formatPrice(0) === null && formatPrice('x') === null);
check('distance in metres under 1 km, else km', formatDistance(0.18) === '200 m' && formatDistance(0.01) === '50 m' && formatDistance(2.345) === '2.3 km' && formatDistance(null) === null);
check('every Cart2Save stock word has a plain label; unknown words say "call to confirm"',
  availabilityLabel('in_stock').label === 'In stock' && availabilityLabel('few_left').label === 'Few left' &&
  availabilityLabel('available_while_open').label === 'Available while open' && availabilityLabel('weird').label === 'Call to confirm');
check('only shops with a real position get a pin', pinnable([{ shop_lat: 17.45, shop_lng: 78.39 }, { shop_lat: null, shop_lng: 78 }, { shop_lat: 0, shop_lng: 0 }, { shop_lat: 200, shop_lng: 1 }]).length === 1 && pinnable(null).length === 0);

// --- the map
const map = code(read('src/components/map/NearbyMapView.jsx'));
check('free OpenStreetMap tiles, no Google Maps', /tile\.openstreetmap\.org/.test(map) && !/maps\.googleapis|google\.maps/.test(map));
check('OpenStreetMap credit is shown', /OpenStreetMap<\/a> contributors/.test(map) && /attributionControl: \{ compact: false \}/.test(map));
check('no pin or marker is drawn for the person', (map.match(/new lib\.Marker/g) || []).length === 1 && /pinnable\(shops\)/.test(map));
check('the map library loads only when the map is shown', /await import\('maplibre-gl'\)/.test(map));
check('if the map fails, the list still works', /The map could not load\. The list below still works\./.test(map));

// --- the pin
const pin = code(read('src/components/map/ShopMapPin.js'));
check('shop names and prices are shown as text, never as page code', /textContent/.test(pin) && !/innerHTML|insertAdjacentHTML|outerHTML/.test(pin));

// --- the shop card
const card = code(read('src/components/map/ShopCard.jsx'));
check('card shows shop, item, price, distance, open or closed, freshness', ['shop.shop_name', 'shop.item_name', 'formatPrice(shop.price)', 'formatDistance(shop.distance_km)', 'shop.is_open_now', 'shop.updated_ago'].every((s) => card.includes(s)));
check('card says prices are the shop\'s own and to call to confirm', /Price and stock as told by the shop\. Please call to confirm before you go\./.test(card));
check('card has Directions, Call and WhatsApp, and nothing that books or pays', /nearby-directions/.test(card) && /nearby-call/.test(card) && /nearby-whatsapp/.test(card) && !/upi:|razorpay|book|pay\b/i.test(card));
check('links that leave the app open safely', (card.match(/target="_blank" rel="noopener noreferrer"/g) || []).length === 2 && !/dangerouslySetInnerHTML/.test(card));

// --- the page
const page = code(read('src/app/nearby/page.jsx'));
check('page asks the server whether it is switched on, and shows "not available yet" when off', /fetch\('\/api\/nearby\/status'/.test(page) && /data-testid="nearby-off"/.test(page) && /This is not available yet\./.test(page));
check('when off, nothing is searched (search box only exists when on)', page.indexOf('data-testid="nearby-off"') < page.indexOf('onSubmit={runSearch}') && /\{!enabled \? \(/.test(page));
check('signed out is sent to sign in', /if \(!user\) \{ router\.replace\('\/login'\); return; \}/.test(page));
check('location is asked only when the person taps the button', (page.match(/getCoarsePosition\(\)/g) || []).length === 1 && /const useMyLocation = useCallback\(async \(\) => \{\s*setLocating\(true\)/.test(page));
check('location is not saved anywhere (no storage, no account write)', !/localStorage|sessionStorage|supabase\.from|\.insert\(|\.upsert\(/.test(page));
check('pincode works instead of location', /\{ pincode: pincode\.trim\(\) \}/.test(page));
check('empty result says so honestly, no sample shops', /No nearby shop has listed this yet\./.test(page) && !/demo|sample|DEMO/.test(page));
check('nothing is logged', !/console\.(log|warn|error|info)/.test(page + map + card + pin));

// --- the on/off check
const status = code(read('src/app/api/nearby/status/route.js'));
check('on/off check answers a yes/no only, never cached', /NextResponse\.json\(\{ enabled: isNearbyEnabled\(\) \}/.test(status) && /no-store/.test(status) && !/process\.env\.(QK_|SUPABASE|CART2SAVE)/.test(status));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
