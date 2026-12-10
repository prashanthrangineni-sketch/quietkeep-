// src/lib/low-stock.js
// Low-stock alert and reorder lists (readiness item 9, 10 Dec 2026).

/** Items at or below their alert level (items made on the spot are never "low"). */
export function lowStockItems(items) {
  return (items || []).filter((i) => !i.is_made_on_spot
    && Number.isFinite(parseFloat(i.min_stock_alert))
    && (parseFloat(i.current_stock) || 0) <= parseFloat(i.min_stock_alert));
}

/**
 * One reorder list per supplier phone, so a shopkeeper sends each supplier
 * one WhatsApp message. Items with no supplier phone are grouped last
 * (phone null): that list can be shared to anyone.
 * @returns {Array<{ phone: string|null, supplier: string|null, items: object[] }>}
 */
export function reorderGroups(items) {
  const groups = new Map();
  for (const it of lowStockItems(items)) {
    // "+91 098480 12345": the trunk 0 after the country code goes too.
    const digits = String(it.supplier_phone || '').replace(/[^0-9]/g, '').replace(/^0+/, '').replace(/^910(?=\d{10}$)/, '91');
    const phone = digits.length >= 10 ? (digits.length === 10 ? `91${digits}` : digits) : null;
    const key = phone || '';
    if (!groups.has(key)) groups.set(key, { phone, supplier: phone ? (it.supplier_name || null) : null, items: [] });
    const g = groups.get(key);
    if (phone && !g.supplier && it.supplier_name) g.supplier = it.supplier_name;
    g.items.push(it);
  }
  return [...groups.values()].sort((a, b) => (a.phone ? 0 : 1) - (b.phone ? 0 : 1));
}

/** How much to order: back up to twice the alert level (at least 1). */
export function suggestedQty(item) {
  const alert = parseFloat(item.min_stock_alert) || 0;
  const stock = Math.max(0, parseFloat(item.current_stock) || 0);
  return Math.max(1, Math.ceil(alert * 2 - stock));
}

/** The WhatsApp text for one reorder list. `t` is the inventory words. */
export function reorderText(group, shopName, t, unitName = (u) => u || '') {
  const lines = group.items.map((it) => `• ${it.name}: ${suggestedQty(it)} ${unitName(it.unit)}`.trimEnd());
  return [t('reorderListHead', { shop: shopName || '' }), ...lines, t('reorderListFoot')].join('\n');
}
