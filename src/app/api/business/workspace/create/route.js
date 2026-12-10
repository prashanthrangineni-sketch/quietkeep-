// src/app/api/business/workspace/create/route.js
// Set up a new shop (readiness item 7, 10 Dec 2026).
// POST { name, business_type?, gstin?, phone?, address?, upi_id?, lat?, lng?,
//        show_on_cart2save?, customer_languages? }
// The signed-in person becomes the owner. The shop and its owner's staff row
// are made together: if the staff row cannot be made, the shop is removed
// again and the reply says it failed (before, the shop stayed without one).
// Asking twice (a double tap, a retry) gives the same shop, not a second one.
export const dynamic = 'force-dynamic';
import { createBearerClient, createWriteClient, unauthorized } from '@/lib/supabase-bearer';
import { cleanShopDetails, ensureOwnerRow } from '@/lib/shop-details';

async function ownShops(db, userId) {
  return db.from('business_workspaces').select('*').eq('owner_user_id', userId)
    .order('created_at', { ascending: true }).order('id', { ascending: true });
}

const NOT_CREATED = { error: 'shop_not_created', message: 'The shop could not be set up. Please try again.' };

// The person already has a shop (a double tap, or two taps at once): answer
// with that shop only once it is really there with its owner row.
// A shop made in the last minute is still being set up by the other request,
// which makes the owner row itself: wait for it (never write a second one).
async function existingShop(db, shopRow, user, fields) {
  const young = Date.now() - Date.parse(shopRow.created_at || 0) < 60000;
  let owner;
  if (young) {
    owner = { ok: false };
    for (let i = 0; i < 8 && !owner.ok; i++) {
      const { data: rows } = await db.from('business_members').select('id')
        .eq('workspace_id', shopRow.id).eq('user_id', user.id).limit(1);
      if (rows && rows.length) owner = { ok: true };
      else await new Promise((r) => setTimeout(r, 400));
    }
  } else {
    owner = await ensureOwnerRow(db, shopRow, user, { phone: fields.phone });
  }
  const { data: still } = await db.from('business_workspaces').select('*').eq('id', shopRow.id).maybeSingle();
  if (!owner.ok || !still) return Response.json(NOT_CREATED, { status: 500 });
  return Response.json({ data: still, existing: true });
}

export async function POST(req) {
  try {
    const { user } = await createBearerClient(req);
    if (!user) return unauthorized();

    let body;
    try { body = await req.json(); } catch { return Response.json({ error: 'Invalid JSON' }, { status: 400 }); }
    const checked = cleanShopDetails(body, { creating: true });
    if (checked.error) return Response.json({ error: checked.error }, { status: 400 });

    const db = createWriteClient();
    const { data: before, error: readErr } = await ownShops(db, user.id);
    if (readErr) return Response.json({ error: readErr.message }, { status: 500 });
    if (before && before.length) return existingShop(db, before[0], user, checked.fields);

    const { data: ws, error } = await db.from('business_workspaces')
      .insert({ ...checked.fields, owner_user_id: user.id }).select().single();
    if (error) return Response.json({ error: error.message }, { status: 500 });

    // Two requests at the same moment: keep the first shop only.
    const { data: after } = await ownShops(db, user.id);
    if (after && after.length > 1 && after[0].id !== ws.id) {
      await db.from('business_workspaces').delete().eq('id', ws.id);
      return existingShop(db, after[0], user, checked.fields);
    }

    const owner = await ensureOwnerRow(db, ws, user, { phone: checked.fields.phone });
    if (!owner.ok) {
      const { error: undoErr } = await db.from('business_workspaces').delete().eq('id', ws.id);
      console.error('[WORKSPACE CREATE] owner row failed', owner.error, undoErr ? `; removing shop failed: ${undoErr.message}` : '');
      return Response.json(NOT_CREATED, { status: 500 });
    }

    return Response.json({ data: ws, created: true });
  } catch (e) {
    console.error('[WORKSPACE CREATE]', e.message);
    return Response.json({ error: 'Internal error' }, { status: 500 });
  }
}
