// src/app/api/business/workspace/route.js
// RBAC-hardened + mass-assignment fix. Since 10 Dec 2026 (readiness item 7)
// the only place shop details are changed: the phone no longer writes them.
// The previous POST spread the raw request body into a service-role upsert on
// business_workspaces, letting a client set id (overwrite/hijack ANOTHER
// workspace via the service role), owner_user_id (transfer ownership), or
// plan/tier (grant themselves a paid tier for free). Now: requireBizPermission
// gates access, privileged/identity fields are stripped, and the write is forced
// onto the caller's own workspace id (update-only).

export const dynamic = 'force-dynamic';
import { requireBizPermission } from '@/lib/biz-rbac';
import { createWriteClient } from '@/lib/supabase-bearer';
import { handleWorkspaceChange } from '@/lib/cart2save/outbox';
import { cleanShopDetails } from '@/lib/shop-details';

export async function GET(req) {
  try {
    const ctx = await requireBizPermission(req, 'settings', 'view');
    if (ctx.error) return ctx.error;

    const db = createWriteClient();
    const { data } = await db
      .from('business_workspaces').select('*')
      .eq('id', ctx.workspace.id).maybeSingle();

    return Response.json({ data: data ? [data] : [] });
  } catch (e) {
    console.error('[WORKSPACE GET]', e.message);
    return Response.json({ error: 'Internal error' }, { status: 500 });
  }
}

export async function POST(req) {
  try {
    const ctx = await requireBizPermission(req, 'settings', 'edit');
    if (ctx.error) return ctx.error;

    let body;
    try { body = await req.json(); } catch { return Response.json({ error: 'Invalid JSON' }, { status: 400 }); }

    // Only the shop details a shopkeeper may set (src/lib/shop-details.js);
    // plan, owner, id, closing figures and the like are never taken from here.
    const checked = cleanShopDetails(body);
    if (checked.error) return Response.json({ error: checked.error }, { status: 400 });
    const fields = { ...checked.fields, updated_at: new Date().toISOString() };

    const db = createWriteClient();

    // Fetch previous state to detect show_on_cart2save toggle and changes
    const { data: previousWs, error: readErr } = await db
      .from('business_workspaces')
      .select('*')
      .eq('id', ctx.workspace.id)
      .maybeSingle();
    if (readErr) return Response.json({ error: readErr.message }, { status: 500 });
    if (!previousWs) return Response.json({ error: 'No workspace found' }, { status: 404 });

    // Same place as before: keep when it was set.
    if ('location_set_at' in fields && fields.lat === previousWs.lat && fields.lng === previousWs.lng) delete fields.location_set_at;

    // Update only the caller's own shop (never insert).
    const { data, error } = await db
      .from('business_workspaces').update(fields).eq('id', ctx.workspace.id).select().single();

    if (error) return Response.json({ error: error.message }, { status: 500 });

    // Handle Cart2Save outbox update (switch off sends unpublish, switch on/update sends upsert)
    try {
      await handleWorkspaceChange(db, ctx.workspace.id, previousWs, data);
    } catch (outboxErr) {
      console.error('[WORKSPACE POST] Cart2Save outbox write failed:', outboxErr.message);
    }

    return Response.json({ data });
  } catch (e) {
    console.error('[WORKSPACE POST]', e.message);
    return Response.json({ error: 'Internal error' }, { status: 500 });
  }
}
