// src/lib/biz-roles.js
// One list of QuietKeep Business access roles, and what each may do.
//
// BUG FOUND 10 Dec 2026: staff could be refused on every Business screen.
//   check_biz_permission() gives a non-owner access only through a
//   biz_role_templates row for THEIR shop. Nothing ever wrote those rows, so
//   only 1 of 5 live shops had them, and the invite page offered roles
//   ('supervisor', 'accountant') that no template carried at all.
//
// The fix keeps the shop's own template when it has one, and otherwise uses
// these defaults. The same table lives in the database function
// biz_default_role_permissions() (migration 20261210110000); a test checks
// that the two match, so they cannot drift apart.
//
// The values are a copy of the templates the one configured live shop uses.

const R = (view, create, edit, del, extra = {}) =>
  ({ view, create, edit, delete: del, ...extra });

export const DEFAULT_ROLE_PERMISSIONS = Object.freeze({
  owner: {
    team:      R(true, true, true, true),
    ledger:    R(true, true, true, true, { export: true, approve: true }),
    billing:   R(true, true, true, true, { export: true, approve: true }),
    payroll:   { view: true, create: true, edit: true, approve: true },
    reports:   { view: true, export: true },
    settings:  { view: true, edit: true },
    inventory: R(true, true, true, true),
  },
  manager: {
    team:      R(true, false, true, false),
    ledger:    R(true, true, true, false, { export: true, approve: true }),
    billing:   R(true, true, true, false, { export: false, approve: false }),
    payroll:   { view: true, create: false, edit: false, approve: false },
    reports:   { view: true, export: true },
    settings:  { view: true, edit: false },
    inventory: R(true, true, true, false),
  },
  accounts: {
    team:      R(false, false, false, false),
    ledger:    R(true, true, true, false, { export: true, approve: false }),
    billing:   R(true, true, true, false, { export: true, approve: false }),
    payroll:   { view: true, create: false, edit: false, approve: false },
    reports:   { view: true, export: true },
    settings:  { view: false, edit: false },
    inventory: R(true, false, false, false),
  },
  staff: {
    team:      R(false, false, false, false),
    ledger:    R(false, true, false, false, { export: false, approve: false }),
    billing:   R(false, true, false, false, { export: false, approve: false }),
    payroll:   { view: false, create: false, edit: false, approve: false },
    reports:   { view: false, export: false },
    settings:  { view: false, edit: false },
    inventory: R(true, false, true, false),
  },
  viewer: {
    team:      R(false, false, false, false),
    ledger:    R(true, false, false, false, { export: false, approve: false }),
    billing:   R(true, false, false, false, { export: false, approve: false }),
    payroll:   { view: false, create: false, edit: false, approve: false },
    reports:   { view: true, export: false },
    settings:  { view: false, edit: false },
    inventory: R(true, false, false, false),
  },
});

// Roles an owner or manager may give when inviting someone. 'owner' is never
// one of them: a shop has exactly one owner, set when it is created.
export const INVITABLE_ROLES = Object.freeze(['staff', 'manager', 'accounts', 'viewer']);

// Names older screens used. They map to the nearest real role, never upward.
const ALIASES = Object.freeze({ accountant: 'accounts', supervisor: 'staff', employee: 'staff' });

// Returns a role that has defaults, or null for anything unknown.
export function normalizeAccessRole(role) {
  const r = String(role || '').trim().toLowerCase();
  if (!r) return null;
  if (DEFAULT_ROLE_PERMISSIONS[r]) return r;
  return ALIASES[r] || null;
}

// For an invite: a role that may be given, or null (the caller refuses it).
export function invitableRole(role) {
  if (role === undefined || role === null || role === '') return 'staff';
  const r = normalizeAccessRole(role);
  return r && INVITABLE_ROLES.includes(r) ? r : null;
}

// The defaults for a role; an empty object (nothing allowed) for unknown roles.
export function defaultPermissionsFor(role) {
  const r = normalizeAccessRole(role);
  return r ? DEFAULT_ROLE_PERMISSIONS[r] : {};
}
