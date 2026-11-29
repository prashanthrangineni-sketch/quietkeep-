// GET /api/nearby/status — tells the app whether "shops near me" is switched on.
// Answers a yes/no only. The switch is NEARBY_SEARCH_ENABLED=true on the server.
import { NextResponse } from 'next/server';
import { isNearbyEnabled } from '@/lib/nearby/search-core';

export const dynamic = 'force-dynamic';

export async function GET() {
  return NextResponse.json({ enabled: isNearbyEnabled() }, { headers: { 'Cache-Control': 'no-store' } });
}
