// src/lib/kitchen-tickets.js — kitchen order tickets (readiness item 10,
// part 3). Plain functions, so the checks are tested without a browser.

/** The kitchen tables are not there yet (migration 20261210190000 not applied). */
export function kitchenMissing(e) {
  if (!e) return false;
  if (e.code === '42P01' || e.code === 'PGRST205' || e.code === '42703') return true;
  const m = String(e.message || '');
  if ((e.code === 'PGRST202' || e.code === '42883') && /kitchen_/.test(m)) return true;
  return /business_kitchen_tickets|ticket_id/.test(m) && /does not exist|schema cache/.test(m);
}

/** One ticket as the kitchen sees it: table name, number, time, dishes.
 *  A dish shows the quantity that was sent; if it was changed since, `now`
 *  holds the new quantity. A cancelled dish or a cancelled order is marked,
 *  so the cook never makes food nobody will eat. */
export function ticketView(t, lines, tables, orders) {
  const table = (tables || []).find((x) => x.id === t.table_id);
  const order = (orders || []).find((o) => o.id === t.order_id);
  return {
    id: t.id, order_id: t.order_id, table_id: t.table_id, table: table ? table.name : null,
    kot_no: t.kot_no, kot_date: t.kot_date, status: t.status, created_at: t.created_at, ready_at: t.ready_at || null,
    order_cancelled: order?.status === 'cancelled',
    lines: (lines || []).filter((l) => l.ticket_id === t.id)
      .map((l) => {
        const sent = l.sent_quantity == null ? Number(l.quantity) : Number(l.sent_quantity);
        const cur = Number(l.quantity);
        return { id: l.id, name: l.name, quantity: sent, now: cur !== sent ? cur : null, note: l.note || null, cancelled: l.status === 'cancelled' };
      }),
  };
}

/** How long ago, in whole minutes (never below 0). */
export function minutesSince(iso, now = Date.now()) {
  const t = Date.parse(iso);
  return Number.isFinite(t) ? Math.max(0, Math.floor((now - t) / 60000)) : null;
}

/** A quantity as a cook reads it: 2, ½, 1½, 0.25. */
export function qtyText(q) {
  const n = Number(q);
  if (!Number.isFinite(n)) return '';
  const whole = Math.floor(n);
  const frac = Math.round((n - whole) * 1000) / 1000;
  if (frac === 0.5) return whole ? `${whole}½` : '½';
  return String(Math.round(n * 1000) / 1000);
}
