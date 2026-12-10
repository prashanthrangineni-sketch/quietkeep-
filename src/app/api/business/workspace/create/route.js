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
import { cleanShopDetails } from '@/lib/shop-details';

async function ownShops(db, userId) {
  return db.from('business_workspaces').select('*').eq('owner_user_id', userId)
    .order('created_at', { ascending: true }).order('id', { ascending: true });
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
    if (before && before.length) return Response.json({ data: before[0], existing: true });

    const { data: ws, error } = await db.from('business_workspaces')
      .insert({ ...checked.fields, owner_user_id: user.id }).select().single();
    if (error) return Response.json({ error: error.message }, { status: 500 });

    // Two requests at the same moment: keep the first shop only.
    const { data: after } = await ownShops(db, user.id);
    if (after && after.length > 1 && after[0].id !== ws.id) {
      await db.from('business_workspaces').delete().eq('id', ws.id);
      return Response.json({ data: after[0], existing: true });
    }

    const meta = user.user_metadata || {};
    const ownerPhone = (checked.fields.phone || user.phone || '').replace(/^\+?91/, '') || null;
    const { error: memberErr } = await db.from('business_members').insert({
      workspace_id: ws.id,
      user_id: user.id,
      name: String(meta.full_name || '').trim() || ws.name || 'Owner',
      phone: ownerPhone,
      email: user.email || null,
      role: 'owner',
      access_role: 'owner',
      status: 'active',
      date_of_joining: new Date().toISOString().slice(0, 10),
    });
    if (memberErr) {
      const { error: undoErr } = await db.from('business_workspaces').delete().eq('id', ws.id);
      console.error('[WORKSPACE CREATE] owner row failed', memberErr.message, undoErr ? `; removing shop failed: ${undoErr.message}` : '');
      return Response.json({ error: 'shop_not_created', message: 'The shop could not be set up. Please try again.' }, { status: 500 });
    }

    return Response.json({ data: ws, created: true });
  } catch (e) {
    console.error('[WORKSPACE CREATE]', e.message);
    return Response.json({ error: 'Internal error' }, { status: 500 });
  }
}
