import { NextRequest, NextResponse } from 'next/server';
import { revalidatePath, revalidateTag } from 'next/cache';
import { getErpBaseUrl, invalidateServerCatalogCache } from '@/lib/serverCatalog';
import { CheckoutPayload } from '@/lib/types';

const CHECKOUT_TIMEOUT_MS = 15000;

export async function POST(request: NextRequest) {
  const apiKey = (process.env.IMS_API_KEY || process.env.NEXT_PUBLIC_IMS_API_KEY || '').trim();
  if (!apiKey) {
    console.error('Checkout API misconfigured: IMS_API_KEY is missing');
    return NextResponse.json(
      { success: false, error: 'Checkout service is temporarily unavailable.' },
      { status: 500 }
    );
  }

  let payload: CheckoutPayload;
  try {
    payload = await request.json();
  } catch {
    return NextResponse.json(
      { success: false, error: 'Invalid checkout request payload.' },
      { status: 400 }
    );
  }

  // Basic server-side payload validation before forwarding to ERP
  if (
    !payload ||
    typeof payload.customerName !== 'string' ||
    !payload.customerName.trim() ||
    typeof payload.customerPhone !== 'string' ||
    payload.customerPhone.replace(/\D/g, '').length < 10 ||
    typeof payload.shippingAddress !== 'string' ||
    !payload.shippingAddress.trim() ||
    !Array.isArray(payload.items) ||
    payload.items.length === 0 ||
    payload.items.some(
      i => !i || typeof i.productId !== 'string' || !Number.isInteger(i.quantity) || i.quantity < 1
    )
  ) {
    return NextResponse.json(
      { success: false, error: 'Please provide valid customer details and cart items.' },
      { status: 400 }
    );
  }

  const idempotencyKey =
    request.headers.get('x-idempotency-key') ||
    `chk_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`;

  try {
    const erpRes = await fetch(`${getErpBaseUrl()}/api/public/checkout`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': apiKey,
        Authorization: `Bearer ${apiKey}`,
        'x-idempotency-key': idempotencyKey,
      },
      body: JSON.stringify(payload),
      cache: 'no-store',
      signal: AbortSignal.timeout(CHECKOUT_TIMEOUT_MS),
    });

    const json = await erpRes.json().catch(() => ({
      success: false,
      error: `ERP server error HTTP ${erpRes.status}`,
    }));

    if (!erpRes.ok || !json.success) {
      return NextResponse.json(
        {
          success: false,
          error: json.error || json.message || `Checkout failed with status ${erpRes.status}`,
        },
        { status: erpRes.status >= 400 ? erpRes.status : 400 }
      );
    }

    // Immediately invalidate server RAM, Upstash Redis, and Next.js ISR pages/tags
    await invalidateServerCatalogCache();
    revalidateTag('catalog', { expire: 0 });
    revalidatePath('/');
    revalidatePath('/products');
    revalidatePath('/category/[slug]', 'page');

    return NextResponse.json(json, {
      status: 200,
      headers: { 'Cache-Control': 'no-store' },
    });
  } catch (err: any) {
    console.error('POST /api/checkout upstream error:', err);
    const isTimeout = err?.name === 'TimeoutError' || err?.name === 'AbortError';
    return NextResponse.json(
      {
        success: false,
        error: isTimeout
          ? 'Order server took too long to respond. Please check before retrying.'
          : 'Network error while submitting order. Please try again.',
      },
      { status: isTimeout ? 504 : 502 }
    );
  }
}
