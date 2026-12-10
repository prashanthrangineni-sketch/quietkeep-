// GET /.well-known/assetlinks.json — lets Android open
// https://quietkeep.com/emergency in the QuietKeep app (the SOS screen).
// See src/lib/asset-links.js. Public by design: Android reads it with no
// sign-in, and it holds only the app's public signing-key fingerprints.
import { assetLinks } from '../../../lib/asset-links.js';

export const dynamic = 'force-dynamic';

export async function GET() {
  const body = assetLinks(process.env.ANDROID_APP_CERT_SHA256);
  if (!body) {
    return new Response(JSON.stringify({ error: 'not_configured' }), {
      status: 404,
      headers: { 'content-type': 'application/json' },
    });
  }
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'content-type': 'application/json', 'cache-control': 'public, max-age=3600' },
  });
}
