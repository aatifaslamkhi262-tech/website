import { cache } from 'react';
import { Category, CategoriesApiResponse, Product, ProductQueryParams, ProductsApiResponse } from './types';
import { redisGet, redisSet, redisDel } from './redis';
import { preindexProducts } from './smartSearch';
import { filterAndPaginateProducts, getProductSlug, slugify } from './productUtils';

const ERP_BASE_URL = (
  process.env.IMS_API_URL ||
  process.env.NEXT_PUBLIC_IMS_API_URL ||
  'https://erp.pgsgameshop.online'
).replace(/\/+$/, '');

const ERP_TIMEOUT_MS = 8000;
const PRODUCTS_RAM_TTL_MS = 5 * 60 * 1000; // 5 minutes fresh in Node.js server RAM
const CATEGORIES_RAM_TTL_MS = 10 * 60 * 1000; // 10 minutes fresh in Node.js server RAM

const REDIS_CATALOG_KEY = 'pgs:catalog:v1';
const REDIS_CATEGORIES_KEY = 'pgs:categories:v1';

const EXCLUDED_CATEGORY_IDS = new Set([
  '6ab53bed11becccecde93543',
  '6ac799f43d321e0959cefdce',
]);

// Bounded server-side RAM caches with explicit timestamps (safe for 24/7 Node.js VPS)
let serverProductsCache: { timestamp: number; data: Product[] } | null = null;
let serverCategoriesCache: { timestamp: number; data: Category[] } | null = null;

let productsInFlight: Promise<Product[]> | null = null;
let categoriesInFlight: Promise<Category[]> | null = null;

export function getErpBaseUrl(): string {
  return ERP_BASE_URL;
}

export async function invalidateServerCatalogCache(): Promise<void> {
  serverProductsCache = null;
  serverCategoriesCache = null;
  await Promise.allSettled([
    redisDel(REDIS_CATALOG_KEY),
    redisDel(REDIS_CATEGORIES_KEY),
  ]);
}

async function fetchCategoriesFromErp(): Promise<Category[]> {
  const res = await fetch(`${ERP_BASE_URL}/api/public/categories`, {
    headers: { Accept: 'application/json' },
    next: { revalidate: 600, tags: ['categories'] },
    signal: AbortSignal.timeout(ERP_TIMEOUT_MS),
  });

  if (!res.ok) {
    throw new Error(`ERP Categories API returned HTTP ${res.status}`);
  }

  const json: CategoriesApiResponse = await res.json();
  if (!json.success || !Array.isArray(json.data)) {
    throw new Error('Invalid ERP categories response');
  }

  const cleanCategories = json.data.filter(c => {
    const name = (c.name || '').toUpperCase().trim();
    return !name.includes('REPAIR') && name !== 'OTHER' && !EXCLUDED_CATEGORY_IDS.has(c._id);
  });

  redisSet(REDIS_CATEGORIES_KEY, cleanCategories, 1800).catch(() => {});
  return cleanCategories;
}

async function fetchCatalogFromErp(): Promise<Product[]> {
  const fetchPage = async (pageNum: number) => {
    const res = await fetch(
      `${ERP_BASE_URL}/api/public/products?page=${pageNum}&limit=1000&inStockOnly=true`,
      {
        headers: { Accept: 'application/json' },
        next: { revalidate: 300, tags: ['catalog'] },
        signal: AbortSignal.timeout(ERP_TIMEOUT_MS),
      }
    );
    if (!res.ok) return null;
    return res.json();
  };

  const firstPageRes = await fetchPage(1);
  const allProducts: Product[] = [];

  if (firstPageRes && firstPageRes.success && Array.isArray(firstPageRes.data)) {
    allProducts.push(...firstPageRes.data);

    const totalPages = Math.min(5, Math.max(1, firstPageRes.pagination?.totalPages || 1));
    if (totalPages > 1) {
      const remainingPages = Array.from({ length: totalPages - 1 }, (_, i) => i + 2);
      const results = await Promise.all(remainingPages.map(p => fetchPage(p).catch(() => null)));
      results.forEach(r => {
        if (r && r.success && Array.isArray(r.data)) {
          allProducts.push(...r.data);
        }
      });
    }
  }

  if (allProducts.length === 0) {
    throw new Error('Empty ERP catalog response');
  }

  const uniqueMap = new Map<string, Product>();
  allProducts.forEach(p => uniqueMap.set(p._id, p));
  const unique = Array.from(uniqueMap.values());

  const filteredProducts = unique.filter(p => {
    if (!p.inStock || (p.warehouseStock !== undefined && p.warehouseStock <= 0)) return false;

    if (typeof p.category === 'object' && p.category !== null) {
      const catName = (p.category.name || '').toUpperCase().trim();
      if (catName.includes('REPAIR') || catName === 'OTHER' || EXCLUDED_CATEGORY_IDS.has(p.category._id)) {
        return false;
      }
    } else if (typeof p.category === 'string') {
      const catStr = p.category.toUpperCase().trim();
      if (EXCLUDED_CATEGORY_IDS.has(p.category) || catStr.includes('REPAIR') || catStr === 'OTHER') {
        return false;
      }
    }
    return true;
  });

  filteredProducts.sort((a, b) => {
    if (a.inStock !== b.inStock) {
      return a.inStock ? -1 : 1;
    }
    return (b.warehouseStock || 0) - (a.warehouseStock || 0);
  });

  redisSet(REDIS_CATALOG_KEY, filteredProducts, 900).catch(() => {});
  return filteredProducts;
}

async function loadServerCategories(): Promise<Category[]> {
  const now = Date.now();
  if (
    serverCategoriesCache &&
    serverCategoriesCache.data.length > 0 &&
    now - serverCategoriesCache.timestamp < CATEGORIES_RAM_TTL_MS
  ) {
    return serverCategoriesCache.data;
  }

  if (categoriesInFlight) return categoriesInFlight;

  categoriesInFlight = (async () => {
    try {
      const redisCats = await redisGet<Category[]>(REDIS_CATEGORIES_KEY);
      if (redisCats && Array.isArray(redisCats) && redisCats.length > 0) {
        serverCategoriesCache = { timestamp: Date.now(), data: redisCats };
        return redisCats;
      }

      const freshCats = await fetchCategoriesFromErp();
      if (freshCats.length > 0) {
        serverCategoriesCache = { timestamp: Date.now(), data: freshCats };
        return freshCats;
      }

      return serverCategoriesCache?.data || [];
    } catch (err) {
      console.error('Error loading categories from ERP/Redis:', err);
      return serverCategoriesCache?.data || [];
    } finally {
      categoriesInFlight = null;
    }
  })();

  return categoriesInFlight;
}

async function loadServerCatalog(): Promise<Product[]> {
  const now = Date.now();
  if (
    serverProductsCache &&
    serverProductsCache.data.length > 0 &&
    now - serverProductsCache.timestamp < PRODUCTS_RAM_TTL_MS
  ) {
    return serverProductsCache.data;
  }

  if (productsInFlight) return productsInFlight;

  productsInFlight = (async () => {
    try {
      const redisCatalog = await redisGet<Product[]>(REDIS_CATALOG_KEY);
      if (redisCatalog && Array.isArray(redisCatalog) && redisCatalog.length > 0) {
        preindexProducts(redisCatalog);
        serverProductsCache = { timestamp: Date.now(), data: redisCatalog };
        return redisCatalog;
      }

      const freshProducts = await fetchCatalogFromErp();
      if (freshProducts.length > 0) {
        preindexProducts(freshProducts);
        serverProductsCache = { timestamp: Date.now(), data: freshProducts };
        return freshProducts;
      }

      return serverProductsCache?.data || [];
    } catch (err) {
      console.error('Error loading catalog from ERP/Redis:', err);
      return serverProductsCache?.data || [];
    } finally {
      productsInFlight = null;
    }
  })();

  return productsInFlight;
}

// Per-request deduplication via React cache() (avoids duplicate work between generateMetadata & Page)
export const getServerCategories = cache(loadServerCategories);
export const getServerCatalog = cache(loadServerCatalog);

export async function getServerProducts(params: ProductQueryParams = {}): Promise<ProductsApiResponse> {
  const catalog = await getServerCatalog();
  if (catalog.length === 0) {
    return {
      success: false,
      data: [],
      pagination: { total: 0, page: 1, limit: params.limit || 24, totalPages: 1 },
    };
  }
  return filterAndPaginateProducts(catalog, params);
}

export const getServerProductBySlug = cache(async (slugParam: string): Promise<Product | null> => {
  if (!slugParam) return null;
  const decoded = decodeURIComponent(slugParam).trim();

  const matchId = decoded.match(/([a-f0-9]{24})$/i);
  const targetId = matchId ? matchId[1] : '';

  const products = await getServerCatalog();
  if (!products.length) return null;

  if (targetId) {
    const foundById = products.find(p => p._id === targetId);
    if (foundById) return foundById;
  }

  const foundDirectId = products.find(p => p._id === decoded);
  if (foundDirectId) return foundDirectId;

  const decodedLower = decoded.toLowerCase();
  const foundBySku = products.find(
    p => p.sku && (p.sku.toLowerCase() === decodedLower || slugify(p.sku) === decodedLower)
  );
  if (foundBySku) return foundBySku;

  const targetSlug = slugify(decoded);
  const foundByName = products.find(p => {
    const pSlug = slugify(p.name);
    return (
      pSlug === targetSlug ||
      getProductSlug(p) === decoded ||
      targetSlug.includes(pSlug) ||
      pSlug.includes(targetSlug)
    );
  });

  return foundByName || null;
});
