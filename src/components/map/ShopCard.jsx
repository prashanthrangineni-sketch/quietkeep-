'use client';
// src/components/map/ShopCard.jsx
// One shop from the nearby search: what it has, the price, how far, open or not, how fresh,
// and three buttons: Directions, Call, WhatsApp. No booking and no payment here (later steps).
// Prices and stock are the shop's own words: the card says when it was last updated and
// never claims more than the shop sent.
import { callUrl, whatsappUrl, directionsUrl, formatPrice, formatDistance, availabilityLabel } from '@/lib/nearby/shop-links';

const btn = {
  flex: 1, textAlign: 'center', padding: '9px 6px', borderRadius: 10, fontSize: 13, fontWeight: 700,
  textDecoration: 'none', border: '1px solid var(--border)', color: 'var(--text)', background: 'var(--surface)',
};

export default function ShopCard({ shop, selected = false, onClick }) {
  if (!shop) return null;
  const price = formatPrice(shop.price);
  const dist = formatDistance(shop.distance_km);
  const avail = availabilityLabel(shop.availability);
  const call = callUrl(shop.phone);
  const wa = whatsappUrl(shop.phone, shop.item_name);
  const dir = directionsUrl(shop);

  return (
    <div
      data-testid="nearby-shop-card"
      onClick={onClick}
      style={{
        background: 'var(--surface)', borderRadius: 14, padding: 14, cursor: onClick ? 'pointer' : 'default',
        border: selected ? '2px solid var(--primary)' : '1px solid var(--border)',
      }}
    >
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10 }}>
        <div style={{ minWidth: 0 }}>
          <div style={{ fontSize: 15, fontWeight: 800, color: 'var(--text)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {shop.shop_name || 'Shop'}
          </div>
          <div style={{ fontSize: 13, color: 'var(--text-muted)', marginTop: 2 }}>{shop.item_name}</div>
        </div>
        {price && <div style={{ fontSize: 17, fontWeight: 800, color: 'var(--text)', flexShrink: 0 }}>{price}</div>}
      </div>

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 8, fontSize: 12 }}>
        <span style={{ color: avail.color, fontWeight: 700 }}>● {avail.label}</span>
        {dist && <span style={{ color: 'var(--text-muted)' }}>{dist} away</span>}
        <span style={{ color: shop.is_open_now ? '#16a34a' : '#dc2626', fontWeight: 600 }}>{shop.is_open_now ? 'Open now' : 'Closed now'}</span>
        {shop.updated_ago && <span style={{ color: 'var(--text-muted)' }}>{shop.updated_ago}</span>}
      </div>
      {shop.address && <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 6 }}>{shop.address}</div>}
      <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 6 }}>Price and stock as told by the shop. Please call to confirm before you go.</div>

      {selected && (
        <div style={{ display: 'flex', gap: 8, marginTop: 12 }} onClick={(e) => e.stopPropagation()}>
          {dir && <a href={dir} target="_blank" rel="noopener noreferrer" style={btn} data-testid="nearby-directions">Directions</a>}
          {call && <a href={call} style={btn} data-testid="nearby-call">Call</a>}
          {wa && <a href={wa} target="_blank" rel="noopener noreferrer" style={btn} data-testid="nearby-whatsapp">WhatsApp</a>}
        </div>
      )}
    </div>
  );
}
