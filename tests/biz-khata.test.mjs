// tests/biz-khata.test.mjs
// Khata (udhaar) balances, readiness item 6 (10 Dec 2026).
// Runs the real /api/business/khata route against tests/mock-supabase.mjs,
// with a stand-in for khata_add_entry() that follows the SQL function
// (the SQL itself was run on a local Postgres 16; see the PR).

import { register } from 'node:module';
import fs from 'node:fs';
register('./loader.mjs', import.meta.url);

process.env.NEXT_PUBLIC_SUPABASE_URL = 'http://localhost:54321';
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'anon_test';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'service_role_test_secret';

const { mockDb, createClient } = await import('./mock-supabase.mjs');
const { GET, POST } = await import('../src/app/api/business/khata/route.js');
const CUST = await import('../src/app/api/business/customers/route.js');

let pass = 0, fail = 0;
function check(name, ok, detail = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : `  ${detail}`}`);
  ok ? pass++ : fail++;
}
const post = (body) => POST(new Request('http://localhost/api/business/khata', {
  method: 'POST', headers: { Authorization: 'Bearer t', 'Content-Type': 'application/json' }, body: JSON.stringify(body),
}));
const get = (id) => GET(new Request(`http://localhost/api/business/khata?customer_id=${id}`, { headers: { Authorization: 'Bearer t' } }));
const bal = (id) => Number(mockDb.tables.business_customers.find(c => c.id === id).outstanding_balance);

// Same rules as the SQL function khata_add_entry().
function khataStandIn() {
  let n = 0;
  mockDb.rpcHandlers.khata_add_entry = (a) => {
    const entries = mockDb.tables.business_khata_entries;
    if (a.p_client_entry_id) {
      const dup = entries.find(e => e.workspace_id === a.p_workspace_id && e.client_entry_id === a.p_client_entry_id);
      if (dup && (dup.customer_id !== a.p_customer_id || dup.kind !== a.p_kind || dup.amount !== a.p_amount)) {
        return { data: { ok: false, reason: 'entry_id_used' }, error: null };
      }
      if (dup) {
        const c = mockDb.tables.business_customers.find(x => x.id === a.p_customer_id);
        return { data: { ok: true, duplicate: true, entry_id: dup.id, balance: c.outstanding_balance }, error: null };
      }
    }
    if (!['credit', 'payment'].includes(a.p_kind)) return { data: { ok: false, reason: 'bad_kind' }, error: null };
    if (!(a.p_amount > 0)) return { data: { ok: false, reason: 'bad_amount' }, error: null };
    const c = mockDb.tables.business_customers.find(x => x.id === a.p_customer_id && x.workspace_id === a.p_workspace_id);
    if (!c) return { data: { ok: false, reason: 'unknown_customer' }, error: null };
    const next = Math.round(((Number(c.outstanding_balance) || 0) + (a.p_kind === 'credit' ? a.p_amount : -a.p_amount)) * 100) / 100;
    c.outstanding_balance = next;
    if (a.p_kind === 'credit') c.total_business = (Number(c.total_business) || 0) + a.p_amount;
    const id = `k${++n}`;
    entries.push({ id, workspace_id: a.p_workspace_id, customer_id: a.p_customer_id, kind: a.p_kind, amount: a.p_amount,
      note: a.p_note, entry_date: a.p_entry_date || '2026-12-10', balance_after: next, client_entry_id: a.p_client_entry_id,
      created_by: a.p_created_by, created_at: new Date(Date.now() + n).toISOString() });
    return { data: { ok: true, entry_id: id, balance: next }, error: null };
  };
}
function freshShop() {
  mockDb.reset();
  mockDb.tables.business_khata_entries = [];
  mockDb.tables.business_workspaces.push({ id: 'ws1', owner_user_id: 'u1' }, { id: 'ws2', owner_user_id: 'u9' });
  mockDb.tables.business_customers.push(
    { id: '11111111-1111-4111-8111-111111111111', workspace_id: 'ws1', name: 'Lakshmi', outstanding_balance: 500, total_business: 0 },
    { id: '22222222-2222-4222-8222-222222222222', workspace_id: 'ws2', name: 'Other shop', outstanding_balance: 0 },
  );
  khataStandIn();
}

// ── Credit and payment move the balance, with an entry behind each ─────────
{
  freshShop();
  const r1 = await post({ customer_id: '11111111-1111-4111-8111-111111111111', kind: 'credit', amount: 200, note: 'rice', client_entry_id: 'e1' });
  const j1 = await r1.json();
  check('"gave on credit" raises what the customer owes', r1.status === 200 && j1.balance === 700 && bal('11111111-1111-4111-8111-111111111111') === 700, JSON.stringify(j1));
  const r2 = await post({ customer_id: '11111111-1111-4111-8111-111111111111', kind: 'credit', amount: 200, note: 'rice', client_entry_id: 'e1' });
  const j2 = await r2.json();
  check('the same entry sent twice (a retry) counts once', j2.duplicate === true && bal('11111111-1111-4111-8111-111111111111') === 700
    && mockDb.tables.business_khata_entries.length === 1, JSON.stringify(j2));
  const r3 = await post({ customer_id: '11111111-1111-4111-8111-111111111111', kind: 'payment', amount: '750', client_entry_id: 'e2' });
  check('"got payment" lowers it, and paying more leaves an advance', r3.status === 200 && bal('11111111-1111-4111-8111-111111111111') === -50, `${bal('11111111-1111-4111-8111-111111111111')}`);
  const g = await get('11111111-1111-4111-8111-111111111111');
  const gj = await g.json();
  check('the customer\'s entries come back newest first with the balance after each',
    g.status === 200 && gj.entries.length === 2 && gj.entries[0].kind === 'payment' && Number(gj.entries[0].balance_after) === -50
      && Number(gj.entries[1].balance_after) === 700 && gj.ready === true, JSON.stringify(gj));
  const args = mockDb.rpcCalls.find(c => c.fnName === 'khata_add_entry').args;
  check('the shop and the person writing come from the login, not the request',
    args.p_workspace_id === 'ws1' && args.p_created_by === 'u1', JSON.stringify(args));
}

// ── Bad input is refused and nothing changes ────────────────────────────────
{
  freshShop();
  const bad = [
    [{ customer_id: '11111111-1111-4111-8111-111111111111', kind: 'gift', amount: 10 }, 'an unknown kind'],
    [{ customer_id: '11111111-1111-4111-8111-111111111111', kind: 'credit', amount: 0 }, 'a zero amount'],
    [{ customer_id: '11111111-1111-4111-8111-111111111111', kind: 'credit', amount: -5 }, 'a negative amount'],
    [{ customer_id: '11111111-1111-4111-8111-111111111111', kind: 'credit', amount: '' }, 'an empty amount'],
    [{ customer_id: '11111111-1111-4111-8111-111111111111', kind: 'credit', amount: 'abc' }, 'a word for an amount'],
    [{ customer_id: '11111111-1111-4111-8111-111111111111', kind: 'credit', amount: 2e8 }, 'an amount over ₹10 crore'],
    [{ kind: 'credit', amount: 10 }, 'no customer'],
    [{ customer_id: '11111111-1111-4111-8111-111111111111', kind: 'credit', amount: 10, entry_date: '10/12/2026' }, 'a badly written date'],
    [{ customer_id: '11111111-1111-4111-8111-111111111111', kind: 'credit', amount: 10, entry_date: '2026-02-30' }, 'a date that does not exist (30 Feb)'],
    [{ customer_id: '11111111-1111-4111-8111-111111111111', kind: 'credit', amount: '1e3' }, 'an amount written as "1e3"'],
  ];
  for (const [body, label] of bad) {
    const r = await post(body);
    check(`${label} is refused (400)`, r.status === 400, `${r.status}`);
  }
  check('...and none of them changed the balance', bal('11111111-1111-4111-8111-111111111111') === 500 && mockDb.tables.business_khata_entries.length === 0);
  const r = await post({ customer_id: '22222222-2222-4222-8222-222222222222', kind: 'credit', amount: 10 });
  check('another shop\'s customer cannot be written to (404)', r.status === 404 && bal('22222222-2222-4222-8222-222222222222') === 0, `${r.status}`);
  const g = await get('22222222-2222-4222-8222-222222222222');
  check('another shop\'s customer cannot be read (404)', g.status === 404, `${g.status}`);
  const notId = await post({ customer_id: 'abc', kind: 'credit', amount: 10 });
  const notIdGet = await get('abc');
  check('a customer id that is not an id gives 404, not a server error', notId.status === 404 && notIdGet.status === 404, `${notId.status} ${notIdGet.status}`);
  await post({ customer_id: '11111111-1111-4111-8111-111111111111', kind: 'credit', amount: 5, client_entry_id: 'same' });
  const reused = await post({ customer_id: '22222222-2222-4222-8222-222222222222', kind: 'credit', amount: 5, client_entry_id: 'same' });
  const reused2 = await post({ customer_id: '11111111-1111-4111-8111-111111111111', kind: 'credit', amount: 6, client_entry_id: 'same' });
  check('an entry id reused for a different entry is refused (409), not taken as "already saved"', reused.status === 409 && reused2.status === 409, `${reused.status} ${reused2.status}`);
  mockDb.tables.business_khata_entries.length = 0; mockDb.tables.business_customers[0].outstanding_balance = 500;
  const long = await post({ customer_id: '11111111-1111-4111-8111-111111111111', kind: 'credit', amount: 1, note: 'x'.repeat(500), client_entry_id: 'n1' });
  check('a very long note is cut to 300 letters, not refused', long.status === 200
    && mockDb.tables.business_khata_entries[0].note.length === 300, `${long.status}`);
  const paise = await post({ customer_id: '11111111-1111-4111-8111-111111111111', kind: 'credit', amount: 10.005, client_entry_id: 'n2' });
  check('amounts are kept to the paisa', paise.status === 200 && mockDb.rpcCalls.at(-1).args.p_amount === 10.01, `${mockDb.rpcCalls.at(-1).args.p_amount}`);
}

// ── Permissions ─────────────────────────────────────────────────────────────
{
  freshShop();
  const asked = [];
  mockDb.rpcHandlers.check_biz_permission = (a) => { asked.push(`${a.p_resource}.${a.p_action}`); return { data: false, error: null }; };
  const r = await post({ customer_id: '11111111-1111-4111-8111-111111111111', kind: 'credit', amount: 10 });
  const g = await get('11111111-1111-4111-8111-111111111111');
  check('without permission, writing is refused and nothing changes', r.status === 403 && bal('11111111-1111-4111-8111-111111111111') === 500, `${r.status}`);
  check('without permission, reading is refused', g.status === 403, `${g.status}`);
  check('writing asks for ledger.create and reading for ledger.view', asked.includes('ledger.create') && asked.includes('ledger.view'), asked.join(','));
  // Staff (ledger create, no view) may add an entry.
  mockDb.rpcHandlers.check_biz_permission = (a) => ({ data: a.p_action === 'create', error: null });
  const s = await post({ customer_id: '11111111-1111-4111-8111-111111111111', kind: 'payment', amount: 100, client_entry_id: 's1' });
  check('staff who may add ledger entries can record a payment', s.status === 200 && bal('11111111-1111-4111-8111-111111111111') === 400, `${s.status}`);
}

// ── Before the database update ──────────────────────────────────────────────
{
  freshShop();
  mockDb.rpcHandlers.khata_add_entry = () => ({ data: null, error: { code: 'PGRST202', message: 'Could not find the function public.khata_add_entry' } });
  const r = await post({ customer_id: '11111111-1111-4111-8111-111111111111', kind: 'credit', amount: 10 });
  const j = await r.json();
  check('before the database update, saving says "not ready" (503) and changes nothing', r.status === 503
    && j.error === 'khata_not_ready' && bal('11111111-1111-4111-8111-111111111111') === 500, `${r.status} ${JSON.stringify(j)}`);
  mockDb.failQueries.add('business_khata_entries');
  const g = await get('11111111-1111-4111-8111-111111111111');
  check('a broken read of entries is an error, not an empty khata', g.status === 500, `${g.status}`);
  mockDb.failQueries.clear();
  mockDb.rpcHandlers.khata_add_entry = () => ({ data: null, error: { code: '57014', message: 'canceling statement due to statement timeout' } });
  const t = await post({ customer_id: '11111111-1111-4111-8111-111111111111', kind: 'credit', amount: 10 });
  check('any other database failure is an error (500), never "saved"', t.status === 500, `${t.status}`);
}

// ── Balances change only through the khata ──────────────────────────────────
{
  freshShop();
  const r = await CUST.POST(new Request('http://localhost/api/business/customers', {
    method: 'POST', headers: { Authorization: 'Bearer t', 'Content-Type': 'application/json' },
    body: JSON.stringify({ id: '11111111-1111-4111-8111-111111111111', name: 'Lakshmi Devi', outstanding_balance: 0, total_business: 99999 }),
  }));
  const c = mockDb.tables.business_customers.find(x => x.id === '11111111-1111-4111-8111-111111111111');
  check('editing a customer cannot wipe or set their balance', r.status < 300 && Number(c.outstanding_balance) === 500
    && c.name === 'Lakshmi Devi' && Number(c.total_business) === 0, `${r.status} ${JSON.stringify(c)}`);
}

// ── The database function (text checks; the SQL was run on Postgres 16) ─────
{
  const sql = fs.readFileSync('supabase/migrations/20261210130000_business_khata.sql', 'utf8');
  check('the function locks the customer row before changing the balance', /for update/i.test(sql));
  check('the phone\'s entry id is unique per shop', /unique index[\s\S]*\(workspace_id, client_entry_id\)/i.test(sql));
  check('signed-in users cannot empty the table either, and the server may call the function',
    /revoke insert, update, delete, truncate on public\.business_khata_entries/i.test(sql) && /grant execute on function public\.khata_add_entry\([^)]*\) to service_role/i.test(sql));
  check('entries list in the order they were applied, and the last-entry date never goes back',
    sql.includes('clock_timestamp()') && /greatest\(coalesce\(last_transaction_date/.test(sql));
  check('nobody signed in can call the function or write entries directly',
    /revoke all on function public\.khata_add_entry\([^)]*\) from public, anon, authenticated/i.test(sql)
    && /revoke insert, update, delete, truncate on public\.business_khata_entries from anon, authenticated/i.test(sql));
  check('the entries table refuses other shops (row rules on)', /enable row level security/i.test(sql));
}

// ── Counter undo also takes the sale's income out of the books ─────────────
{
  const { recordCounterSale, undoCounterSale } = await import('../src/lib/inventory-stock.js');
  freshShop();
  mockDb.tables.inventory_items.push({ id: 'soap', workspace_id: 'ws1', name: 'Soap', current_stock: 50 });
  const db = createClient('x', 'y');
  const tick = () => new Promise(r => setTimeout(r, 3)); // the stand-in database's ids are time-based
  const sale = await recordCounterSale(db, 'ws1', { clientSaleId: 'c1', items: [{ name: 'Soap', qty: 2 }], totalAmount: 80 });
  await tick();
  const other = await recordCounterSale(db, 'ws1', { clientSaleId: 'c2', items: [{ name: 'Soap', qty: 1 }], totalAmount: 40 });
  check('(each counter sale wrote one income line)', mockDb.tables.business_ledger.length === 2);
  const u = await undoCounterSale(db, 'ws1', sale.sale.id);
  check('undoing a counter sale removes its income line, and only its own', u.ok && mockDb.tables.business_ledger.length === 1
    && Number(mockDb.tables.business_ledger[0].amount) === 40, JSON.stringify(mockDb.tables.business_ledger));
  const again = await undoCounterSale(db, 'ws1', sale.sale.id);
  check('undoing again is safe', again.ok && mockDb.tables.business_ledger.length === 1);
  await tick();
  const sale3 = await recordCounterSale(db, 'ws1', { clientSaleId: 'c3', items: [{ name: 'Soap', qty: 1 }], totalAmount: 40 });
  mockDb.failQueries.add('business_ledger');
  const u3 = await undoCounterSale(db, 'ws1', sale3.sale.id);
  mockDb.failQueries.clear();
  check('if the income line cannot be removed, undo says it is unfinished (so the "Finish undo" bar retries)',
    u3.ok === false && u3.error === 'ledger_not_reversed' && u3.cancelled === true, JSON.stringify(u3));
  const undoSrc = fs.readFileSync('src/app/api/business/counter/undo/route.js', 'utf8');
  check('...which the undo route answers with 500, so the counter keeps it on "Finish undo"', undoSrc.includes("result.error === 'ledger_not_reversed') ? 500"));
  const u4 = await undoCounterSale(db, 'ws1', sale3.sale.id);
  check('...and the retry finishes it', u4.ok && mockDb.tables.business_ledger.length === 1, JSON.stringify(mockDb.tables.business_ledger));
  check('(stock is back for both undone sales)', mockDb.tables.inventory_items[0].current_stock === 49, `${mockDb.tables.inventory_items[0].current_stock}`);
}

// ── The screen ──────────────────────────────────────────────────────────────
{
  const page = fs.readFileSync('src/app/b/customers/page.jsx', 'utf8');
  const panel = fs.readFileSync('src/components/biz/KhataPanel.jsx', 'utf8');
  check('the customer screen shows the khata panel', page.includes('<KhataPanel customerId={c.id}'));
  check('the screen shows an advance as an advance, not "all paid"', page.includes("t('advance')"));
  check('the panel saves through the server with the phone\'s own entry id', panel.includes("fetch('/api/business/khata'")
    && panel.includes('client_entry_id: pendingRef.current.id'));
  check('the same entry sent again (retry, or Cancel and the same amount) keeps its id; a different one gets a new id',
    panel.includes('if (!p || p.kind !== kind || p.amount !== value) pendingRef.current = { id: newEntryId(), kind, amount: value };')
    && !/function open\([^)]*\)\s*\{[^}]*newEntryId/.test(panel));
  check('the khata loads once per customer, whatever the page passes (no reload loop)',
    panel.includes('}, [customerId, accessToken, t]);') && panel.includes('onChangeRef.current = onChange'));
  check('the customer list is left as it is when nothing changed (no redraw loop)',
    page.includes("KHATA_FIELDS.every(k => String(prev[i][k] ?? '') === String(fresh[k] ?? ''))) return prev;"));
  check('the entry buttons are hidden while loading or after a failed load', panel.includes('!kind && !state.error && !state.loading'));
  check('the panel tells the shopkeeper when saving failed or is not allowed',
    panel.includes("t('saveFailed')") && panel.includes("t('notAllowed')") && panel.includes("t('notReady')"));
}

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
