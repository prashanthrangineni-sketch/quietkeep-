// src/app/b/layout.jsx
// Every QuietKeep Business screen sits inside this: it carries the app
// language (English / Telugu / Hindi) and the fonts for the two scripts.
import BizLangRoot from '@/components/biz/BizLangRoot';
import BizAccessGate from '@/components/biz/BizAccessGate';

// BizAccessGate: free trial, free-period code or paid plan (readiness item 8);
// a friendly upgrade screen when none is on. Nothing is ever deleted.
export default function BizLayout({ children }) {
  return (
    <BizLangRoot>
      <BizAccessGate>{children}</BizAccessGate>
    </BizLangRoot>
  );
}
