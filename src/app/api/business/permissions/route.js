// src/app/api/business/permissions/route.js
// Returns the full permission set for the calling user in their workspace.
// Frontend loads this once and stores in context — no repeated DB calls.
//
// GET /api/business/permissions
// Response: { permissions: {...}, role: 'manager', workspace_id: uuid }

export const dynamic = 'force-dynamic';
import { resolveWorkspaceContext, getBizPermissions } from '@/lib/biz-rbac';
import { DEFAULT_ROLE_PERMISSIONS } from '@/lib/biz-roles';
import { createClient } from '@supabase/supabase-js';

function svcSB() {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL,
    process.env.SUPABASE_SERVICE_ROLE_KEY
  );
}

export async function GET(req) {
  try {
    const ctx = await resolveWorkspaceContext(req);
    if (ctx.error) return ctx.error;

    const { user, workspace } = ctx;

    // Fetch permissions and the user's access_role in one query
    const svc = svcSB();

    // Is this user the owner?
    const isOwner = workspace.owner_user_id === user.id;

    let accessRole = 'owner';
    if (!isOwner) {
      const { data: member } = await svc.from('business_members')
        .select('access_role')
        .eq('workspace_id', workspace.id)
        .eq('user_id', user.id)
        .eq('status', 'active')
        .maybeSingle();

      if (!member) {
        return Response.json({ error: 'Not a member of this workspace' }, { status: 403 });
      }
      accessRole = member.access_role;
    }

    let permissions = await getBizPermissions(user.id, workspace.id);

    // The owner may do everything (check_biz_permission always says yes to
    // them). A shop with no 'owner' role settings used to answer {} here, which
    // the screens could only show correctly while they allowed everything on
    // an empty answer. They no longer do, so the owner always gets a full set.
    if (isOwner && (!permissions || Object.keys(permissions).length === 0)) {
      permissions = DEFAULT_ROLE_PERMISSIONS.owner;
    }

    return Response.json({
      permissions,
      role:         accessRole,
      workspace_id: workspace.id,
      is_owner:     isOwner,
    });
  } catch (e) {
    console.error('[PERMISSIONS GET]', e.message);
    return Response.json({ error: 'Internal error' }, { status: 500 });
  }
}
