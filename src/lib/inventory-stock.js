// src/lib/inventory-stock.js
// ─────────────────────────────────────────────────────────────────────────────
// Close the inventory↔sales loop: when a sale is recorded (invoices, counter
// sales/taps, text commands, or confirmed UPI shop orders), decrement matching
// inventory items or recipe ingredients and log stock movements.
//
// Extended for TASK B2 (AG-2) & TASK B3 (Shop UPI / PR #270):
// 1. Recipe items: Made-on-the-spot items (is_made_on_spot = true) with a
//    recipe decrement their raw ingredients (e.g. 0.1 L milk, 5 g tea powder).
// 2. Quick counter sales with idempotency (client_sale_id) for offline sync.
// 3. 10-second undo for counter sales to revert stock.
// 4. Closing check stock adjustments with reason='adjustment' and 0-100 accuracy score.
// 5. Shop confirmation order stock decrement (single shared stock-movement path).
// 6. Best-effort audit log into stock_movements.
//
// Matching is by itemId → SKU → barcode → name (case-insensitive), scoped to workspace.
// Best-effort by design: a match miss or movement-log failure never throws into
// the sale path. Caller wraps this in try/catch and never blocks the sale on it.
// ─────────────────────────────────────────────────────────────────────────────

import crypto from 'crypto';

export function num(v) {
  const n = Number(v);
  return Number.isFinite(n) ? Math.round((n + Number.EPSILON) * 10000) / 10000 : 0;
}

export function lc(v) {
  return (v == null ? '' : String(v)).trim().toLowerCase();
}

// Pull a quantity out of a line item regardless of the field name the UI used.
export function lineQty(li) {
  return num(li.quantity ?? li.qty ?? li.units ?? li.count ?? li.nos ?? 0);
}

// Pull the best identifier from a line item.
export function lineKeys(li) {
  return {
    sku: lc(li.sku ?? li.SKU ?? li.item_code),
    barcode: lc(li.barcode ?? li.ean),
    name: lc(li.name ?? li.item ?? li.description ?? li.product),
    itemId: li.item_id ?? li.inventory_id ?? li.id ?? null,
  };
}

/**
 * Calculates shop accuracy score (0-100) from physical counts vs system stock.
 *
 * @param {Array<{ system_stock: number, physical_count: number }>} itemCounts
 * @returns {number} Score between 0 and 100
 */
export function calculateAccuracyScore(itemCounts) {
  if (!Array.isArray(itemCounts) || itemCounts.length === 0) return 100;

  let exactMatches = 0;
  let totalExpected = 0;
  let totalDiscrepancy = 0;

  for (const item of itemCounts) {
    const expected = Math.max(0, num(item.system_stock));
    const physical = Math.max(0, num(item.physical_count));
    const diff = Math.abs(physical - expected);

    if (diff === 0) exactMatches++;
    totalExpected += expected;
    totalDiscrepancy += diff;
  }

  const itemMatchRatio = exactMatches / itemCounts.length;
  const quantityRatio = totalExpected > 0
    ? Math.max(0, 1 - (totalDiscrepancy / totalExpected))
    : (totalDiscrepancy === 0 ? 1 : 0);

  // 50% exact item match rate + 50% overall quantity adherence
  const rawScore = (0.5 * itemMatchRatio + 0.5 * quantityRatio) * 100;
  return Math.max(0, Math.min(100, Math.round(rawScore)));
}

/**
 * Core inventory decrement logic for sales (invoices, counter taps, text commands).
 * Resolves recipe ingredients for made-on-the-spot items.
 *
 * @param db          service-role Supabase client (writes)
 * @param workspaceId workspace uuid
 * @param lineItems   array of items sold
 * @param options     { referenceId, reason, paymentMode }
 * @returns { updated, missed, movements }
 */

/**
 * Add `delta` to one item's stock without losing a change made at the same
 * moment by someone else.
 *
 * BUG FOUND 10 Dec 2026: stock was read, then written back as an absolute
 * number. Two sales of the same item at the same moment (two bills, two
 * counter taps) each wrote "50 - their own qty", so one sale vanished from
 * stock (50 - 3 - 2 ended at 48, not 45). Now the write only lands if the
 * stock is still what was read; otherwise it reads again and retries.
 *
 * @returns {{ ok: boolean, balance?: number, error?: string }}
 */
export async function changeStock(db, workspaceId, itemId, delta, extra = {}, { noNegative = false } = {}) {
  for (let attempt = 0; attempt < 6; attempt++) {
    const { data: row, error: readErr } = await db.from('inventory_items')
      .select('id,current_stock').eq('id', itemId).eq('workspace_id', workspaceId).maybeSingle();
    if (readErr) return { ok: false, error: readErr.message };
    if (!row) return { ok: false, error: 'item not found' };
    const before = row.current_stock;
    const balance = num(num(before) + num(delta));
    // Checked against the stock as it is now, on every retry.
    if (noNegative && num(delta) < 0 && balance < 0) return { ok: false, error: 'below_zero', stock: num(before) };
    let q = db.from('inventory_items')
      .update({ ...extra, current_stock: balance, updated_at: new Date().toISOString() })
      .eq('id', itemId).eq('workspace_id', workspaceId);
    q = before === null || before === undefined ? q.is('current_stock', null) : q.eq('current_stock', before);
    const { data: done, error } = await q.select('id').maybeSingle();
    if (error) return { ok: false, error: error.message };
    if (done) return { ok: true, balance };
    // Someone else changed this item's stock in between: read again.
  }
  return { ok: false, error: 'stock kept changing; not updated' };
}

/**
 * Change one item's stock AND record why, so the record always matches the
 * stock. The record is written first; if the stock change then fails the
 * record is removed again. (Recording after the change could leave stock
 * changed with no record, which a later cancel could never put back.)
 *
 * Pass `id` to make the record unique: a second attempt with the same id is
 * refused by the database (duplicate key), so the change happens only once.
 *
 * @returns {{ ok: boolean, balance?: number, mvt?: object, duplicate?: boolean, error?: string }}
 */
export async function moveStock(db, workspaceId, itemId, delta, { reason, referenceId = null, id, extra, noNegative = false } = {}) {
  const mvt = {
    id: id || crypto.randomUUID(),
    workspace_id: workspaceId, item_id: itemId, change: num(delta), balance_after: null,
    reason, reference_id: referenceId, created_at: new Date().toISOString(),
  };
  const { data: rec, error: recErr } = await db.from('stock_movements').insert(mvt).select('id').single();
  if (recErr || !rec) {
    const duplicate = recErr && (recErr.code === '23505' || /duplicate key/i.test(recErr.message || ''));
    return { ok: false, duplicate: !!duplicate, error: recErr ? recErr.message : 'not recorded' };
  }
  const res = await changeStock(db, workspaceId, itemId, delta, extra, { noNegative });
  if (!res.ok) {
    await db.from('stock_movements').delete().eq('id', rec.id);
    return { ok: false, error: res.error, ...(res.stock !== undefined ? { stock: res.stock } : {}) };
  }
  await db.from('stock_movements').update({ balance_after: res.balance }).eq('id', rec.id);
  return { ok: true, balance: res.balance, mvt: { ...mvt, id: rec.id, balance_after: res.balance } };
}

/** A fixed record id for "give back item X taken by Y", so it can only happen once. */
export function returnRecordId(kind, refId, itemId) {
  const h = crypto.createHash('sha1').update(`${kind}:${refId}:${itemId}`).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-${(8 | (parseInt(h[16], 16) & 3)).toString(16)}${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

/**
 * Put back exactly what a bill or sale took, from its own stock records.
 * Already-returned amounts are subtracted, and each item's return has a fixed
 * record id, so running this twice (or twice at once) returns stock once.
 * If an item cannot be returned its record is removed, so running it again
 * finishes the rest.
 *
 * @returns {{ returned: number, error?: string }}
 */
export async function returnTakenStock(db, workspaceId, refId, { takenReasons, returnReason }) {
  const { data: moves, error } = await db.from('stock_movements')
    .select('id,item_id,change,reason')
    .eq('workspace_id', workspaceId).eq('reference_id', refId);
  if (error) return { returned: 0, error: 'stock_not_returned' };
  const owed = new Map();
  for (const m of moves || []) {
    if (takenReasons.includes(m.reason)) owed.set(m.item_id, (owed.get(m.item_id) || 0) - Number(m.change));
  }
  for (const m of moves || []) {
    if (m.reason === returnReason && owed.has(m.item_id)) owed.set(m.item_id, owed.get(m.item_id) - Number(m.change));
  }
  let returned = 0, failed = 0;
  for (const [itemId, back] of owed) {
    if (!(back > 0)) continue;
    const res = await moveStock(db, workspaceId, itemId, num(back), {
      reason: returnReason, referenceId: refId, id: returnRecordId(returnReason, refId, itemId),
    });
    if (res.ok) returned++;
    else if (!res.duplicate) failed++; // duplicate = already returned
  }
  return failed ? { returned, error: 'stock_not_returned' } : { returned };
}

export async function decrementStockForSale(db, workspaceId, lineItems, options = {}) {
  if (!Array.isArray(lineItems) || lineItems.length === 0) {
    return { updated: 0, missed: 0, movements: [] };
  }

  const { referenceId = null, reason = 'sale', paymentMode = 'cash', onceKey = null } = options;
  // onceKey(line) → a fixed text per line: each stock record then gets a fixed
  // id, so running this again (to finish a half-done sale) changes stock once.
  const fixedId = (li, why, itemId) => (onceKey ? returnRecordId(why, `${referenceId}:${onceKey(li)}`, itemId) : undefined);
  const done = (res) => res.ok || (onceKey && res.duplicate);

  // Fetch all inventory items for this workspace. A failed read is an
  // error, not "nothing in stock" (it used to report a quiet miss).
  const { data: items, error: itemsErr } = await db
    .from('inventory_items')
    .select('id,name,sku,barcode,current_stock,is_made_on_spot,recipe')
    .eq('workspace_id', workspaceId);
  if (itemsErr) {
    return { updated: 0, missed: 0, movements: [], errors: lineItems.length, error: itemsErr.message };
  }

  if (!items || items.length === 0) {
    return { updated: 0, missed: lineItems.length, movements: [] };
  }

  const byId = new Map(), bySku = new Map(), byBarcode = new Map(), byName = new Map();
  for (const it of items) {
    byId.set(it.id, it);
    if (it.sku) bySku.set(lc(it.sku), it);
    if (it.barcode) byBarcode.set(lc(it.barcode), it);
    if (it.name) byName.set(lc(it.name), it);
  }

  let updated = 0, missed = 0, errors = 0;
  const movements = [];
  const nowIso = new Date().toISOString();

  for (const li of lineItems) {
    const qty = lineQty(li);
    if (qty <= 0) continue;

    const k = lineKeys(li);
    const match =
      (k.itemId && byId.get(k.itemId)) ||
      (k.sku && bySku.get(k.sku)) ||
      (k.barcode && byBarcode.get(k.barcode)) ||
      (k.name && byName.get(k.name));

    if (!match) {
      missed++;
      continue;
    }

    // Always update last_sale_at on the sold item
    try {
      await db.from('inventory_items')
        .update({ last_sale_at: nowIso, updated_at: nowIso })
        .eq('id', match.id);
    } catch (_) {}

    // Recipe Handling: Is this item made on the spot with a recipe?
    const hasRecipe = match.recipe && (
      Array.isArray(match.recipe)
        ? match.recipe.length > 0
        : (typeof match.recipe === 'object' && Array.isArray(match.recipe.ingredients) && match.recipe.ingredients.length > 0)
    );

    if (hasRecipe) {
      const rawRecipe = Array.isArray(match.recipe) ? match.recipe : match.recipe.ingredients;
      let recipeUpdated = 0;

      for (const ingredient of rawRecipe) {
        const ingredientQtyPerUnit = num(ingredient.quantity ?? ingredient.qty ?? 0);
        if (ingredientQtyPerUnit <= 0) continue;

        const totalIngredientQty = num(qty * ingredientQtyPerUnit);
        const ingId = ingredient.ingredient_id ?? ingredient.item_id ?? ingredient.id;
        const ingName = lc(ingredient.name ?? ingredient.item);

        const ingMatch = (ingId && byId.get(ingId)) || (ingName && byName.get(ingName));
        if (!ingMatch) continue;

        const res = await moveStock(db, workspaceId, ingMatch.id, -totalIngredientQty,
          { reason: 'recipe_sale', referenceId, id: fixedId(li, 'recipe_sale', `${ingMatch.id}:${rawRecipe.indexOf(ingredient)}`) });
        if (!done(res)) { errors++; console.error('[stock] not changed:', res.error); continue; }
        if (res.mvt) movements.push(res.mvt);
        recipeUpdated++;
      }

      if (recipeUpdated > 0) {
        updated++;
      } else {
        missed++;
      }
    } else {
      // Standard packaged item (no recipe): decrement its own stock directly
      const res = await moveStock(db, workspaceId, match.id, -qty,
        { reason: reason || 'sale', referenceId, extra: { last_sale_at: nowIso }, id: fixedId(li, reason || 'sale', match.id) });
      if (!done(res)) { errors++; console.error('[stock] not changed:', res.error); continue; }
      if (res.mvt) movements.push(res.mvt);
      updated++;
    }
  }

  return errors
    ? { updated, missed, movements, errors, error: 'some stock changes failed' }
    : { updated, missed, movements };
}

/**
 * Backward compatibility for existing invoices route.
 */
export async function decrementStockForInvoice(db, workspaceId, lineItems, invoiceId) {
  const res = await decrementStockForSale(db, workspaceId, lineItems, {
    referenceId: invoiceId,
    reason: 'invoice_sale',
  });
  return res.error
    ? { updated: res.updated, missed: res.missed, errors: res.errors, error: res.error }
    : { updated: res.updated, missed: res.missed };
}

/**
 * Record a quick counter sale (or text command sale) with idempotency protection.
 * Prevents double-counting during offline-to-online sync.
 *
 * @param db          service-role Supabase client
 * @param workspaceId uuid
 * @param params      { clientSaleId, items, paymentMode, totalAmount, source, createdBy, metadata }
 */
/** The ledger reference that ties a counter sale's income line to the sale. */
export function counterLedgerRef(saleId) { return `counter:${saleId}`; }

export async function recordCounterSale(db, workspaceId, params = {}) {
  const {
    clientSaleId = null,
    items = [],
    paymentMode = 'cash',
    totalAmount = 0,
    source = 'counter',
    createdBy = null,
    metadata = {},
  } = params;

  // 1. Idempotency Check for offline sync
  if (clientSaleId) {
    const { data: existing } = await db
      .from('business_sales')
      .select('*')
      .eq('workspace_id', workspaceId)
      .eq('client_sale_id', clientSaleId)
      .maybeSingle();

    if (existing) {
      return {
        ok: true,
        already_processed: true,
        sale: existing,
        stock: { updated: 0, missed: 0, movements: [] },
      };
    }
  }

  // 2. Insert into business_sales
  const salePayload = {
    workspace_id: workspaceId,
    client_sale_id: clientSaleId,
    items,
    total_amount: num(totalAmount),
    payment_mode: paymentMode.toLowerCase() === 'upi' ? 'upi' : 'cash',
    status: 'completed',
    source,
    created_by: createdBy,
    metadata,
    created_at: new Date().toISOString(),
  };

  let saleRow = null;
  const { data: insertedSale, error: saleErr } = await db
    .from('business_sales')
    .insert(salePayload)
    .select()
    .single();

  if (saleErr) {
    // If unique constraint violated on concurrent insert, treat as already processed
    if (saleErr.code === '23505' && clientSaleId) {
      const { data: existing } = await db
        .from('business_sales')
        .select('*')
        .eq('workspace_id', workspaceId)
        .eq('client_sale_id', clientSaleId)
        .maybeSingle();
      return {
        ok: true,
        already_processed: true,
        sale: existing,
        stock: { updated: 0, missed: 0, movements: [] },
      };
    }
    // If table doesn't exist yet, proceed with synthetic sale ID for stock decrement
    saleRow = { id: clientSaleId || 'temp_sale_' + Date.now(), ...salePayload };
  } else {
    saleRow = insertedSale;
  }

  // 3. Decrement stock through shared stock-movement path
  const reason = source === 'text_command' ? 'text_command_sale' : 'counter_sale';
  const stockResult = await decrementStockForSale(db, workspaceId, items, {
    referenceId: saleRow.id,
    reason,
    paymentMode,
  });

  // 4. Optionally record ledger entry
  try {
    if (num(totalAmount) > 0) {
      await db.from('business_ledger').insert({
        workspace_id: workspaceId,
        entry_type: 'credit',
        category: 'sales',
        amount: num(totalAmount),
        party_name: paymentMode.toUpperCase() + ' Counter Sale',
        description: `Counter sale (${items.map(i => `${i.quantity || 1}x ${i.name}`).join(', ')})`,
        payment_method: paymentMode,
        payment_status: 'paid',
        amount_pending: 0,
        transaction_date: new Date().toISOString().split('T')[0],
        source: 'counter',
        created_by: createdBy,
        // Links the income line to its sale so an undo can take it back out.
        invoice_number: counterLedgerRef(saleRow.id),
      });
    }
  } catch (_) {}

  return {
    ok: true,
    already_processed: false,
    sale: saleRow,
    stock: stockResult,
  };
}

/**
 * 10-second Undo for counter sales.
 * Reverts inventory decrements and marks sale cancelled.
 *
 * @param db          service-role Supabase client
 * @param workspaceId uuid
 * @param saleId      uuid of sale to undo
 */
export async function undoCounterSale(db, workspaceId, saleId) {
  if (!saleId) return { ok: false, error: 'saleId required' };

  const { data: sale, error: saleErr } = await db
    .from('business_sales')
    .select('*')
    .eq('id', saleId)
    .eq('workspace_id', workspaceId)
    .maybeSingle();

  if (saleErr) return { ok: false, error: saleErr.message };
  if (!sale) return { ok: false, error: 'Sale not found' };

  let already = sale.status === 'cancelled';
  if (!already) {
    // Mark cancelled only if still in the state just read, so a sale is
    // cancelled once even if undo is tapped twice at the same moment.
    let undoQ = db.from('business_sales')
      .update({ status: 'cancelled', cancelled_at: new Date().toISOString() })
      .eq('id', saleId).eq('workspace_id', workspaceId);
    undoQ = sale.status == null ? undoQ.is('status', null) : undoQ.eq('status', sale.status);
    const { data: won, error: undoErr } = await undoQ.select('id').maybeSingle();
    if (undoErr) return { ok: false, error: undoErr.message };
    if (!won) already = true;
  }

  // Put back what this sale took. Safe to run again: a cancelled sale whose
  // stock did not all come back is finished by tapping undo again.
  const back = await returnTakenStock(db, workspaceId, saleId, {
    takenReasons: ['counter_sale', 'text_command_sale', 'sale', 'recipe_sale'],
    returnReason: 'counter_undo',
  });
  if (back.error) return { ok: false, error: back.error, cancelled: true };

  // Take the sale's income line out of the books. Safe to run again.
  const { error: ledErr } = await db.from('business_ledger').delete()
    .eq('workspace_id', workspaceId).eq('source', 'counter')
    .eq('invoice_number', counterLedgerRef(saleId));
  if (ledErr) return { ok: false, error: 'ledger_not_reversed', ledger: ledErr.message, cancelled: true };
  return already
    ? { ok: true, already_cancelled: true, returned: back.returned }
    : { ok: true, undone: true, returned: back.returned };
}

/**
 * Closing check: corrects stock with 'adjustment' movements,
 * calculates accuracy score (0-100), and updates the workspace.
 *
 * @param db          service-role Supabase client
 * @param workspaceId uuid
 * @param params      { cashInDrawer, itemCounts, notes, checkedBy }
 */
export async function adjustStockForClosing(db, workspaceId, params = {}) {
  const {
    cashInDrawer = 0,
    expectedCash = 0,
    itemCounts = [],
    notes = '',
    checkedBy = null,
  } = params;

  const nowIso = new Date().toISOString();
  const closingDate = nowIso.split('T')[0];
  const cashGap = num(cashInDrawer) - num(expectedCash);

  // 1. Calculate Accuracy Score (0-100)
  const accuracyScore = calculateAccuracyScore(itemCounts);

  // 2. Adjust Stock for Top Packaged Items
  const adjustments = [];
  for (const item of itemCounts) {
    const itemId = item.item_id ?? item.id;
    if (!itemId) continue;

    const physicalCount = num(item.physical_count);
    const systemStock = num(item.system_stock);
    const gap = physicalCount - systemStock;

    // Update item stock in inventory
    await db.from('inventory_items')
      .update({ current_stock: physicalCount, updated_at: nowIso })
      .eq('id', itemId);

    // If gap exists, record 'adjustment' movement
    if (gap !== 0) {
      const mvt = {
        workspace_id: workspaceId,
        item_id: itemId,
        change: gap, // + or -
        balance_after: physicalCount,
        reason: 'adjustment',
        reference_id: null,
        created_at: nowIso,
      };

      try {
        await db.from('stock_movements').insert(mvt);
      } catch (_) {}
      adjustments.push(mvt);
    }
  }

  // 3. Update business_workspaces accuracy_score and closing fields
  await db.from('business_workspaces')
    .update({
      accuracy_score: accuracyScore,
      last_closing_at: nowIso,
      closing_cash_in_drawer: num(cashInDrawer),
      updated_at: nowIso,
    })
    .eq('id', workspaceId);

  // 4. Record audit log in business_closing_checks
  let closingCheckId = null;
  try {
    const { data: closingRecord } = await db
      .from('business_closing_checks')
      .insert({
        workspace_id: workspaceId,
        closing_date: closingDate,
        cash_in_drawer: num(cashInDrawer),
        expected_cash: num(expectedCash),
        cash_gap: cashGap,
        item_counts: itemCounts,
        accuracy_score: accuracyScore,
        notes,
        checked_by: checkedBy,
        created_at: nowIso,
      })
      .select()
      .single();
    closingCheckId = closingRecord?.id || null;
  } catch (_) {}

  return {
    ok: true,
    accuracy_score: accuracyScore,
    cash_gap: cashGap,
    adjustments_count: adjustments.length,
    closing_check_id: closingCheckId,
  };
}
