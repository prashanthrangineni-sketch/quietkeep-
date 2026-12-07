// src/app/b/layout.jsx
// Every QuietKeep Business screen sits inside this: it carries the app
// language (English / Telugu / Hindi) and the fonts for the two scripts.
import BizLangRoot from '@/components/biz/BizLangRoot';

export default function BizLayout({ children }) {
  return <BizLangRoot>{children}</BizLangRoot>;
}
