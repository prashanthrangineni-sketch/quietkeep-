// tests/biz-kitchen-tickets.test.mjs
// Kitchen order tickets (KOT), readiness item 10 part 3 (10 Dec 2026).
// Runs the real route against tests/mock-supabase.mjs. The two database
// functions are stood in for below with the same rules as the SQL, which was
// also run on a real Postgres (see the pull request).

import { register } from 'node:module';
import fs from 'node:fs';
register('./loader.mjs', import.meta.url);

process.env.NEXT_PUBLIC_SUPABASE_URL = 'http://localhost:54321';
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'anon_test';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'service_role_test_secret';

const { mockDb } = await import('./mock-supabase.mjs');
const K = await import('../src/app/api/business/kitchen/route.js');
const L = await import('../src/lib/kitchen-tickets.js');

let pass = 0, fail = 0;
function check(name, ok, detail = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : `  ${detail}`}`);
  ok ? pass++ : fail++;
}
const U = (n) => `c0000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const call = async (method, body, query = '') => {
  const r = await K[method](new Request(`http://localhost/api/business/kitchen${query}`, {
    method, headers: { Authorization: 'Bearer t', ...(body ? { 'Content-Type': 'application/json' } : {}) },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  }));
  return { status: r.status, json: await r.json().catch(() => null) };
};
const T1 = U(1), T2 = U(2), O1 = U(11), O2 = U(12), OX = U(19), OCLOSED = U(13);
const ERR = (message, code = 'P0001') => ({ data: null, error: { code, message } });
let roles, missing;
function fresh() {
  mockDb.reset();
  missing = false;
  const T = mockDb.tables;
  for (const k of ['business_tables', 'business_table_orders', 'business_table_order_items', 'business_kitchen_tickets']) T[k] = [];
  T.business_workspaces.push({ id: 'ws1', owner_user_id: 'u1', name: 'Sri Sai Tiffins' }, { id: 'ws2', owner_user_id: 'u9', name: 'Other' });
  T.business_members.push({ workspace_id: 'ws1', user_id: 'u2', status: 'active' });
  roles = { u2: { 'billing.create': true, 'billing.view': true } };
  mockDb.rpcHandlers.check_biz_permission = (a) => {
    const ws = T.business_workspaces.find((w) => w.id === a.p_workspace_id);
    if (ws && ws.owner_user_id === a.p_user_id) return { data: true, error: null };
    return { data: roles[a.p_user_id]?.[`${a.p_resource}.${a.p_action}`] === true, error: null };
  };
  T.business_tables.push({ id: T1, workspace_id: 'ws1', name: 'Table 1', is_active: true }, { id: T2, workspace_id: 'ws1', name: 'Table 2', is_active: true }, { id: U(9), workspace_id: 'ws2', name: 'Theirs', is_active: true });
  T.business_table_orders.push(
    { id: O1, workspace_id: 'ws1', table_id: T1, status: 'open' }, { id: O2, workspace_id: 'ws1', table_id: T2, status: 'open' },
    { id: OCLOSED, workspace_id: 'ws1', table_id: T2, status: 'cancelled' }, { id: OX, workspace_id: 'ws2', table_id: U(9), status: 'open' });
  const line = (id, order, name, q, status = 'new', note = null) => ({ id: U(id), order_id: order, workspace_id: order === OX ? 'ws2' : 'ws1', name, quantity: q, unit_price: 10, status, note, created_at: new Date(Date.now() + id).toISOString() });
  T.business_table_order_items.push(line(101, O1, 'Idli', 2), line(102, O1, 'Vada', 0.5, 'new', 'extra chutney'), line(103, O1, 'Tea', 1, 'cancelled'),
    line(104, O2, 'Dosa', 1), line(105, OCLOSED, 'Old', 1), line(109, OX, 'Their dish', 1));
  mockDb.rpcHandlers.kitchen_send = (a) => {
    if (missing) return { data: null, error: { code: 'PGRST202', message: 'Could not find the function public.kitchen_send' } };
    const prev = T.business_kitchen_tickets.find((k) => k.id === a.p_ticket_id);
    if (prev) return prev.workspace_id === a.p_workspace_id && prev.order_id === a.p_order_id
      ? { data: { status: 'already', ticket_id: prev.id, kot_no: prev.kot_no }, error: null } : ERR('ticket_id_taken');
    const o = T.business_table_orders.find((x) => x.id === a.p_order_id && x.workspace_id === a.p_workspace_id);
    if (!o) return ERR('order_not_found', 'P0002');
    if (o.status !== 'open') return ERR('order_closed');
    const fresh2 = T.business_table_order_items.filter((l) => l.order_id === o.id && l.status === 'new');
    if (!fresh2.length) return ERR('nothing_to_send');
    const no = T.business_kitchen_tickets.filter((k) => k.workspace_id === a.p_workspace_id).length + 1;
    T.business_kitchen_tickets.push({ id: a.p_ticket_id, workspace_id: a.p_workspace_id, order_id: o.id, table_id: o.table_id, kot_no: no, kot_date: '2026-12-10', status: 'new', created_by: a.p_user, created_at: new Date(Date.now() + no).toISOString(), ready_at: null });
    for (const l of fresh2) { l.status = 'sent'; l.ticket_id = a.p_ticket_id; l.sent_quantity = l.quantity; }
    return { data: { status: 'sent', ticket_id: a.p_ticket_id, kot_no: no, lines: fresh2.length }, error: null };
  };
  mockDb.rpcHandlers.kitchen_ready = (a) => {
    const k = T.business_kitchen_tickets.find((x) => x.id === a.p_ticket_id && x.workspace_id === a.p_workspace_id);
    if (!k) return ERR('ticket_not_found', 'P0002');
    if (k.status === 'ready') return { data: { status: 'already' }, error: null };
    Object.assign(k, { status: 'ready', ready_at: new Date().toISOString(), ready_by: a.p_user });
    return { data: { status: 'done' }, error: null };
  };
}
const items = () => mockDb.tables.business_table_order_items;
const tickets = () => mockDb.tables.business_kitchen_tickets;

// ── Plain checks ───────────────────────────────────────────────────────────
{
  check('quantities read the way a cook reads them', L.qtyText(2) === '2' && L.qtyText(0.5) === '½' && L.qtyText(1.5) === '1½' && L.qtyText(0.25) === '0.25' && L.qtyText('x') === '');
  check('minutes waiting, never below 0', L.minutesSince('2026-12-10T10:00:00Z', Date.parse('2026-12-10T10:07:30Z')) === 7 && L.minutesSince('2026-12-10T10:00:00Z', Date.parse('2026-12-10T09:00:00Z')) === 0 && L.minutesSince('bad') === null);
  check('the kitchen tables or functions missing are recognised', L.kitchenMissing({ code: '42P01' }) && L.kitchenMissing({ code: 'PGRST202', message: 'Could not find the function public.kitchen_send' })
    && L.kitchenMissing({ code: '42703', message: 'column business_table_order_items.ticket_id does not exist' }) && !L.kitchenMissing({ code: 'P0001', message: 'nothing_to_send' }));
}

// ── Sending to the kitchen ─────────────────────────────────────────────────
{
  fresh(); mockDb.mockUser = { id: 'u2', email: 'w@example.com' };
  const s = await call('POST', { order_id: O1, ticket_id: U(501) });
  check('a waiter sends an order: one ticket, KOT 1, with the new dishes only', s.status === 200 && s.json.kot_no === 1 && s.json.lines === 2
    && tickets().length === 1 && items().filter((l) => l.ticket_id === U(501)).map((l) => l.name).join(',') === 'Idli,Vada', JSON.stringify(s.json));
  check('...those dishes are now "sent"; a cancelled dish is not sent', items().find((l) => l.name === 'Idli').status === 'sent' && items().find((l) => l.name === 'Tea').status === 'cancelled');
  const again = await call('POST', { order_id: O1, ticket_id: U(501) });
  check('the same send again (a retry) makes no second ticket', again.status === 200 && again.json.already === true && again.json.kot_no === 1 && tickets().length === 1);
  const none = await call('POST', { order_id: O1, ticket_id: U(502) });
  check('nothing new to send is said plainly', none.status === 409 && none.json.error === 'nothing_to_send' && tickets().length === 1);
  const s2 = await call('POST', { order_id: O2, ticket_id: U(503) });
  check('the next table gets the next number', s2.status === 200 && s2.json.kot_no === 2);
  const closed = await call('POST', { order_id: OCLOSED, ticket_id: U(504) });
  const theirs = await call('POST', { order_id: OX, ticket_id: U(505) });
  const taken = await call('POST', { order_id: O2, ticket_id: U(501) });
  check('a closed order, another shop\'s order, or a ticket id used for another order is refused',
    closed.status === 409 && theirs.status === 404 && taken.status === 409 && items().find((l) => l.name === 'Their dish').status === 'new');
  const bad = await call('POST', { order_id: 'x', ticket_id: U(506) });
  const bad2 = await call('POST', { order_id: O1, ticket_id: 'x' });
  check('bad ids are refused', bad.status === 404 && bad2.status === 400);
}

// ── The kitchen screen ─────────────────────────────────────────────────────
{
  fresh();
  await call('POST', { order_id: O1, ticket_id: U(601) });
  await call('POST', { order_id: O2, ticket_id: U(602) });
  const g = await call('GET');
  check('the kitchen sees tickets still being made, oldest first, with table, number and dishes',
    g.status === 200 && g.json.tickets.map((k) => `${k.table}#${k.kot_no}`).join(',') === 'Table 1#1,Table 2#2'
    && g.json.tickets[0].lines.length === 2 && g.json.tickets[0].lines[1].note === 'extra chutney' && g.json.tickets[0].lines[1].quantity === 0.5, JSON.stringify(g.json));
  check('the owner may mark tickets ready; tickets come in KOT order', g.json.can_mark === true && g.json.tickets.map((k) => k.kot_no).join() === [...g.json.tickets].map((k) => k.kot_no).sort((x, y) => x - y).join());
  check('...and nothing of another shop', !JSON.stringify(g.json).includes('Their dish'));
  const r = await call('PATCH', { ticket_id: U(601) });
  const r2 = await call('PATCH', { ticket_id: U(601) });
  check('the kitchen marks a ticket ready (twice is fine)', r.status === 200 && r2.status === 200 && r2.json.already === true && tickets()[0].status === 'ready');
  const g2 = await call('GET');
  check('a ready ticket leaves the list and shows under "ready in the last hour"', g2.json.tickets.length === 1 && g2.json.ready.length === 1 && g2.json.ready[0].kot_no === 1);
  const one = await call('GET', undefined, `?ticket_id=${U(602)}`);
  check('one ticket can be read to print, with the shop name', one.status === 200 && one.json.ticket.kot_no === 2 && one.json.shop === 'Sri Sai Tiffins' && one.json.ticket.lines[0].name === 'Dosa');
  // Part 2 lets the owner cancel a sent dish: the ticket shows it struck out.
  items().find((l) => l.name === 'Dosa').status = 'cancelled';
  const one2 = await call('GET', undefined, `?ticket_id=${U(602)}`);
  check('a dish cancelled after sending shows as cancelled on the ticket', one2.json.ticket.lines[0].cancelled === true);
  // The owner changes a sent dish's quantity: the ticket keeps what was sent and shows the change.
  const dosa = items().find((l) => l.name === 'Dosa'); dosa.status = 'sent'; const sentQ = Number(dosa.sent_quantity); dosa.quantity = sentQ + 3;
  const one3 = await call('GET', undefined, `?ticket_id=${U(602)}`);
  check('a sent dish changed later shows what was sent and "now N"', one3.json.ticket.lines[0].quantity === sentQ && one3.json.ticket.lines[0].now === sentQ + 3, JSON.stringify(one3.json.ticket.lines[0]));
  // The whole order cancelled after sending: the kitchen is told not to make it.
  const ord = mockDb.tables.business_table_orders.find((o) => o.id === tickets()[1].order_id); const was = ord.status; ord.status = 'cancelled';
  const g3 = await call('GET');
  const one4 = await call('GET', undefined, `?ticket_id=${U(602)}`);
  check('a cancelled order is marked on the kitchen screen and on the printed ticket', g3.json.tickets.find((k) => k.id === U(602))?.order_cancelled === true && one4.json.ticket.order_cancelled === true);
  ord.status = was; dosa.quantity = sentQ;
  // A ticket with more dishes than one reply can carry says so, instead of hiding them.
  for (let i = 0; i < 1000; i++) items().push({ id: `bulk${i}`, workspace_id: tickets()[1].workspace_id, order_id: tickets()[1].order_id, ticket_id: U(602), name: `Bulk ${i}`, quantity: 1, sent_quantity: 1, status: 'cancelled', created_at: new Date(Date.now() + 5000 + i).toISOString() });
  const g4 = await call('GET');
  const k602 = g4.json.tickets.find((k) => k.id === U(602));
  check('a ticket whose dishes do not fit in one reply is marked, not shown short', k602?.lines_cut === true && g4.json.tickets.filter((k) => k.lines_cut).length <= 3);
  mockDb.tables.business_table_order_items = items().filter((l) => !String(l.id).startsWith('bulk'));
  mockDb.mockUser = { id: 'u9', email: 'other@example.com' };
  const other = await call('GET', undefined, `?ticket_id=${U(602)}`);
  const otherReady = await call('PATCH', { ticket_id: U(602) });
  check('another shop cannot read or mark this shop\'s tickets', other.status === 404 && otherReady.status === 404 && tickets()[1].status === 'new');
}

// ── Who may use it ─────────────────────────────────────────────────────────
{
  fresh(); mockDb.mockUser = { id: 'u2', email: 'w@example.com' };
  roles.u2 = { 'billing.view': true };
  const g = await call('GET');
  const s = await call('POST', { order_id: O1, ticket_id: U(701) });
  const p = await call('PATCH', { ticket_id: U(701) });
  check('view-only staff see the kitchen screen but cannot send or mark ready', g.status === 200 && g.json.can_mark === false && s.status === 403 && p.status === 403 && tickets().length === 0);
  check('...and their kitchen screen shows no Ready button', /data\.can_mark !== false && <button/.test(fs.readFileSync(new URL('../src/app/b/kitchen/page.jsx', import.meta.url), 'utf8')));
  roles.u2 = {};
  check('staff with no billing access are refused', (await call('GET')).status === 403);
  const anon = await K.GET(new Request('http://localhost/api/business/kitchen'));
  check('no sign-in is refused', anon.status === 401);
}

// ── Before the database update, and failures ───────────────────────────────
{
  fresh(); missing = true;
  const s = await call('POST', { order_id: O1, ticket_id: U(801) });
  check('before the database update a send says so (503) and nothing is marked sent', s.status === 503 && s.json.error === 'kitchen_not_ready' && items().every((l) => l.status !== 'sent'));
  fresh();
  mockDb.failQueries.add('business_kitchen_tickets');
  const g = await call('GET');
  check('a database failure is reported, not shown as "no tickets"', g.status === 500 && g.json.error === 'kitchen_not_loaded');
}

// ── The migration, the screens and the words ───────────────────────────────
{
  const sql = fs.readFileSync(new URL('../supabase/migrations/20261210190000_restaurant_kitchen_tickets.sql', import.meta.url), 'utf8');
  check('KOT numbers are unique per shop per day (India time)', /unique \(workspace_id, kot_date, kot_no\)/.test(sql) && /now\(\) at time zone 'Asia\/Kolkata'/.test(sql));
  check('a send locks the table and the shop\'s counter', /from business_tables where id = v_order\.table_id for update/.test(sql) && /pg_advisory_xact_lock/.test(sql));
  check('only new dishes are sent, all at once', /update business_table_order_items set status = 'sent', ticket_id = p_ticket_id[\s\S]*where order_id = p_order_id and status = 'new'/.test(sql));
  check('tickets are read by the owner and billing staff only; phones cannot write them', /check_biz_permission\(auth\.uid\(\), workspace_id, 'billing', 'view'\)/.test(sql)
    && /revoke insert, update, delete, truncate on public\.business_kitchen_tickets from anon, authenticated/.test(sql)
    && (sql.match(/from public, anon, authenticated;/g) || []).length === 2);
  const order = fs.readFileSync(new URL('../src/app/b/tables/[id]/page.jsx', import.meta.url), 'utf8');
  check('an unclear send keeps its ticket id, so "send again" never makes a second ticket', /let ticketId = kot\?\.pendingId \|\| null;/.test(order) && /ticketId = ticketId \|\| newLineId\(\);/.test(order) && /setKot\(\{ pendingId: ticketId \}\)/.test(order));
  const kitchen = fs.readFileSync(new URL('../src/app/b/kitchen/page.jsx', import.meta.url), 'utf8');
  check('the kitchen screen refreshes itself and says when a refresh failed', /setInterval\(load, REFRESH_MS\)/.test(kitchen) && /data-testid="kitchen-stale"/.test(kitchen));
  const more = fs.readFileSync(new URL('../src/app/b/more/page.jsx', import.meta.url), 'utf8');
  check('a lost answer then "send again" says the ticket was already sent, not "sent"', /t\(json\.already \? 'kotAlready' : 'kotSent'/.test(order));
  check('a cancelled order shows a red "do not make" banner and the button says Clear', /data-testid="kitchen-order-cancelled"/.test(kitchen) && /t\('clear'\)/.test(kitchen) && /data-testid="kitchen-changed"/.test(kitchen));
  check('after a lost answer the screen asks the server whether the ticket was made, and never says "tap again" with no button', /async function lookTicket\(id\)/.test(order) && /kot\?\.pendingId && newCount === 0 \? t\('kotCheckKitchen'\)/.test(order) && !/kotNotSent/.test(order) && /else \{ setKot\(\{ pendingId: ticketId \}\); setKotMsg\(t\('kotUnknown'\)\); \}/.test(order));
  check('a ticket changed or cancelled after "Ready" is flagged in the ready list', /l\.now != null \|\| l\.cancelled/.test(kitchen) && /data-testid="kitchen-ready-changed"/.test(kitchen) && /data-testid="kitchen-lines-cut"/.test(kitchen));
  check('the kitchen list says when tickets beyond the first ones are hidden', /data-testid="kitchen-more"/.test(kitchen));
  const printPage = fs.readFileSync(new URL('../src/app/b/kitchen/ticket/[id]/page.jsx', import.meta.url), 'utf8');
  check('the print page sends a signed-out user to sign in and tells staff without access', /res\.status === 401\) \{ router\.replace\('\/biz-login'\)/.test(printPage) && /setState\('no_access'\)/.test(printPage));
  check('the sent quantity is kept, and a retry waiting on the lock answers "already"', /sent_quantity = quantity/.test(sql) && (sql.match(/return jsonb_build_object\('status', 'already', 'ticket_id'/g) || []).length === 2);
  check('the More menu shows Kitchen for restaurants', /href: '\/b\/kitchen'/.test(more));
  const pages = ['../src/app/b/kitchen/page.jsx', '../src/app/b/kitchen/ticket/[id]/page.jsx'].map((f) => fs.readFileSync(new URL(f, import.meta.url), 'utf8')).join('\n');
  const keys = new Set([...pages.matchAll(/\bt\('(\w+)'/g)].map((m) => m[1]).concat([...more.matchAll(/\btk\('(\w+)'/g)].map((m) => m[1])));
  const orderKeys = ['kotCheckKitchen', 'openKitchen', 'signedOut', 'kotAlready', 'sendKitchen', 'sendKitchenAgain', 'kotSent', 'kotUnknown', 'kitchenNotReady', 'nothingToSend', 'printKot'];
  for (const lang of ['en', 'te', 'hi']) {
    const w = (await import(`../src/lib/biz-words/${lang}.js`)).default;
    const miss = [...keys].filter((k) => !w.kitchen?.[k]).concat(orderKeys.filter((k) => !w.tableOrder?.[k]));
    check(`every kitchen word is there in ${lang}`, keys.size > 20 && miss.length === 0, miss.join(','));
  }
}

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
