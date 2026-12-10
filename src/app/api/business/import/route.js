// src/app/api/business/import/route.js
// ─────────────────────────────────────────────────────────────────────────────
// Save customers or items read from a Khatabook / Vyapar export (RV-QK-3).
// The file is read on the phone (src/lib/khata-import.js); this route gets the
// checked rows only.
//
// Safe by design:
//  - Only adds. A customer already in QuietKeep (same mobile, or same name when
//    there is no mobile) or an item with the same name is left as it is, so a
//    second import never changes a balance the shop already keeps here.
//  - workspace_id always comes from the signed-in owner's shop.
//  - RBAC: customers need ledger/edit, items need inventory/edit.
//  - Imported items are not shown in the public shop until the owner says so.
// ─────────────────────────────────────────────────────────────────────────────
export const dynamic = 'force-dynamic';
import { requireBizPermission } from '@/lib/biz-rbac';
import { createWriteClient } from '@/lib/supabase-bearer';
import { IMPORT_MAX_ROWS, mobile } from '@/lib/khata-import';

// Only plain text and plain numbers are taken (the page always sends those).
const str = (v, n) => (typeof v === 'string' || typeof v === 'number' ? String(v) : '').replace(/\s+/g, ' ').trim().slice(0, n);
const num = (v, places = 2) => {
  if (typeof v !== 'number' || !Number.isFinite(v)) return null;
  // numeric(12,3) / (12,2) columns hold under a billion.
  const f = 10 ** places;
  return Math.abs(v) < 999999999 ? Math.round(v * f) / f : null;
};

// Every row of this shop, a page at a time (a single read stops at 1,000).
async function allRows(db, table, cols, ws) {
  const out = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await db.from(table).select(cols).eq('workspace_id', ws).order('id').range(from, from + 999);
    if (error) throw new Error(error.message);
    out.push(...(data || []));
    if (!data || data.length < 1000) return out;
  }
}

// Inserts in batches so one request never carries thousands of rows.
async function insertAll(db, table, rows) {
  for (let i = 0; i < rows.length; i += 500) {
    const { error } = await db.from(table).insert(rows.slice(i, i + 500));
    if (error) return error;
  }
  return null;
}

export async function POST(req) {
  try {
    const body = (await req.json().catch(() => null)) || {};
    const kind = body.kind === 'items' ? 'items' : body.kind === 'customers' ? 'customers' : null;
    if (!kind) return Response.json({ error: 'kind' }, { status: 400 });
    const rows = Array.isArray(body.rows) ? body.rows.slice(0, IMPORT_MAX_ROWS) : [];
    if (!rows.length) return Response.json({ added: 0, already: 0, skipped: 0 });

    const ctx = await requireBizPermission(req, kind === 'items' ? 'inventory' : 'ledger', 'edit');
    if (ctx.error) return ctx.error;
    const ws = ctx.workspace.id;
    const db = createWriteClient();

    let skipped = 0;
    const fresh = [];

    if (kind === 'customers') {
      const have = await allRows(db, 'business_customers', 'id, name, phone', ws);
      const phoneNames = new Map();   // mobile -> names already on it
      const names = new Set();          // every existing name
      const namesNoPhone = new Set();   // existing customers kept without a mobile
      for (const c of have) {
        const p = mobile(c.phone);
        const n = String(c.name || '').trim().toLowerCase();
        if (p) { if (!phoneNames.has(p)) phoneNames.set(p, new Set()); phoneNames.get(p).add(n); }
        if (n) { names.add(n); if (!p) namesNoPhone.add(n); }
      }
      let already = 0;
      const phoneTaken = [];            // a new name on a mobile already in the shop
      const fromFile = new Set();       // mobiles first added by this import
      for (const r of rows) {
        const name = str(r?.name, 120);
        if (!name) { skipped++; continue; }
        const phone = mobile(r?.phone);
        // Same mobile and same name (a family often shares one mobile, so
        // Mom and Dad on one number are two customers); or, without a mobile,
        // the same name; or the same name as a customer here with no mobile.
        const n = name.toLowerCase();
        const seen = phone ? (phoneNames.get(phone)?.has(n) || namesNoPhone.has(n)) : names.has(n);
        if (seen) { already++; continue; }
        // A different name on a mobile the shop already has: maybe the same
        // person spelt another way, maybe family. Not added (it could double a
        // balance); listed for the owner to add by hand. Two names on one new
        // mobile in the same file (Mom and Dad) are both added.
        if (phone && phoneNames.has(phone) && !fromFile.has(phone)) { phoneTaken.push(name); continue; }
        if (phone && !phoneNames.has(phone)) fromFile.add(phone);
        if (phone) { if (!phoneNames.has(phone)) phoneNames.set(phone, new Set()); phoneNames.get(phone).add(n); }
        names.add(name.toLowerCase());
        const owes = num(r?.owes) ?? 0;
        const gstin = str(r?.gstin, 15).toUpperCase();
        fresh.push({
          workspace_id: ws,
          name,
          phone: phone || null,
          email: str(r?.email, 120) || null,
          gstin: /^[0-9A-Z]{15}$/.test(gstin) ? gstin : null,
          address: str(r?.address, 300) || null,
          // The Customers screen adds balances up as money still to come, so
          // an advance (the shop owes the customer) is kept as a note instead.
          outstanding_balance: owes > 0 ? owes : 0,
          notes: owes < 0 ? `Imported. Advance with shop: Rs ${-owes}` : 'Imported',
        });
      }
      if (fresh.length) {
        const error = await insertAll(db, 'business_customers', fresh);
        if (error) {
          console.error('[IMPORT customers]', error.message);
          return Response.json({ error: 'save_failed' }, { status: 500 });
        }
      }
      return Response.json({ added: fresh.length, already, skipped, phoneTaken: phoneTaken.slice(0, 50), phoneTakenCount: phoneTaken.length });
    }

    // Items
    const have = await allRows(db, 'inventory_items', 'id, name', ws);
    const names = new Set(have.map((i) => String(i.name || '').trim().toLowerCase()));
    let already = 0;
    const now = new Date().toISOString();
    for (const r of rows) {
      const name = str(r?.name, 120);
      if (!name) { skipped++; continue; }
      if (names.has(name.toLowerCase())) { already++; continue; }
      names.add(name.toLowerCase());
      const sale = num(r?.sale);
      const buy = num(r?.buy);
      const stock = num(r?.stock, 3);
      fresh.push({
        workspace_id: ws,
        name,
        selling_price: sale != null && sale >= 0 ? sale : 0,
        purchase_price: buy != null && buy >= 0 ? buy : null,
        current_stock: stock != null ? stock : 0,
        unit: str(r?.unit, 20) || 'pcs',
        sku: str(r?.code, 60) || null,
        barcode: str(r?.barcode, 60) || null,
        hsn_code: str(r?.hsn, 12).replace(/\s/g, '') || null,
        is_public: false,
        updated_at: now,
      });
    }
    if (fresh.length) {
      const error = await insertAll(db, 'inventory_items', fresh);
      if (error) {
        console.error('[IMPORT items]', error.message);
        return Response.json({ error: 'save_failed' }, { status: 500 });
      }
    }
    return Response.json({ added: fresh.length, already, skipped });
  } catch (e) {
    console.error('[IMPORT POST]', e.message);
    return Response.json({ error: 'Internal error' }, { status: 500 });
  }
}
