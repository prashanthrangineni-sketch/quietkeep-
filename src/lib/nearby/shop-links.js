// src/lib/nearby/shop-links.js
// Small helpers for the nearby shop card (nearby plan, map step, 29 Nov 2026).
// Every link here carries the SHOP's details only, never the person's position.

// Indian mobile/landline digits only. Returns '' when the number is not usable.
export function cleanPhone(phone) {
  let d = String(phone || '').replace(/\D/g, '');
  if (d.length === 12 && d.startsWith('91')) d = d.slice(2);
  if (d.length === 11 && d.startsWith('0')) d = d.slice(1);
  return d.length === 10 ? d : '';
}

export function callUrl(phone) {
  const d = cleanPhone(phone);
  return d ? `tel:+91${d}` : null;
}

// WhatsApp only for mobile numbers (start with 6-9).
export function whatsappUrl(phone, itemName) {
  const d = cleanPhone(phone);
  if (!d || !/^[6-9]/.test(d)) return null;
  const text = itemName ? `?text=${encodeURIComponent(`Hi, is ${itemName} available?`)}` : '';
  return `https://wa.me/91${d}${text}`;
}

// Directions to the shop. Only the shop's own position (or address) goes in the link;
// the phone's maps app works out the starting point itself.
export function directionsUrl(shop) {
  if (shop && pinnable([shop]).length === 1) {
    const lat = Number(shop.shop_lat), lng = Number(shop.shop_lng);
    return `https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}`;
  }
  const addr = String((shop && shop.address) || '').trim();
  return addr ? `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(addr)}` : null;
}

export function formatPrice(price) {
  const n = Number(price);
  if (price === null || price === undefined || !Number.isFinite(n) || n <= 0) return null;
  return '₹' + n.toLocaleString('en-IN', { maximumFractionDigits: 2 });
}

export function formatDistance(km) {
  const n = Number(km);
  if (km === null || km === undefined || !Number.isFinite(n)) return null;
  return n < 1 ? `${Math.max(50, Math.round(n * 1000 / 50) * 50)} m` : `${n.toFixed(1)} km`;
}

const AVAILABILITY = {
  in_stock: { label: 'In stock', color: '#16a34a' },
  few_left: { label: 'Few left', color: '#d97706' },
  available_while_open: { label: 'Available while open', color: '#16a34a' },
  call_to_confirm: { label: 'Call to confirm', color: '#64748b' },
};
export function availabilityLabel(word) {
  return AVAILABILITY[word] || AVAILABILITY.call_to_confirm;
}

// Only shops with a usable position can be pinned on the map.
export function pinnable(shops) {
  return (Array.isArray(shops) ? shops : []).filter((s) => {
    if (!s || s.shop_lat === null || s.shop_lat === undefined || s.shop_lat === '' ||
        s.shop_lng === null || s.shop_lng === undefined || s.shop_lng === '') return false;
    const lat = Number(s.shop_lat), lng = Number(s.shop_lng);
    return Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 && (lat !== 0 || lng !== 0);
  });
}
