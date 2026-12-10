// src/app/api/business/workspace/owner-row/route.js
// POST: give the signed-in owner their staff row if their shop has none
// (shops made before 13 Aug 2026). Replaces the navbar writing
// business_members from the phone (readiness item 7, 10 Dec 2026).
// Safe to call again: it does nothing when the row is there.
export const dynamic = 'force-dynamic';
import { createBearerClient, createWriteClient, unauthorized } from '@/lib/supabase-bearer';
import { ensureOwnerRow } from '@/lib/shop-details';

export async function POST(req) {
  try {
    const { user } = await createBearerClient(req);
    if (!user) return unauthorized();
    const db = createWriteClient();
    // Only the shop this person owns.
    const { data: shops, error } = await db.from('business_workspaces').select('id,name')
      .eq('owner_user_id', user.id).order('created_at', { ascending: true }).limit(1);
    if (error) return Response.json({ error: error.message }, { status: 500 });
    if (!shops || !shops.length) return Response.json({ error: 'No workspace found' }, { status: 404 });
    const { data: prof } = await db.from('profiles').select('full_name').eq('user_id', user.id).maybeSingle();
    const res = await ensureOwnerRow(db, shops[0], user, { name: prof?.full_name });
    if (!res.ok) return Response.json({ error: res.error }, { status: 500 });
    return Response.json({ ok: true, created: !!res.created });
  } catch (e) {
    console.error('[OWNER ROW]', e.message);
    return Response.json({ error: 'Internal error' }, { status: 500 });
  }
}
