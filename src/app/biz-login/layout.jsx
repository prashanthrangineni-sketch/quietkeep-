// Signed-out screen: the SOS button sits on every sign-in step, so help
// never waits for a sign-in (src/components/SignedOutSos.jsx).
import SignedOutSos from '@/components/SignedOutSos';

export default function BizLoginLayout({ children }) {
  return (
    <>
      {children}
      <SignedOutSos />
    </>
  );
}
