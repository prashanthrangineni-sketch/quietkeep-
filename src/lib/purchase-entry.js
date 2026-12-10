// src/lib/purchase-entry.js
// Stock bought from a supplier (readiness item 9, 10 Dec 2026).
// One purchase raises each item's stock with a 'purchase' stock record and
// writes one expense line in the books. Every record has a fixed id worked
// out from the phone's own purchase id, so sending the same purchase again
// (a retry after a lost reply) changes nothing the second time.
import { returnRecordId } from '@/lib/inventory-stock';

const MAX_LINES = 100;
const PLAIN = /^\s*\d+(\.\d+)?\s*$/;
const plainNumber = (v) => (typeof v === 'number' ? v : (typeof v === 'string' && PLAIN.test(v) ? Number(v) : NaN));
const round2 = (n) => Math.round(n * 100) / 100;

// The database function that adds one purchase line's stock and its record
// in one step (migration 20261210150000). Two separate writes could be cut
// off in between, and then "Save again" could not tell whether the stock was
// raised: it added it twice or not at all.
const missingFunction = (e) => !!e && (e.code === 'PGRST202' || e.code === '42883');

/** A fixed id for this shop's purchase, from the phone's purchase id. */
export function purchaseId(workspaceId, clientPurchaseId) {
  return returnRecordId('purchase', workspaceId, String(clientPurchaseId));
}

/** The books' line for a purchase: a fixed id, so it is written once. */
export function purchaseLedgerId(pid) {
  return returnRecordId('purchase_ledger', pid, 'books');
}

/**
 * Check a purchase sent by the phone.
 * { client_purchase_id, supplier_name?, supplier_phone?, bill_no?, paid_by: cash|upi|credit,
 *   date?: YYYY-MM-DD, lines: [{ item_id, quantity, unit_cost? }] }
 */
export function checkPurchase(p) {
  if (!p || typeof p !== 'object') return { error: 'purchase required' };
  const clientId = p.client_purchase_id == null ? '' : String(p.client_purchase_id).trim();
  if (!clientId || clientId.length > 80) return { error: 'client_purchase_id required' };
  if (!Array.isArray(p.lines) || p.lines.length === 0) return { error: 'at least one item required' };
  if (p.lines.length > MAX_LINES) return { error: 'too many items in one purchase' };
  const paidBy = p.paid_by == null ? 'cash' : p.paid_by;
  if (!['cash', 'upi', 'credit'].includes(paidBy)) return { error: "paid_by must be 'cash', 'upi' or 'credit'" };
  let date = null;
  if (p.date) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(p.date));
    const d = m && new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
    if (!d || d.getUTCDate() !== +m[3] || d.getUTCMonth() !== +m[2] - 1) return { error: 'date must be YYYY-MM-DD' };
    date = String(p.date);
  }
  const byItem = new Map();
  for (const li of p.lines) {
    if (!li || typeof li !== 'object' || !li.item_id) return { error: 'every line needs an item' };
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(li.item_id))) return { error: 'unknown item' };
    const quantity = plainNumber(li.quantity);
    if (!Number.isFinite(quantity) || quantity <= 0 || quantity > 1000000) return { error: 'quantity must be above 0' };
    const hasCost = li.unit_cost !== undefined && li.unit_cost !== null && li.unit_cost !== '';
    const unitCost = hasCost ? plainNumber(li.unit_cost) : null;
    if (hasCost && (!Number.isFinite(unitCost) || unitCost < 0 || unitCost > 10000000)) return { error: 'cost must be 0 or more' };
    const key = String(li.item_id);
    if (byItem.has(key)) return { error: 'each item once per purchase' };
    byItem.set(key, { item_id: key, quantity, unit_cost: unitCost });
  }
  const lines = [...byItem.values()];
  const total = round2(lines.reduce((s, l) => s + (l.unit_cost == null ? 0 : l.quantity * l.unit_cost), 0));
  const text = (v, n) => (v == null ? null : String(v).replace(/\s+/g, ' ').trim().slice(0, n) || null);
  return {
    purchase: {
      clientId, lines, total, paidBy, date,
      supplierName: text(p.supplier_name, 120), supplierPhone: text(p.supplier_phone, 20), billNo: text(p.bill_no, 40),
    },
  };
}

/**
 * Record a checked purchase. Safe to run again with the same purchase.
 * @returns {{ ok: boolean, purchase_id: string, added: number, already: number, failed: string[], ledger?: string, error?: string }}
 */
export async function recordPurchase(db, workspaceId, userId, purchase) {
  const pid = purchaseId(workspaceId, purchase.clientId);
  // Every item must be this shop's.
  const ids = purchase.lines.map((l) => l.item_id);
  const { data: items, error: itemsErr } = await db.from('inventory_items')
    .select('id,name').eq('workspace_id', workspaceId).in('id', ids);
  if (itemsErr) return { ok: false, purchase_id: pid, error: itemsErr.message };
  const names = new Map((items || []).map((i) => [i.id, i.name]));
  const unknown = ids.filter((id) => !names.has(id));
  if (unknown.length) return { ok: false, purchase_id: pid, error: 'unknown_item', unknown };

  let added = 0, already = 0;
  const failed = [];
  for (const l of purchase.lines) {
    const { data, error } = await db.rpc('purchase_add_stock', {
      p_id: returnRecordId('purchase', pid, l.item_id),
      p_workspace_id: workspaceId,
      p_item_id: l.item_id,
      p_quantity: l.quantity,
      p_reference_id: pid,
      p_unit_cost: l.unit_cost ?? null,
    });
    if (missingFunction(error)) {
      // Nothing was written for this line; stop before the books line. If an
      // earlier line did go in (the function vanished mid-way), say "not
      // finished" rather than "nothing saved"; Save again completes it.
      return { ok: false, purchase_id: pid, added, already, failed, error: added || already ? 'purchase_not_finished' : 'purchase_not_ready' };
    }
    if (!error && data?.status === 'added') added++;
    else if (!error && data?.status === 'already') already++;
    else failed.push(l.item_id);
  }

  // The expense line in the books (only when there is an amount).
  let ledger = 'none';
  // Only once every line's stock is in: the books never show a purchase whose
  // stock was not all added. Save again adds the rest, then writes it once.
  if (purchase.total > 0 && failed.length === 0) {
    const credit = purchase.paidBy === 'credit';
    const summary = purchase.lines.map((l) => `${l.quantity}x ${names.get(l.item_id)}`).join(', ');
    const { error: ledErr } = await db.from('business_ledger').insert({
      id: purchaseLedgerId(pid),
      workspace_id: workspaceId,
      entry_type: 'debit',
      category: 'purchase',
      amount: purchase.total,
      party_name: purchase.supplierName,
      party_phone: purchase.supplierPhone,
      description: `Purchase (${summary})`.slice(0, 500),
      invoice_number: purchase.billNo ? `purchase:${purchase.billNo}` : `purchase:${pid}`,
      payment_method: purchase.paidBy,
      payment_status: credit ? 'pending' : 'paid',
      amount_pending: credit ? purchase.total : 0,
      transaction_date: purchase.date || new Date().toISOString().slice(0, 10),
      source: 'purchase',
      created_by: userId,
    });
    if (!ledErr) ledger = 'written';
    else if (ledErr.code === '23505' || /duplicate key/i.test(ledErr.message || '')) ledger = 'already';
    else ledger = 'failed';
  }

  if (failed.length) ledger = 'waiting';
  const ok = failed.length === 0 && ledger !== 'failed';
  return { ok, purchase_id: pid, added, already, failed, ledger, ...(ok ? {} : { error: 'purchase_not_finished' }) };
}

