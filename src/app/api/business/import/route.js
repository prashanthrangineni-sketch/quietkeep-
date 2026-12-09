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

const str = (v, n) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
const num = (v) => {
  const n = Number(v);
  return Number.isFinite(n) && Math.abs(n) < 1e9 ? Math.round(n * 100) / 100 : null;
};

export async function POST(req) {
  try {
    const body = await req.json().catch(() => ({}));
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
      const { data: have } = await db
        .from('business_customers').select('name, phone').eq('workspace_id', ws);
      const phones = new Set();
      const names = new Set();
      for (const c of have || []) {
        const p = mobile(c.phone);
        if (p) phones.add(p);
        if (c.name) names.add(String(c.name).trim().toLowerCase());
      }
      let already = 0;
      for (const r of rows) {
        const name = str(r?.name, 120);
        if (!name) { skipped++; continue; }
        const phone = mobile(r?.phone);
        const seen = phone ? phones.has(phone) : names.has(name.toLowerCase());
        if (seen) { already++; continue; }
        if (phone) phones.add(phone);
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
        const { error } = await db.from('business_customers').insert(fresh);
        if (error) {
          console.error('[IMPORT customers]', error.message);
          return Response.json({ error: 'save_failed' }, { status: 500 });
        }
      }
      return Response.json({ added: fresh.length, already, skipped });
    }

    // Items
    const { data: have } = await db
      .from('inventory_items').select('name').eq('workspace_id', ws);
    const names = new Set((have || []).map((i) => String(i.name || '').trim().toLowerCase()));
    let already = 0;
    const now = new Date().toISOString();
    for (const r of rows) {
      const name = str(r?.name, 120);
      if (!name) { skipped++; continue; }
      if (names.has(name.toLowerCase())) { already++; continue; }
      names.add(name.toLowerCase());
      const sale = num(r?.sale);
      const buy = num(r?.buy);
      const stock = num(r?.stock);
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
      const { error } = await db.from('inventory_items').insert(fresh);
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
