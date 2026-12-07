'use client';
// src/components/biz/BizLangRoot.jsx
// Wraps every /b screen: marks the language for screen readers and makes sure
// Telugu and Hindi letters have a font to be drawn in. `display: contents`
// means it adds no box of its own, so no layout changes.
import { useBizLang } from '@/lib/hooks/useBizLang';
import { BIZ_FONT_STACK } from '@/lib/biz-lang';

export default function BizLangRoot({ children }) {
  const { lang } = useBizLang();
  return (
    <div lang={lang} data-biz-lang={lang} style={{ display: 'contents', fontFamily: lang === 'en' ? undefined : BIZ_FONT_STACK }}>
      {children}
    </div>
  );
}
