'use client';
// src/components/biz/BizLanguageSettings.jsx
// ─────────────────────────────────────────────────────────────────────────────
// The two language choices of QuietKeep Business, shown in shop set-up and in
// More (settings):
//
//   1. App language            English / తెలుగు / हिन्दी, for the person using
//                              the app. Changes the screen at once and is
//                              remembered on their account.
//   2. Customer languages      which of the three the shop's CUSTOMERS see on
//                              the shop page, and which one bills and messages
//                              are written in. Owner only.
//
// Part 2 needs the customer_languages column (see the migration in
// supabase/migrations). Until that database step is applied this part is not
// drawn at all and customers simply see English, exactly as before.
// ─────────────────────────────────────────────────────────────────────────────

import { useState } from 'react';
import { useBizLang } from '@/lib/hooks/useBizLang';
import { useAuth } from '@/lib/context/auth';
import {
  BIZ_LANGS, BIZ_LANG_NAMES, normalizeCustomerLangs, toggleCustomerLang, setBillLang, saveCustomerLangsViaServer,
} from '@/lib/biz-lang';

const G = '#10b981';

function Chip({ on, onClick, children, disabled, testId }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-pressed={on}
      data-testid={testId}
      style={{
        padding: '9px 14px', borderRadius: 999, fontSize: 14, fontWeight: 700, lineHeight: 1.3,
        border: `1.5px solid ${on ? G : 'var(--border)'}`,
        background: on ? 'rgba(16,185,129,0.12)' : 'var(--surface)',
        color: on ? G : 'var(--text)',
        cursor: disabled ? 'not-allowed' : 'pointer', fontFamily: 'inherit', minHeight: 40,
      }}
    >
      {on ? '✓ ' : ''}{children}
    </button>
  );
}

export default function BizLanguageSettings({
  workspaceId = null,        // null while the shop is being created
  customerLangs = ['en'],
  customerLangsAvailable = false,
  canEditCustomer = false,
  onCustomerLangs,           // (list) => void
}) {
  const { lang, t, setLang } = useBizLang('common');
  const { accessToken } = useAuth();
  const [note, setNote] = useState(null);     // { kind, text }
  const [busy, setBusy] = useState(false);
  const list = normalizeCustomerLangs(customerLangs);

  const applyCustomer = async (next) => {
    if (busy) return;
    const before = list;
    onCustomerLangs?.(next);
    setNote(null);
    if (!workspaceId) return;                 // new shop: saved with the shop itself
    setBusy(true);
    const res = await saveCustomerLangsViaServer(accessToken, next);
    setBusy(false);
    if (res.ok) {
      setNote({ kind: 'ok', text: t('customerLangsSaved') });
    } else {
      onCustomerLangs?.(before);
      setNote({ kind: 'error', text: res.missingColumn ? t('customerLangsNotYet') : t('failed') });
    }
  };

  const label = { fontSize: 13, fontWeight: 800, color: 'var(--text)', marginBottom: 2 };
  const hint = { fontSize: 12, color: 'var(--text-subtle)', lineHeight: 1.5, marginBottom: 10 };
  const row = { display: 'flex', flexWrap: 'wrap', gap: 8 };

  return (
    <div
      data-testid="biz-language-settings"
      style={{ background: 'var(--surface)', border: '1.5px solid var(--border)', borderRadius: 14, padding: 16 }}
    >
      <div style={label}>🌐 {t('appLanguage')}</div>
      <div style={hint}>{t('appLanguageHint')}</div>
      <div style={row}>
        {BIZ_LANGS.map((l) => (
          <Chip key={l} on={lang === l} onClick={() => setLang(l)} testId={`app-lang-${l}`}>
            <span lang={l}>{BIZ_LANG_NAMES[l]}</span>
          </Chip>
        ))}
      </div>

      {customerLangsAvailable && canEditCustomer && (
        <div style={{ marginTop: 18, paddingTop: 16, borderTop: '1px solid var(--border)' }}>
          <div style={label}>🧑‍🤝‍🧑 {t('customerLanguages')}</div>
          <div style={hint}>{t('customerLanguagesHint')}</div>
          <div style={row}>
            {BIZ_LANGS.map((l) => (
              <Chip
                key={l}
                on={list.includes(l)}
                disabled={busy}
                onClick={() => applyCustomer(toggleCustomerLang(list, l))}
                testId={`customer-lang-${l}`}
              >
                <span lang={l}>{BIZ_LANG_NAMES[l]}</span>
              </Chip>
            ))}
          </div>

          {list.length > 1 && (
            <>
              <div style={{ ...label, marginTop: 14, fontSize: 12 }}>{t('billLanguage')}</div>
              <div style={{ ...row, marginTop: 6 }}>
                {list.map((l) => (
                  <Chip
                    key={l}
                    on={list[0] === l}
                    disabled={busy}
                    onClick={() => applyCustomer(setBillLang(list, l))}
                    testId={`bill-lang-${l}`}
                  >
                    <span lang={l}>{BIZ_LANG_NAMES[l]}</span>
                  </Chip>
                ))}
              </div>
            </>
          )}

          {note && (
            <div style={{ marginTop: 10, fontSize: 12, lineHeight: 1.5, color: note.kind === 'ok' ? G : '#ef4444' }}>
              {note.text}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
