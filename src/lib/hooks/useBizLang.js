'use client';
// src/lib/hooks/useBizLang.js
// ─────────────────────────────────────────────────────────────────────────────
// The Business app language, for screens.
//
//   const { t, lang, setLang } = useBizLang('counter');
//   <button>{t('charge', { amount })}</button>
//
// One value for the whole app (kept outside React so every screen and the
// navbar change together the moment a language is tapped). The rules for
// which language wins, and how it is remembered, are in src/lib/biz-lang.js.
// ─────────────────────────────────────────────────────────────────────────────

import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import {
  bizT, pickBizLang, readStoredBizLang, storeBizLang, syncBizLang, saveBizLangToAccount,
  normalizeBizLang, BIZ_FONT_URL, BIZ_LANG_SYNC_KEY, readCustomerLangs, billLang,
} from '@/lib/biz-lang';

let current = null;             // null until first read in the browser
let accountChecked = false;   // false, 'checking', or the user id already checked
const listeners = new Set();

function storage() {
  try { return typeof window !== 'undefined' ? window.localStorage : null; } catch { return null; }
}

function readInitial() {
  if (typeof window === 'undefined') return 'en';
  const st = storage();
  let voice = null;
  try { voice = st?.getItem('qk_voice_lang') || null; } catch { }
  return pickBizLang({
    stored: readStoredBizLang(st),
    voice,
    device: typeof navigator !== 'undefined' ? navigator.language : null,
  });
}

function getSnapshot() {
  if (current === null) current = readInitial();
  return current;
}
function getServerSnapshot() { return 'en'; }
function subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); }
function emit() { listeners.forEach((fn) => { try { fn(); } catch { } }); }

/** Load the Telugu / Devanagari font sheet once (same sheets the personal app uses). */
export function ensureBizFont(lang) {
  if (typeof document === 'undefined') return;
  const url = BIZ_FONT_URL[lang];
  if (!url) return;
  const tag = lang === 'te' ? 'te-IN' : 'hi-IN';
  if (document.querySelector(`link[data-lang="${tag}"]`)) return;
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = url;
  link.setAttribute('data-lang', tag);
  document.head.appendChild(link);
}

async function sessionUser() {
  try {
    const { supabase } = await import('@/lib/supabase');
    const { data: { session } } = await supabase.auth.getSession();
    return { supabase, userId: session?.user?.id || null };
  } catch {
    return { supabase: null, userId: null };
  }
}

/** The user tapped a language. Shown at once, remembered on the phone and the account. */
export async function setBizLang(lang) {
  const l = normalizeBizLang(lang);
  if (!l) return;
  current = l;
  storeBizLang(storage(), l, { pending: true });
  ensureBizFont(l);
  emit();
  const { supabase, userId } = await sessionUser();
  if (!userId) return;       // not signed in yet: sent up after sign-in
  const res = await saveBizLangToAccount(supabase, userId, l);
  if (res.ok) { try { storage()?.setItem(BIZ_LANG_SYNC_KEY, 'saved'); } catch { } }
}

// Once per signed-in person: a second person signing in on the same phone
// gets their own saved language, not the first person's.
async function adoptAccountLangOnce() {
  if (accountChecked === 'checking') return;
  const before = accountChecked;
  accountChecked = 'checking';
  const { supabase, userId } = await sessionUser();
  if (!userId || userId === before) { accountChecked = before; return; }
  accountChecked = userId;
  const lang = await syncBizLang({ storage: storage(), client: supabase, userId });
  if (lang && lang !== current) {
    current = lang;
    ensureBizFont(lang);
    emit();
  }
}

export function useBizLang(ns = 'common') {
  const lang = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
  const t = useMemo(() => bizT(lang, ns), [lang, ns]);
  useEffect(() => { ensureBizFont(lang); }, [lang]);
  useEffect(() => { adoptAccountLangOnce(); }, []);
  return { lang, t, setLang: setBizLang };
}

/**
 * The language this shop's bills and customer messages are written in
 * (the first of the shop's customer languages). English until the shop has
 * chosen otherwise, and always English while the database step for customer
 * languages has not been applied.
 */
export function useCustomerLang(workspaceId) {
  const [custLang, setCustLang] = useState('en');
  useEffect(() => {
    let cancelled = false;
    if (!workspaceId) return undefined;
    (async () => {
      try {
        const { supabase } = await import('@/lib/supabase');
        const res = await readCustomerLangs(supabase, workspaceId);
        if (!cancelled) setCustLang(billLang(res.langs));
      } catch { /* stays English */ }
    })();
    return () => { cancelled = true; };
  }, [workspaceId]);
  return custLang;
}
