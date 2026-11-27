import { NextResponse } from 'next/server';
import { getServerCategories } from '@/lib/serverCatalog';

export async function GET() {
  try {
    const categories = await getServerCategories();

    return NextResponse.json(
      { success: true, data: categories },
      {
        status: 200,
        headers: {
          'Cache-Control': 'public, max-age=300, s-maxage=900, stale-while-revalidate=1800',
        },
      }
    );
  } catch (err) {
    console.error('GET /api/categories failed:', err);
    return NextResponse.json(
      { success: false, data: [] },
      { status: 502, headers: { 'Cache-Control': 'no-store' } }
    );
  }
}
