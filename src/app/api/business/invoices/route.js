// src/app/api/business/invoices/route.js
// Bills (GST invoices) for QuietKeep Business.
//
// BUG FOUND 10 Dec 2026 (readiness item 2): the Bills screen wrote
// business_invoices straight from the phone. It skipped this route, so
//   - no bill ever lowered stock (only this route does that, and it skipped
//     drafts, which is all the screen ever made);
//   - "Mark sent", "Mark paid" and cancel were unchecked table updates that
//     said nothing when they failed;
//   - staff could not save bills at all (only the owner may write the table).
// Now every bill change comes here, is permission-checked, and:
//   - stock goes down ONCE, when a sales bill first leaves draft (sent or paid);
//   - cancelling a bill that took stock puts back exactly what it took.
//
// Permissions (src/lib/biz-roles.js): make, send or mark paid = billing.create
// (what a cashier does); edit a draft's contents = billing.edit; cancel =
// billing.delete; list = billing.view.

export const dynamic = 'force-dynamic';
import { requireBizPermission } from '@/lib/biz-rbac';
import { createWriteClient } from '@/lib/supabase-bearer';
import crypto from 'crypto';
import { MAX_NUMBER_LENGTH, cleanPrefix, financialYear, formatInvoiceNumber, cleanHsn, isValidHsn } from '@/lib/gst-invoice-number';
import { GST_STATES } from '@/lib/gst-place-of-supply';

// Fields a client may set on a bill. Anything else (workspace_id, pdf_url,
// status, sent_whatsapp, ...) is ignored here.
// The bill number is never taken from the phone: the server gives the next
// number in the shop's series (see nextNumber below).
const FIELDS = [
  'invoice_type', 'customer_name', 'customer_phone', 'customer_email',
  'customer_gstin', 'customer_address', 'line_items', 'subtotal', 'cgst', 'sgst', 'igst',
  'total_gst', 'total_amount', 'amount_paid', 'amount_due', 'payment_terms', 'due_date',
  'notes', 'invoice_date',
];
const MONEY = ['subtotal', 'cgst', 'sgst', 'igst', 'total_gst', 'total_amount', 'amount_paid', 'amount_due'];

function pick(body) {
  const out = {};
  for (const k of FIELDS) if (body[k] !== undefined) out[k] = body[k];
  return out;
}

function badMoney(row) {
  return MONEY.find(k => row[k] !== undefined && row[k] !== null
    && !(Number.isFinite(Number(row[k])) && Number(row[k]) >= 0));
}

const STATE_CODES = new Set(GST_STATES.map(([code]) => code));

// Each line's HSN/SAC code, cleaned; null if any line has a bad one.
function cleanLines(lines) {
  const out = [];
  for (const li of lines) {
    if (!li || typeof li !== 'object') return null;
    const hsn = cleanHsn(li.hsn);
    if (!isValidHsn(hsn)) return null;
    out.push(hsn ? { ...li, hsn } : (({ hsn: _h, ...rest }) => rest)(li));
  }
  return out;
}

// A column this database does not have yet (migration not applied).
const missingColumn = (error, col) => !!error && (error.code === 'PGRST204' || error.code === '42703')
  && String(error.message || '').includes(col);

// The next bill number for this shop and financial year, from the database
// counter (next_invoice_number), which hands each number out once.
// Until that migration is applied the counter does not exist. Nothing else
// can stop two bills made at the same moment from taking the same running
// number, so until then a bill gets a one-off number in the old style
// (INV-…), as bills always had; the running series starts once it is applied.
const counterMissing = (error) => !!error && (error.code === 'PGRST202' || error.code === '42883'
  || /next_invoice_number/.test(String(error.message || '')) && /not find|does not exist/i.test(String(error.message || '')));

async function nextNumber(db, wsId, prefix, fy) {
  const { data, error } = await db.rpc('next_invoice_number', { p_workspace_id: wsId, p_fy: fy });
  if (!error && Number.isInteger(data) && data > 0) return { number: formatInvoiceNumber(prefix, fy, data) };
  if (counterMissing(error)) return { number: oneOffNumber(prefix), oneOff: true };
  throw new Error('bill number not given: ' + (error?.message || 'no number'));
}

// Time plus random letters, cut to GST's 16-character limit.
function oneOffNumber(prefix) {
  const time = Date.now().toString(36).toUpperCase();
  const room = Math.max(2, MAX_NUMBER_LENGTH - prefix.length - 1 - time.length);
  const rand = Array.from(crypto.randomBytes(room), (b) => '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ'[b % 36]).join('');
  return `${prefix}-${time}${rand}`.slice(0, MAX_NUMBER_LENGTH);
}

const isSale = (inv) => String(inv?.invoice_type || 'sales').toLowerCase() === 'sales';

// Stock for one bill. Called only by the status change that moved the bill
// out of draft, and that change is conditional on the bill still being a
// draft, so two taps cannot both take stock.
async function takeStock(db, wsId, inv) {
  if (!isSale(inv)) return { updated: 0, missed: 0 };
  try {
    const { decrementStockForInvoice } = await import('@/lib/inventory-stock');
    const res = await decrementStockForInvoice(db, wsId, inv.line_items, inv.id);
    if (res.error) console.error('[INVOICES] stock only partly lowered for', inv.id, res.error);
    return res.error ? { ...res, error: 'stock_not_updated' } : res;
  } catch (e) {
    // The bill itself is saved; say so in the log and to the caller.
    console.error('[INVOICES] stock not lowered for', inv.id, e.message);
    return { error: 'stock_not_updated' };
  }
}

// Puts back exactly what this bill took; safe to repeat (see returnTakenStock).
async function returnStock(db, wsId, invId) {
  const { returnTakenStock } = await import('@/lib/inventory-stock');
  return returnTakenStock(db, wsId, invId, { takenReasons: ['invoice_sale', 'recipe_sale'], returnReason: 'invoice_cancel' });
}

export async function GET(req) {
  try {
    const ctx = await requireBizPermission(req, 'billing', 'view');
    if (ctx.error) return ctx.error;
    const db = createWriteClient();
    const { data, error } = await db
      .from('business_invoices').select('*')
      .eq('workspace_id', ctx.workspace.id)
      .order('created_at', { ascending: false }).limit(200);
    if (error) return Response.json({ error: error.message }, { status: 500 });
    return Response.json({ data: data || [] });
  } catch (e) {
    console.error('[INVOICES GET]', e.message);
    return Response.json({ error: 'Internal error' }, { status: 500 });
  }
}

// Create a bill, or change a draft bill's contents (body.id).
export async function POST(req) {
  try {
    let body;
    try { body = await req.json(); } catch { return Response.json({ error: 'Invalid JSON' }, { status: 400 }); }
    if (!body || typeof body !== 'object') return Response.json({ error: 'Invalid JSON' }, { status: 400 });
    const editing = !!body.id;
    const ctx = await requireBizPermission(req, 'billing', editing ? 'edit' : 'create');
    if (ctx.error) return ctx.error;
    const wsId = ctx.workspace.id;
    const db = createWriteClient();

    const row = pick(body);
    const bad = badMoney(row);
    if (bad) return Response.json({ error: `${bad} must be a number of 0 or more` }, { status: 400 });
    if (row.line_items !== undefined) {
      if (!Array.isArray(row.line_items)) return Response.json({ error: 'line_items must be a list' }, { status: 400 });
      const lines = cleanLines(row.line_items);
      if (!lines) return Response.json({ error: 'HSN/SAC code must be 4, 6 or 8 digits' }, { status: 400 });
      row.line_items = lines;
    }
    if (body.place_of_supply !== undefined && body.place_of_supply !== null && body.place_of_supply !== '') {
      const pos = String(body.place_of_supply).padStart(2, '0');
      if (!STATE_CODES.has(pos)) return Response.json({ error: 'place_of_supply must be a GST state code' }, { status: 400 });
      row.place_of_supply = pos;
    }

    if (editing) {
      const { data: existing } = await db.from('business_invoices')
        .select('id,workspace_id,status,invoice_number').eq('id', body.id).maybeSingle();
      if (!existing || existing.workspace_id !== wsId) return Response.json({ error: 'Not found' }, { status: 404 });
      // Once a bill has gone out its contents are fixed; cancel it instead.
      if (String(existing.status || 'draft').toLowerCase() !== 'draft') {
        return Response.json({ error: 'Only a draft bill can be changed' }, { status: 409 });
      }
      // The number carries the financial year, so the date cannot move into another year.
      const numFy = (String(existing.invoice_number || '').match(/\/(\d{2}-\d{2})\//) || [])[1];
      if (row.invoice_date && numFy && financialYear(row.invoice_date) !== numFy) {
        return Response.json({ error: 'This date is in another financial year; make a new bill instead' }, { status: 400 });
      }
      const save = (fields) => db.from('business_invoices')
        .update(fields).eq('id', body.id).eq('workspace_id', wsId)
        [existing.status == null ? 'is' : 'eq']('status', existing.status ?? null)
        .select().maybeSingle();
      let { data, error } = await save(row);
      if (missingColumn(error, 'place_of_supply')) {
        const { place_of_supply: _p, ...rest } = row;
        ({ data, error } = await save(rest));
      }
      if (error) return Response.json({ error: error.message }, { status: 500 });
      if (!data) return Response.json({ error: 'The bill was changed by someone else; reload it' }, { status: 409 });
      return Response.json({ data });
    }

    if (!String(row.customer_name || '').trim()) {
      return Response.json({ error: 'customer_name required' }, { status: 400 });
    }
    if (!Array.isArray(row.line_items) || row.line_items.length === 0) {
      return Response.json({ error: 'at least one line item required' }, { status: 400 });
    }
    // The shop's prefix ('*' so a database without the column still answers).
    const { data: ws } = await db.from('business_workspaces').select('*').eq('id', wsId).maybeSingle();
    const prefix = cleanPrefix(ws?.invoice_prefix);
    const fy = financialYear(row.invoice_date);

    // A new bill is always a draft; sending or marking it paid is a separate
    // step (PATCH), which is where stock is taken.
    let num;
    try { num = await nextNumber(db, wsId, prefix, fy); }
    catch (e) { console.error('[INVOICES] ', e.message); return Response.json({ error: 'Could not give this bill a number; try again' }, { status: 503 }); }
    let insert = { ...row, status: 'draft', workspace_id: wsId };
    for (let attempt = 0; attempt < 5; attempt++) {
      insert.invoice_number = num.number;
      const { data, error } = await db.from('business_invoices').insert(insert).select().single();
      if (!error) return Response.json({ data });
      if (missingColumn(error, 'place_of_supply')) {
        // Database step not applied yet: save the bill without it.
        const { place_of_supply: _p, ...rest } = insert;
        insert = rest;
        continue;
      }
      if (error.code === '23505') {
        // This number is already used (e.g. typed in by hand earlier): take the next one.
        try { num = await nextNumber(db, wsId, prefix, fy); }
        catch (e) { break; }
        continue;
      }
      return Response.json({ error: error.message }, { status: 500 });
    }
    return Response.json({ error: 'Could not give this bill a number; try again' }, { status: 503 });
  } catch (e) {
    console.error('[INVOICES POST]', e.message);
    return Response.json({ error: 'Internal error' }, { status: 500 });
  }
}

// Change a bill's status: { id, status: 'sent' | 'paid' | 'cancelled' }.
export async function PATCH(req) {
  try {
    let body;
    try { body = await req.json(); } catch { return Response.json({ error: 'Invalid JSON' }, { status: 400 }); }
    const to = body?.status;
    if (!body?.id || !['sent', 'paid', 'cancelled'].includes(to)) {
      return Response.json({ error: 'id and status (sent, paid or cancelled) required' }, { status: 400 });
    }
    const ctx = await requireBizPermission(req, 'billing', to === 'cancelled' ? 'delete' : 'create');
    if (ctx.error) return ctx.error;
    const wsId = ctx.workspace.id;
    const db = createWriteClient();

    const { data: inv } = await db.from('business_invoices')
      .select('*').eq('id', body.id).maybeSingle();
    if (!inv || inv.workspace_id !== wsId) return Response.json({ error: 'Not found' }, { status: 404 });

    const from = String(inv.status || 'draft').toLowerCase();
    if (from === to) {
      // A cancel that could not put all stock back can be tapped again to finish.
      if (to === 'cancelled') {
        const stock = await returnStock(db, wsId, inv.id);
        return Response.json({ data: inv, unchanged: true, stock });
      }
      return Response.json({ data: inv, unchanged: true });
    }
    if (from === 'cancelled') return Response.json({ error: 'This bill is cancelled' }, { status: 409 });
    if (to === 'sent' && from !== 'draft') return Response.json({ error: 'Only a draft can be marked sent' }, { status: 409 });

    const patch = { status: to };
    if (to === 'paid') { patch.amount_paid = inv.total_amount ?? 0; patch.amount_due = 0; }

    // Only one change wins: the update requires the status we just read.
    // (Older bills may say 'Draft' or have no status: match what is stored.)
    let q = db.from('business_invoices').update(patch).eq('id', inv.id).eq('workspace_id', wsId);
    q = inv.status === null || inv.status === undefined ? q.is('status', null) : q.eq('status', inv.status);
    const { data: updated, error } = await q.select().maybeSingle();
    if (error) return Response.json({ error: error.message }, { status: 500 });
    if (!updated) return Response.json({ error: 'The bill was changed by someone else; reload it' }, { status: 409 });

    let stock = null;
    if (from === 'draft' && (to === 'sent' || to === 'paid')) stock = await takeStock(db, wsId, updated);
    if (to === 'cancelled' && from !== 'draft') stock = await returnStock(db, wsId, inv.id);
    return Response.json({ data: updated, stock });
  } catch (e) {
    console.error('[INVOICES PATCH]', e.message);
    return Response.json({ error: 'Internal error' }, { status: 500 });
  }
}
