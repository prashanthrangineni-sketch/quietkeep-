// src/components/map/ShopMapPin.js
// The price bubble pin for one shop on the nearby map. Built with textContent only:
// shop names and prices come from shop owners and must never be read as page code.
import { formatPrice } from '@/lib/nearby/shop-links';

export function createPinElement(shop, { selected = false, onSelect } = {}) {
  const el = document.createElement('button');
  el.type = 'button';
  el.setAttribute('aria-label', `${shop.shop_name || 'Shop'}${shop.price ? `, ${formatPrice(shop.price)}` : ''}`);
  el.dataset.testid = 'nearby-pin';
  Object.assign(el.style, {
    padding: '4px 9px',
    borderRadius: '999px',
    border: selected ? '2px solid #fff' : '1px solid rgba(15,23,42,0.15)',
    background: selected ? '#4f46e5' : '#ffffff',
    color: selected ? '#ffffff' : '#0f172a',
    fontSize: '12px',
    fontWeight: '800',
    fontFamily: "'Inter',-apple-system,sans-serif",
    boxShadow: '0 2px 6px rgba(15,23,42,0.25)',
    cursor: 'pointer',
    whiteSpace: 'nowrap',
  });
  el.textContent = formatPrice(shop.price) || '•';
  if (typeof onSelect === 'function') {
    el.addEventListener('click', (e) => { e.stopPropagation(); onSelect(shop); });
  }
  return el;
}
