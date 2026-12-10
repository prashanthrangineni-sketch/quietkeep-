// tests/mock-supabase.mjs
export const ALLOWED_APPROVAL_STATUSES = ['pending', 'sending', 'approved', 'rejected', 'expired', 'executed'];

export const mockDb = {
  tables: {
    business_workspaces: [],
    business_members: [],
    business_customer_opt_outs: [],
    business_customers: [],
    business_approvals: [],
    business_orders: [],
    business_ledger: [],
    business_invoices: [],
    business_promo_log: [],
    business_dunning_log: [],
    business_activity_log: [],
    whatsapp_sessions: [],
    user_settings: [],
    inventory_items: [],
    stock_movements: [],
    business_sales: [],
    business_closing_checks: [],
  },
  mockUser: { id: 'u1', email: 'owner@example.com' },
  rpcHandlers: {},
  rpcCalls: [],
  failInserts: new Set(),
  failQueries: new Set(),
  reset() {
    for (const k of Object.keys(this.tables)) this.tables[k] = [];
    this.mockUser = { id: 'u1', email: 'owner@example.com' };
    this.failInserts.clear();
    this.rpcHandlers = {};
    this.purchaseFunctionMissing = false;
    this.purchaseFailItems = new Set();
    this.rpcCalls = [];
    this.failQueries.clear();
  }
};

// Rows inserted in the same millisecond still get distinct, increasing
// created_at values, as a real database's clock gives them, so "the newest
// row" is never decided by a tie.
let lastCreatedMs = 0;
function nextCreatedAt() {
  lastCreatedMs = Math.max(Date.now(), lastCreatedMs + 1);
  return new Date(lastCreatedMs).toISOString();
}

function createQueryBuilder(table) {
  let filters = [];
  let isSingle = false;
  let isMaybeSingle = false;
  let countMode = false;
  let headMode = false;
  let insertData = null;
  let updateData = null;
  let isUpsert = false;
  let upsertOpts = {};
  let isDelete = false;
  let orderCol = null;
  let orderAsc = true;
  let limitVal = null;
  let rangeVal = null;

  const builder = {
    select(cols, opts = {}) {
      if (opts.count) countMode = true;
      if (opts.head) headMode = true;
      return builder;
    },
    insert(rows) {
      insertData = Array.isArray(rows) ? rows : [rows];
      isUpsert = false;
      return builder;
    },
    update(patch) {
      updateData = patch;
      return builder;
    },
    upsert(rows, opts = {}) {
      insertData = Array.isArray(rows) ? rows : [rows];
      isUpsert = true;
      upsertOpts = opts;
      return builder;
    },
    delete() {
      isDelete = true;
      return builder;
    },
    // 'details->>nonce' reads a key of a JSON column as text, as PostgREST does.
    eq(col, val) {
      const m = /^(\w+)->>(\w+)$/.exec(col);
      filters.push(m
        ? (r => r[m[1]] != null && r[m[1]][m[2]] != null && String(r[m[1]][m[2]]) === String(val))
        : (r => r[col] === val));
      return builder;
    },
    neq(col, val) { filters.push(r => r[col] !== val); return builder; },
    gte(col, val) { filters.push(r => r[col] !== undefined && r[col] >= val); return builder; },
    lte(col, val) { filters.push(r => r[col] !== undefined && r[col] <= val); return builder; },
    gt(col, val) { filters.push(r => r[col] !== undefined && r[col] > val); return builder; },
    lt(col, val) { filters.push(r => r[col] !== undefined && r[col] < val); return builder; },
    in(col, vals) { filters.push(r => vals.includes(r[col])); return builder; },
    not(col, op, val) {
      if (op === 'is' && val === null) {
        filters.push(r => r[col] != null);
      } else if (op === 'eq') {
        filters.push(r => r[col] !== val);
      } else if (op === 'in') {
        filters.push(r => !val.includes(r[col]));
      } else {
        filters.push(r => r[col] !== val);
      }
      return builder;
    },
    is(col, val) {
      if (val === null) filters.push(r => r[col] == null);
      else filters.push(r => r[col] === val);
      return builder;
    },
    like(col, pattern) {
      filters.push(r => typeof r[col] === 'string' && r[col].includes(String(pattern).replace(/%/g, '')));
      return builder;
    },
    ilike(col, pattern) {
      filters.push(r => typeof r[col] === 'string' && r[col].toLowerCase().includes(String(pattern).replace(/%/g, '').toLowerCase()));
      return builder;
    },
    or(expr) {
      const clauses = String(expr).split(',').map(c => c.trim());
      filters.push(r => {
        return clauses.some(c => {
          const parts = c.split('.');
          if (parts.length >= 3 && parts[1] === 'ilike') {
            const col = parts[0];
            const val = parts.slice(2).join('.').replace(/%/g, '').toLowerCase();
            return typeof r[col] === 'string' && r[col].toLowerCase().includes(val);
          }
          return false;
        });
      });
      return builder;
    },
    order(col, opts = {}) { orderCol = col; orderAsc = opts.ascending !== false; return builder; },
    limit(n) { limitVal = n; return builder; },
    range(from, to) { rangeVal = [from, to]; return builder; },
    single() { isSingle = true; return builder; },
    maybeSingle() { isMaybeSingle = true; return builder; },
    then(resolve, reject) {
      return this.execute().then(resolve, reject);
    },
    async execute() {
      if (mockDb.failQueries.has(table)) {
        return { data: null, error: { message: `Query error on table ${table}`, code: 'PGRST_MOCK_ERR' } };
      }
      if (!mockDb.tables[table]) mockDb.tables[table] = [];
      const tbl = mockDb.tables[table];

      if (insertData) {
        if (table === 'business_approvals') {
          for (const row of insertData) {
            if (row.status !== undefined && !ALLOWED_APPROVAL_STATUSES.includes(row.status)) {
              return {
                data: null,
                error: {
                  message: 'new row for relation "business_approvals" violates check constraint "business_approvals_status_check"',
                  code: '23514'
                }
              };
            }
          }
        }
        if (mockDb.failInserts.has(table)) {
          return { data: null, error: { message: `RLS error: no INSERT policy on ${table}` } };
        }
        // Like PostgREST: an upsert with no onConflict matches on the primary key.
        if (isUpsert && (upsertOpts.onConflict || insertData.every(r => r.id))) {
          const conflictKeys = (upsertOpts.onConflict || 'id').split(',').map(s => s.trim());
          const results = [];
          for (const row of insertData) {
            const existingIdx = tbl.findIndex(r => conflictKeys.every(k => r[k] === row[k]));
            if (existingIdx >= 0) {
              Object.assign(tbl[existingIdx], row);
              results.push(tbl[existingIdx]);
            } else {
              const created = {
                id: row.id || `gen_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
                created_at: nextCreatedAt(),
                ...row
              };
              tbl.push(created);
              results.push(created);
            }
          }
          return { data: isSingle ? results[0] : results, error: null };
        } else {
          // Like Postgres: an explicitly given id that is already taken is
          // refused with a duplicate-key error (generated ids are not checked,
          // since the mock can hand out the same one within a millisecond).
          const taken = insertData.find(row => row.id && tbl.some(r => r.id === row.id));
          if (taken) {
            return { data: null, error: { code: '23505', message: `duplicate key value violates unique constraint "${table}_pkey"` } };
          }
          const created = insertData.map((row, idx) => ({
            id: row.id || `gen_${Date.now()}_${idx}`,
            created_at: nextCreatedAt(),
            ...row
          }));
          tbl.push(...created);
          const ret = isSingle ? created[0] : created;
          return { data: ret, error: null };
        }
      }

      if (updateData) {
        if (table === 'business_approvals' && updateData.status !== undefined) {
          if (!ALLOWED_APPROVAL_STATUSES.includes(updateData.status)) {
            return {
              data: null,
              error: {
                message: 'new row for relation "business_approvals" violates check constraint "business_approvals_status_check"',
                code: '23514'
              }
            };
          }
        }
        let matched = tbl.filter(r => filters.every(f => f(r)));
        matched.forEach(r => Object.assign(r, updateData));
        // .update().select().maybeSingle() / .single() gives one row, as PostgREST does.
        if (isMaybeSingle) return { data: matched[0] || null, error: null };
        if (isSingle) return matched.length ? { data: matched[0], error: null } : { data: null, error: { code: 'PGRST116', message: 'Row not found' } };
        return { data: matched, error: null };
      }

      if (isDelete) {
        const remaining = tbl.filter(r => !filters.every(f => f(r)));
        mockDb.tables[table] = remaining;
        return { data: null, error: null };
      }

      // SELECT
      let rows = tbl.filter(r => filters.every(f => f(r)));
      if (orderCol) {
        rows.sort((a, b) => {
          if (a[orderCol] < b[orderCol]) return orderAsc ? -1 : 1;
          if (a[orderCol] > b[orderCol]) return orderAsc ? 1 : -1;
          return 0;
        });
      }
      if (rangeVal !== null) {
        rows = rows.slice(rangeVal[0], rangeVal[1] + 1);
      }
      if (limitVal !== null) {
        rows = rows.slice(0, limitVal);
      }
      const count = rows.length;
      if (headMode) {
        return { data: null, error: null, count };
      }
      if (isSingle) {
        if (rows.length === 0) return { data: null, error: { code: 'PGRST116', message: 'Row not found' }, count };
        return { data: rows[0], error: null, count };
      }
      if (isMaybeSingle) {
        if (rows.length > 1) {
          return { data: null, error: { code: 'PGRST116', message: 'Results contain 2 rows' }, count };
        }
        return { data: rows[0] || null, error: null, count };
      }
      return { data: rows, error: null, count };
    }
  };
  return builder;
}

export function createClient(url, key) {
  return {
    from(table) {
      return createQueryBuilder(table);
    },
    rpc(fnName, args) {
      // A test can answer any function itself: mockDb.rpcHandlers[name] = (args) => ({ data, error }).
      if (mockDb.rpcHandlers && typeof mockDb.rpcHandlers[fnName] === 'function') {
        mockDb.rpcCalls.push({ fnName, args });
        return Promise.resolve(mockDb.rpcHandlers[fnName](args));
      }
      if (fnName === 'purchase_add_stock') {
        // Same as the SQL function (migration 20261210150000): the record and
        // the stock change happen together, and a repeated record id adds nothing.
        if (mockDb.purchaseFunctionMissing) {
          return Promise.resolve({ data: null, error: { code: 'PGRST202', message: 'Could not find the function public.purchase_add_stock' } });
        }
        mockDb.rpcCalls.push({ fnName, args });
        if (mockDb.purchaseFailItems && mockDb.purchaseFailItems.has(args.p_item_id)) {
          return Promise.resolve({ data: null, error: { message: 'connection lost' } });   // nothing written, as in a failed transaction
        }
        const T = mockDb.tables;
        T.stock_movements = T.stock_movements || [];
        const prev = T.stock_movements.find((m) => m.id === args.p_id);
        if (prev) return Promise.resolve({ data: { status: 'already', balance: prev.balance_after }, error: null });
        if (!(Number(args.p_quantity) > 0)) return Promise.resolve({ data: null, error: { code: '22023', message: 'quantity must be more than 0' } });
        const item = (T.inventory_items || []).find((i) => i.id === args.p_item_id && i.workspace_id === args.p_workspace_id);
        if (!item) return Promise.resolve({ data: null, error: { code: 'P0002', message: 'item not found' } });
        item.current_stock = Number(item.current_stock || 0) + Number(args.p_quantity);
        if (args.p_unit_cost !== null && args.p_unit_cost !== undefined) item.purchase_price = args.p_unit_cost;
        T.stock_movements.push({ id: args.p_id, workspace_id: args.p_workspace_id, item_id: args.p_item_id, change: Number(args.p_quantity),
          balance_after: item.current_stock, reason: 'purchase', reference_id: args.p_reference_id, created_at: new Date().toISOString() });
        return Promise.resolve({ data: { status: 'added', balance: item.current_stock }, error: null });
      }
      if (fnName === 'check_biz_permission') {
        return Promise.resolve({ data: true, error: null });
      }
      return Promise.resolve({ data: null, error: null });
    },
    auth: {
      async getUser() {
        return { data: { user: mockDb.mockUser }, error: null };
      }
    }
  };
}

export async function createSupabaseServerClient() {
  return createClient('mock', 'mock');
}