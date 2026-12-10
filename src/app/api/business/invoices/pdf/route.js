// src/app/api/business/invoices/pdf/route.js
// SPRINT 1 FIX: Use service role (svc) for the final pdf_url write-back.
//
// BEFORE: Step 8 (business_invoices.update pdf_url/pdf_path) used anon Bearer sb client.
//         auth.uid()=NULL in RLS -> update silently failed.
//         Result: PDF generated and uploaded to storage successfully, but url never
//         written back to invoice row. Link existed once in the response but was never
//         persisted. Next load: no PDF url on the invoice.
//
// AFTER: Step 8 uses svc (already created for storage operations). One client for all writes.
//        All other logic unchanged — storage upload, URL generation, HTML builder preserved exactly.

export const dynamic = 'force-dynamic';
import { createClient } from '@supabase/supabase-js';
import { NextResponse } from 'next/server';
import { buildInvoiceHTML } from '@/lib/biz-bill';
import { readCustomerLangs, billLang } from '@/lib/biz-lang';

function authSB(token) {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
    { global: { headers: { Authorization: 'Bearer ' + token } } }
  );
}

function serviceSB() {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL,
    process.env.SUPABASE_SERVICE_ROLE_KEY
  );
}

// The bill is built in src/lib/biz-bill.js, shared with the print window on
// the Bills screen, in the shop's customer language (English / Telugu / Hindi).

export async function POST(req) {
  try {
    const token = (req.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '').trim();
    if (!token) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

    const sb = authSB(token);
    const { data: { user }, error: authErr } = await sb.auth.getUser();
    if (authErr || !user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

    let invoice_id;
    try { ({ invoice_id } = await req.json()); } catch {
      return NextResponse.json({ error: 'invoice_id required' }, { status: 400 });
    }
    if (!invoice_id) return NextResponse.json({ error: 'invoice_id required' }, { status: 400 });

    // Read invoice — anon Bearer SELECT is safe (RLS SELECT uses user_id column).
    const { data: inv, error: invErr } = await sb
      .from('business_invoices').select('*').eq('id', invoice_id).single();
    if (invErr || !inv) return NextResponse.json({ error: 'Invoice not found' }, { status: 404 });

    const { data: ws } = await sb
      .from('business_workspaces')
      .select('*')  // '*' so a database without a newer column still answers
      .eq('id', inv.workspace_id).maybeSingle();

    // Asked for separately: on a database without the customer-languages
    // column yet this simply answers English, and the bill is still made.
    const { langs } = await readCustomerLangs(sb, inv.workspace_id);
    const html      = buildInvoiceHTML(inv, ws, billLang(langs));
    const htmlBytes = new TextEncoder().encode(html);
    const storagePath = 'invoices/' + inv.workspace_id + '/' + invoice_id + '.html';

    // Service role for all storage operations and the write-back.
    const svc = serviceSB();

    const { error: uploadErr } = await svc.storage
      .from('documents')
      .upload(storagePath, htmlBytes, { contentType: 'text/html; charset=utf-8', upsert: true });

    if (uploadErr) {
      return NextResponse.json(
        { error: 'Storage upload failed: ' + uploadErr.message },
        { status: 500 }
      );
    }

    const { data: signed, error: signErr } = await svc.storage
      .from('documents')
      .createSignedUrl(storagePath, 60 * 60 * 24 * 365);

    if (signErr || !signed?.signedUrl) {
      return NextResponse.json({ error: 'Could not generate signed URL' }, { status: 500 });
    }

    // SPRINT 1 FIX: Use svc (service role) for write-back, not anon sb.
    // Previously this write silently failed RLS -> pdf_url never persisted on invoice row.
    await svc.from('business_invoices')
      .update({ pdf_url: signed.signedUrl, pdf_path: storagePath })
      .eq('id', invoice_id);

    return NextResponse.json({ pdf_url: signed.signedUrl, path: storagePath });
  } catch (e) {
    console.error('[INVOICES_PDF POST]', e.message);
    return NextResponse.json({ error: 'Internal error' }, { status: 500 });
  }
}
