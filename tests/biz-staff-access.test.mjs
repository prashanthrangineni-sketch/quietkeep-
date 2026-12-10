// tests/biz-staff-access.test.mjs
// Staff access to QuietKeep Business (readiness item 1, 10 Dec 2026).
//
// What broke:
//  - Staff rights came only from per-shop role settings nobody created, so
//    staff in 4 of 5 live shops were refused everywhere.
//  - The invite page offered roles with no rights behind them, and the invite
//    API accepted any role, 'owner' included, and any hand-made permissions.
//  - Screens allowed everything whenever permissions were empty or failed.
//  - Attendance and payroll wrote straight to the database with no check;
//    payroll asked for a rule the table lacked, so it never saved.
//
// Runs the real route handlers against tests/mock-supabase.mjs.

import { register } from 'node:module';
import fs from 'node:fs';
register('./loader.mjs', import.meta.url);

process.env.NEXT_PUBLIC_SUPABASE_URL = 'http://localhost:54321';
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'anon_test';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'service_role_test_secret';

const { mockDb } = await import('./mock-supabase.mjs');
const roles = await import('../src/lib/biz-roles.js');
const { canFrom, loadBizPermissions } = await import('../src/lib/biz-can.js');
const { GET: permissionsGet } = await import('../src/app/api/business/permissions/route.js');
const { POST: invitePost } = await import('../src/app/api/business/team/invite/route.js');
const { POST: payrollPost } = await import('../src/app/api/business/payroll/route.js');
const { POST: attendancePost } = await import('../src/app/api/business/attendance/route.js');

let pass = 0, fail = 0;
function check(name, ok, detail = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : `  ${detail}`}`);
  ok ? pass++ : fail++;
}

const req = (body, method = 'POST') => new Request('http://localhost/api/x', {
  method,
  headers: { Authorization: 'Bearer test', 'Content-Type': 'application/json' },
  ...(body ? { body: JSON.stringify(body) } : {}),
});

function freshShop() {
  mockDb.reset();
  mockDb.tables.payroll_records = [];
  mockDb.tables.attendance_logs = [];
  mockDb.tables.business_workspaces.push(
    { id: 'ws1', owner_user_id: 'u1' },
    { id: 'ws2', owner_user_id: 'u9' },
  );
  mockDb.tables.business_members.push(
    { id: 'm1', workspace_id: 'ws1', user_id: 'u2', access_role: 'staff', status: 'active' },
    { id: 'm9', workspace_id: 'ws2', user_id: 'u8', access_role: 'staff', status: 'active' },
  );
}

// ── 1. One table of defaults, identical in the app and the database ─────────
{
  const sql = fs.readFileSync('supabase/migrations/20261210110000_business_default_role_permissions.sql', 'utf8');
  const fromSql = {};
  for (const m of sql.matchAll(/when '(\w+)' then '(\{.*?\})'::jsonb/g)) fromSql[m[1]] = JSON.parse(m[2]);
  check('the database defaults cover the same five roles as the app',
    JSON.stringify(Object.keys(fromSql).sort()) === JSON.stringify(Object.keys(roles.DEFAULT_ROLE_PERMISSIONS).sort()),
    Object.keys(fromSql).join(','));
  const same = Object.entries(roles.DEFAULT_ROLE_PERMISSIONS)
    .every(([r, p]) => JSON.stringify(fromSql[r]) === JSON.stringify(p));
  check('each role allows exactly the same things in the app and the database', same);
  check('a missing shop template now falls back to the defaults (not a refusal)',
    /IF NOT FOUND THEN\s+v_template_permissions := biz_default_role_permissions\(/.test(sql));
  check('a staff record that merely says "owner" gets manager rights, not owner rights',
    (sql.match(/= 'owner' THEN\s+v_access_role := 'manager';/g) || []).length === 2);
  check('the screens get what the server allows: own permissions replace the role\'s area by area',
    sql.includes('RETURN v_template_permissions || v_member_permissions;'));
}

// ── 2. Role names ───────────────────────────────────────────────────────────
check('old names map down: accountant → accounts, supervisor → staff',
  roles.normalizeAccessRole('Accountant') === 'accounts' && roles.normalizeAccessRole('supervisor') === 'staff');
check('an unknown role gets nothing', roles.normalizeAccessRole('boss') === null
  && JSON.stringify(roles.defaultPermissionsFor('boss')) === '{}');
check('owner can never be given by invite', roles.invitableRole('owner') === null);
check('no role given means staff', roles.invitableRole(undefined) === 'staff');
check('a cashier (staff) can make a bill but not see the team',
  roles.DEFAULT_ROLE_PERMISSIONS.staff.billing.create === true && roles.DEFAULT_ROLE_PERMISSIONS.staff.team.view === false);

// ── 3. Screens allow nothing until a real answer arrives ────────────────────
check('not loaded yet → nothing allowed', canFrom(null)('billing', 'create') === false);
check('empty answer → nothing allowed (used to allow everything)', canFrom({})('ledger', 'delete') === false);
check('loaded answer is followed', canFrom({ ledger: { delete: true } })('ledger', 'delete') === true);
{
  const failed = await loadBizPermissions(async () => { throw new Error('offline'); }, 't');
  const refused = await loadBizPermissions(async () => ({ data: null, error: 'x', status: 500 }), 't');
  check('a failed permissions call resolves to nothing allowed (null = could not check)',
    failed === null && refused === null && canFrom(failed)('billing', 'create') === false);
}

for (const page of ['src/app/b/invoices/page.jsx', 'src/app/b/ledger/page.jsx', 'src/app/b/chat/page.jsx']) {
  const src = fs.readFileSync(page, 'utf8');
  check(`${page.split('/')[3]}: no allow-everything fallback left`,
    !/Object\.keys\(permissions\)\.length === 0\) return true/.test(src));
}
{
  const led = fs.readFileSync('src/app/b/ledger/page.jsx', 'utf8');
  check('ledger: Add and Edit are shown only to people allowed to',
    led.includes("canDo('ledger','create') &&") && led.includes("canDo('ledger','edit') &&"));
  check('ledger: a refused or failed save is shown, not silently closed',
    /if \(error\) \{ alert\(status === 403 \? tr\('noAccess'\) : tr\('saveFailed'\)\); return; \}/.test(led));
  const inv = fs.readFileSync('src/app/b/invoices/page.jsx', 'utf8');
  check('bills: New, Mark paid, Mark sent and Cancel are each gated by a permission',
    inv.includes("{canDo('billing', 'create') && <button") && (inv.match(/canDo\('billing', 'create'\) && \(/g) || []).length === 2
    && inv.includes("canDo('billing', 'delete') && ("));
  // Status changes go through /api/business/invoices here (cashiers may mark
  // paid: billing.create), and every refusal comes back as an error.
  check('bills: status changes go through the server and a refusal is reported',
    !/from\('business_invoices'\)\.update/.test(inv) && inv.includes("code === 403 ? t('noPermissionChange')"));
}
{
  const src = fs.readFileSync('src/app/b/invoices/page.jsx', 'utf8');
  check('bills check the real permission name (billing), not "invoices"',
    src.includes("('billing', 'create')") && !src.includes("canDo('invoices'"));
}
for (const [page, table] of [['src/app/b/attendance/page.jsx', 'attendance_logs'], ['src/app/b/payroll/page.jsx', 'payroll_records']]) {
  const src = fs.readFileSync(page, 'utf8');
  check(`${table}: the screen no longer writes the table directly`,
    !new RegExp(`from\\('${table}'\\)\\.(upsert|update|insert)`).test(src));
}

// ── 4. The owner always gets a full set from /api/business/permissions ──────
{
  freshShop();
  mockDb.rpcHandlers.get_biz_permissions = () => ({ data: {}, error: null });
  const res = await permissionsGet(req(null, 'GET'));
  const j = await res.json();
  check('owner of a shop with no role settings gets full rights, not {}',
    res.status === 200 && j.is_owner === true && j.permissions?.team?.delete === true && j.permissions?.billing?.create === true,
    JSON.stringify(j));
  mockDb.rpcHandlers.get_biz_permissions = () => ({ data: { billing: { view: true } }, error: null });
  const j2 = await (await permissionsGet(req(null, 'GET'))).json();
  check('owner with a partial owner setting still gets everything (the server allows them everything)',
    j2.permissions?.team?.delete === true && j2.permissions?.payroll?.edit === true, JSON.stringify(j2));
}

// ── 5. Invites ──────────────────────────────────────────────────────────────
{
  freshShop();
  let res = await invitePost(req({ name: 'Ravi', access_role: 'owner' }));
  check('an invite carrying owner rights is refused', res.status === 400 && mockDb.tables.business_members.length === 2);

  res = await invitePost(req({ name: 'Sita', access_role: 'accountant', permissions: { team: { delete: true } } }));
  const row = mockDb.tables.business_members.find(m => m.name === 'Sita');
  check('an old role name is saved as the real role', res.status === 200 && row?.access_role === 'accounts', JSON.stringify(row));
  check('hand-made permissions in an invite are ignored', row && row.permissions === null);

  res = await invitePost(req({ name: 'Anu' }));
  check('no role given → invited as staff',
    res.status === 200 && mockDb.tables.business_members.find(m => m.name === 'Anu')?.access_role === 'staff');
}

// ── 6. Payroll saves, once per person per month, and can be marked paid ─────
{
  freshShop();
  const month = { member_id: 'm1', pay_period_start: '2026-12-01', pay_period_end: '2026-12-31', net_salary: 9000, payment_status: 'pending' };
  let res = await payrollPost(req(month));
  check('payroll for a month is saved', res.status === 200 && mockDb.tables.payroll_records.length === 1);
  res = await payrollPost(req({ ...month, net_salary: 9500 }));
  check('generating again updates the same month instead of adding a second row',
    res.status === 200 && mockDb.tables.payroll_records.length === 1 && mockDb.tables.payroll_records[0].net_salary === 9500);
  check('the saved row belongs to the caller\'s shop', mockDb.tables.payroll_records[0].workspace_id === 'ws1');

  res = await payrollPost(req({ action: 'mark_paid', member_id: 'm1', pay_period_start: '2026-12-01' }));
  check('mark paid works', res.status === 200 && mockDb.tables.payroll_records[0].payment_status === 'paid');

  res = await payrollPost(req({ ...month, net_salary: 1 }));
  check('a paid month cannot be made again (it used to reset to pending)',
    res.status === 409 && mockDb.tables.payroll_records[0].payment_status === 'paid' && mockDb.tables.payroll_records[0].net_salary === 9500);

  res = await payrollPost(req({ ...month, id: mockDb.tables.payroll_records[0].id, net_salary: 999 }));
  check('a paid month cannot be rewritten by its id either', res.status === 409 && mockDb.tables.payroll_records[0].net_salary === 9500);

  res = await payrollPost(req({ action: 'mark_paid', member_id: 'm1', pay_period_start: '2026-11-01' }));
  check('mark paid for a month never generated says so (no silent success)', res.status === 404);

  res = await payrollPost(req({ ...month, member_id: 'm9' }));
  check('payroll for another shop\'s person is refused', res.status === 403 && mockDb.tables.payroll_records.length === 1);

  mockDb.rpcHandlers.check_biz_permission = () => ({ data: false, error: null });
  res = await payrollPost(req({ ...month, net_salary: 1 }));
  check('someone without payroll rights is refused', res.status === 403 && mockDb.tables.payroll_records[0].net_salary === 9500);
}

// ── 7. Attendance ───────────────────────────────────────────────────────────
{
  freshShop();
  let res = await attendancePost(req({ member_id: 'm1', log_date: '2026-12-10', status: 'present' }));
  check('attendance is saved through the checked path', res.status === 200 && mockDb.tables.attendance_logs.length === 1);
  res = await attendancePost(req({ member_id: 'm1', log_date: '2026-12-10', status: 'absent' }));
  check('a second mark the same day changes it (one row per person per day)',
    res.status === 200 && mockDb.tables.attendance_logs.length === 1 && mockDb.tables.attendance_logs[0].status === 'absent');
  res = await attendancePost(req({ member_id: 'm9', log_date: '2026-12-10', status: 'present' }));
  check('marking another shop\'s person is refused', res.status === 403 && mockDb.tables.attendance_logs.length === 1);
  mockDb.rpcHandlers.check_biz_permission = () => ({ data: false, error: null });
  res = await attendancePost(req({ member_id: 'm1', log_date: '2026-12-11', status: 'present' }));
  check('someone without team rights cannot mark attendance', res.status === 403 && mockDb.tables.attendance_logs.length === 1);
}

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
