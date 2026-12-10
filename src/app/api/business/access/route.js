// GET /api/business/access — may this shop use the Business screens right now?
// Readiness item 8 (hybrid: free trial, free-period code, or paid plan); the
// rule is src/lib/biz-access.js. Owner or staff, signed in. Answers what the
// screens need to show the upgrade screen or a "days left" note; it changes
// nothing and deletes nothing.
export const dynamic = 'force-dynamic';
import { resolveWorkspaceContext } from '@/lib/biz-rbac';
import { createWriteClient } from '@/lib/supabase-bearer';
import { bizAccess, personalPlanOn } from '@/lib/biz-access';

export async function GET(req) {
  try {
    const ctx = await resolveWorkspaceContext(req);
    if (ctx.error) return ctx.error;
    const db = createWriteClient();
    // '*' so this still answers before the trial column exists (migration
    // 20261210160000 not yet applied): then nobody is locked out.
    const { data: ws, error: wsErr } = await db.from('business_workspaces')
      .select('*').eq('id', ctx.workspace.id).maybeSingle();
    if (wsErr || !ws) return Response.json({ error: 'access_unknown' }, { status: 503 });
    const { data: owner, error: ownErr } = await db.from('profiles')
      .select('subscription_tier,subscription_expires_at,referral_premium_until')
      .eq('user_id', ws.owner_user_id).maybeSingle();
    if (ownErr) return Response.json({ error: 'access_unknown' }, { status: 503 });
    const a = bizAccess({
      trialKnown: Object.prototype.hasOwnProperty.call(ws, 'trial_ends_at'),
      trialEndsAt: ws.trial_ends_at,
      ownerTier: owner?.subscription_tier,
      ownerExpiresAt: owner?.subscription_expires_at,
      ownerCodeUntil: owner?.referral_premium_until,
    });
    const isOwner = ws.owner_user_id === ctx.user.id;
    return Response.json({ ...a, is_owner: isOwner, shop: ws.name || null,
      // Only the owner's own screen needs this: their code box is replaced by a note.
      personal_plan: isOwner ? personalPlanOn(owner?.subscription_tier, owner?.subscription_expires_at) : false });
  } catch (e) {
    console.error('[BIZ ACCESS]', e.message);
    return Response.json({ error: 'access_unknown' }, { status: 503 });
  }
}
