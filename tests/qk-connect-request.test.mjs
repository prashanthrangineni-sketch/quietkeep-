// tests/qk-connect-request.test.mjs — Find & Connect always said "User not found".
// The request route read the other person's profile as the requester, which the privacy rules
// block (and profiles has no email column). It now asks the database function
// find_connect_user (exact email/@handle -> account id only) and uses that ACCOUNT id.
import { register } from 'node:module';
import fs from 'node:fs';
register('./loader.mjs', import.meta.url);
process.env.NEXT_PUBLIC_SUPABASE_URL = 'http://localhost:54321';
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'anon_test';

const { mockDb } = await import('./mock-supabase.mjs');
const { POST } = await import('../src/app/api/qk-connect/request/route.js');
const { connectTarget, connectPayloadFromQuery, findConnectUser } = await import('../src/lib/qk-connect-lookup.js');

let pass = 0, fail = 0;
const check = (n, ok, d = '') => { if (ok) { console.log(`PASS  ${n}`); pass++; } else { console.error(`FAIL  ${n} ${d}`); fail++; } };

// Pure helpers.
check('email trimmed + lower-cased', connectTarget({ receiver_email: '  Ravi@Example.COM ' })?.email === 'ravi@example.com');
check('bad email refused', connectTarget({ receiver_email: 'ravi@' }) === null);
check('@handle stripped', connectTarget({ receiver_handle: '@Ravi_K' })?.handle === 'ravi_k');
check('handle with space refused', connectTarget({ receiver_handle: 'ravi k' }) === null);
check('nothing -> null', connectTarget({}) === null);
check('box: email', connectPayloadFromQuery('ravi@example.com')?.receiver_email === 'ravi@example.com');
check('box: @handle', connectPayloadFromQuery('@ravi_k')?.receiver_handle === '@ravi_k');
check('box: plain handle', connectPayloadFromQuery('ravi_k')?.receiver_handle === 'ravi_k');
check('box: empty', connectPayloadFromQuery('   ') === null);

const fake = (res) => ({ rpc: async (name, args) => { fake.last = { name, args }; return res; } });
let r = await findConnectUser(fake({ data: 'acc-2', error: null }), { email: 'a@b.co' });
check('lookup calls find_connect_user with the email only',
  r.id === 'acc-2' && fake.last.name === 'find_connect_user' && fake.last.args.p_email === 'a@b.co' && fake.last.args.p_handle === null);
r = await findConnectUser(fake({ data: null, error: null }), { handle: 'x' });
check('no account -> id null', r.id === null && !r.error);
r = await findConnectUser(fake({ data: null, error: { message: 'boom' } }), { handle: 'x' });
check('lookup failure -> error', !!r.error);

// The route.
function req(body) {
  return new Request('http://localhost/api/qk-connect/request', {
    method: 'POST', headers: { Authorization: 'Bearer t', 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
}
mockDb.reset();
mockDb.mockUser = { id: 'acc-1', email: 'me@example.com' };
// Even with a matching profile row present, the route must not read profiles directly any more.
mockDb.tables.profiles = [{ id: 'profile-row-9', user_id: 'acc-2', qk_handle: 'ravi_k' }];
mockDb.tables.qk_connections = [];
mockDb.rpcHandlers.find_connect_user = ({ p_email, p_handle }) =>
  ({ data: (p_email === 'ravi@example.com' || p_handle === 'ravi_k') ? 'acc-2' : (p_email === 'me@example.com' ? 'acc-1' : null), error: null });

let res = await POST(req({ receiver_email: 'Ravi@Example.com' }));
let body = await res.json();
check('email request -> 201', res.status === 201, `${res.status} ${JSON.stringify(body)}`);
const row = mockDb.tables.qk_connections[0];
check('request points at the ACCOUNT id, not the profile row id', row?.receiver_id === 'acc-2' && row?.requester_id === 'acc-1' && row?.status === 'pending');
check('look-up went through the database function', mockDb.rpcCalls.some((c) => c.fnName === 'find_connect_user'));

mockDb.tables.qk_connections = [];
res = await POST(req({ receiver_handle: '@ravi_k' }));
check('@handle request -> 201', res.status === 201);

res = await POST(req({ receiver_email: 'nobody@example.com' }));
body = await res.json();
check('unknown -> 404 User not found', res.status === 404 && body.error === 'User not found');

res = await POST(req({ receiver_email: 'me@example.com' }));
check('yourself -> 400', res.status === 400);

res = await POST(req({ receiver_email: 'not-an-email@' }));
check('malformed -> 400, no look-up', res.status === 400);

res = await POST(req({}));
check('nothing -> 400', res.status === 400);

mockDb.rpcHandlers.find_connect_user = () => ({ data: null, error: { message: 'down' } });
res = await POST(req({ receiver_email: 'ravi@example.com' }));
check('look-up failure -> 500', res.status === 500);

const src = fs.readFileSync('src/app/api/qk-connect/request/route.js', 'utf8');
check('route no longer reads profiles directly', !/from\('profiles'\)/.test(src));
const page = fs.readFileSync('src/app/messages/new/page.jsx', 'utf8');
check('page no longer reads other people\'s profiles', !/from\('profiles'\)/.test(page));

const mig = fs.readFileSync('supabase/migrations/20261204130000_connect_lookup.sql', 'utf8');
check('function is security definer with empty search_path', /security definer/.test(mig) && /set search_path = ''/.test(mig));
check('signed-out callers cannot run it', /revoke all on function public\.find_connect_user\(text, text\) from anon/.test(mig));

// Fingerprint-lock save names its row (it failed with "duplicate key" for anyone with a settings row).
const bio = fs.readFileSync('src/lib/biometricLock.ts', 'utf8');
check('biometric save upserts on user_id', /onConflict: 'user_id'/.test(bio));

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
