import { NextRequest, NextResponse } from 'next/server';
import { revalidatePath, revalidateTag } from 'next/cache';
import { invalidateServerCatalogCache } from '@/lib/serverCatalog';

/**
 * On-demand cache invalidation webhook for the ERP backend.
 * Call POST /api/revalidate with header `x-api-key: <REVALIDATE_SECRET or IMS_API_KEY>`
 * whenever products, prices, or stock change in ERP.
 */
export async function POST(request: NextRequest) {
  const expectedSecret = (
    process.env.REVALIDATE_SECRET ||
    process.env.IMS_API_KEY ||
    process.env.NEXT_PUBLIC_IMS_API_KEY ||
    ''
  ).trim();

  if (!expectedSecret) {
    return NextResponse.json({ success: false, error: 'Revalidation secret not configured' }, { status: 500 });
  }

  const providedSecret = (
    request.headers.get('x-revalidate-secret') ||
    request.headers.get('x-api-key') ||
    request.headers.get('authorization')?.replace(/^Bearer\s+/i, '') ||
    ''
  ).trim();

  if (providedSecret !== expectedSecret) {
    return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
  }

  await invalidateServerCatalogCache();
  revalidateTag('catalog', { expire: 0 });
  revalidateTag('categories', { expire: 0 });
  revalidatePath('/');
  revalidatePath('/products');
  revalidatePath('/category/[slug]', 'page');
  revalidatePath('/products/[slug]', 'page');
  revalidatePath('/sitemap.xml');

  return NextResponse.json(
    { success: true, revalidatedAt: new Date().toISOString() },
    { status: 200, headers: { 'Cache-Control': 'no-store' } }
  );
}
