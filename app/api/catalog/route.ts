import { NextResponse } from 'next/server';
import { getServerCatalog } from '@/lib/serverCatalog';
import { toSlimCatalogProduct } from '@/lib/productUtils';

export async function GET() {
  try {
    const catalog = await getServerCatalog();
    const slimCatalog = catalog.map(toSlimCatalogProduct);

    return NextResponse.json(
      { success: true, data: slimCatalog },
      {
        status: 200,
        headers: {
          'Cache-Control': 'public, max-age=60, s-maxage=300, stale-while-revalidate=600',
        },
      }
    );
  } catch (err) {
    console.error('GET /api/catalog failed:', err);
    return NextResponse.json(
      { success: false, data: [] },
      { status: 502, headers: { 'Cache-Control': 'no-store' } }
    );
  }
}
