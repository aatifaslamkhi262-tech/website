import {
  ProductsApiResponse,
  CategoriesApiResponse,
  CheckoutPayload,
  CheckoutApiResponse,
  ProductQueryParams,
  Category,
  Product,
} from './types';
import { preindexProducts } from './smartSearch';
import {
  getProductEffectivePrice,
  isPriceOnCall,
  slugify,
  getProductSlug,
  optimizeCloudinaryUrl,
  filterAndPaginateProducts,
} from './productUtils';

export {
  getProductEffectivePrice,
  isPriceOnCall,
  slugify,
  getProductSlug,
  optimizeCloudinaryUrl,
};

/**
 * Client-safe Catalog & Checkout API layer.
 * All requests go through same-origin Next.js Route Handlers (/api/*):
 * - No Upstash Redis token in browser bundle
 * - No ERP x-api-key in browser bundle
 * - Zero cross-origin CORS preflight overhead
 */

const LOCAL_STORAGE_KEY = 'pgs_catalog_cache_v4';
const CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutes fresh TTL
const STALE_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours stale-while-revalidate window

let clientCatalogCache: {
  timestamp: number;
  categoriesTimestamp: number;
  products: Product[];
  categories: Category[];
} | null = null;

let catalogInFlight: Promise<Product[]> | null = null;
let categoriesInFlight: Promise<Category[]> | null = null;

function persistCatalogToLocalStorage(cacheObj: NonNullable<typeof clientCatalogCache>) {
  if (typeof window === 'undefined') return;
  const scheduleIdle =
    (window as any).requestIdleCallback || ((cb: () => void) => setTimeout(cb, 120));
  scheduleIdle(() => {
    try {
      localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(cacheObj));
    } catch {
      // ignore storage quota errors
    }
  });
}

function hydrateFromLocalStorage(): typeof clientCatalogCache {
  if (typeof window === 'undefined') return null;
  try {
    const cached = localStorage.getItem(LOCAL_STORAGE_KEY);
    if (!cached) return null;
    const parsed = JSON.parse(cached);
    if (
      parsed &&
      Array.isArray(parsed.products) &&
      parsed.products.length > 0 &&
      Date.now() - (parsed.timestamp || 0) < STALE_TTL_MS
    ) {
      preindexProducts(parsed.products);
      clientCatalogCache = {
        timestamp: parsed.timestamp || 0,
        categoriesTimestamp: parsed.categoriesTimestamp || 0,
        products: parsed.products,
        categories: Array.isArray(parsed.categories) ? parsed.categories : [],
      };
      if (Date.now() - clientCatalogCache.timestamp >= CACHE_TTL_MS) {
        refreshCatalogFromApi().catch(() => {});
      }
      return clientCatalogCache;
    }
  } catch {
    // ignore corrupted storage
  }
  return null;
}

export function isCatalogCacheWarm(): boolean {
  if (clientCatalogCache && clientCatalogCache.products.length > 0) {
    return true;
  }
  return hydrateFromLocalStorage() !== null;
}

export function seedCatalogCache(products: Product[], categories?: Category[]): void {
  if (!Array.isArray(products) || products.length === 0) return;

  if (clientCatalogCache && clientCatalogCache.products.length > products.length) {
    if (categories && categories.length > 0 && clientCatalogCache.categories.length === 0) {
      clientCatalogCache.categories = categories;
      clientCatalogCache.categoriesTimestamp = Date.now();
    }
    return;
  }

  preindexProducts(products);
  const now = Date.now();
  clientCatalogCache = {
    timestamp: now,
    categoriesTimestamp:
      categories && categories.length > 0
        ? now
        : clientCatalogCache?.categoriesTimestamp || 0,
    products,
    categories:
      categories && categories.length > 0
        ? categories
        : clientCatalogCache?.categories || [],
  };

  if (products.length >= 50) {
    persistCatalogToLocalStorage(clientCatalogCache);
  }
}

export function warmCatalogCache(): void {
  if (
    clientCatalogCache &&
    clientCatalogCache.products.length >= 50 &&
    Date.now() - clientCatalogCache.timestamp < CACHE_TTL_MS
  ) {
    return;
  }
  ensureCatalogCache().catch(() => {});
}

async function refreshCatalogFromApi(): Promise<Product[]> {
  if (catalogInFlight) return catalogInFlight;

  catalogInFlight = (async () => {
    try {
      const res = await fetch('/api/catalog', {
        headers: { Accept: 'application/json' },
      });
      if (!res.ok) return clientCatalogCache?.products || [];

      const json: { success: boolean; data: Product[] } = await res.json();
      if (json.success && Array.isArray(json.data) && json.data.length > 0) {
        preindexProducts(json.data);
        clientCatalogCache = {
          timestamp: Date.now(),
          categoriesTimestamp: clientCatalogCache?.categoriesTimestamp || 0,
          products: json.data,
          categories: clientCatalogCache?.categories || [],
        };
        persistCatalogToLocalStorage(clientCatalogCache);
        return json.data;
      }
      return clientCatalogCache?.products || [];
    } catch {
      return clientCatalogCache?.products || [];
    } finally {
      catalogInFlight = null;
    }
  })();

  return catalogInFlight;
}

async function ensureCatalogCache(): Promise<Product[]> {
  const now = Date.now();

  // 1. Fresh/Stale RAM hit
  if (clientCatalogCache && clientCatalogCache.products.length > 0) {
    if (now - clientCatalogCache.timestamp >= CACHE_TTL_MS) {
      refreshCatalogFromApi().catch(() => {});
    }
    return clientCatalogCache.products;
  }

  // 2. localStorage hit (instant 0ms return + background refresh if stale)
  const hydrated = hydrateFromLocalStorage();
  if (hydrated) {
    return hydrated.products;
  }

  // 3. Cold fetch from same-origin /api/catalog
  return refreshCatalogFromApi();
}

export async function fetchCategories(): Promise<Category[]> {
  const now = Date.now();
  if (
    clientCatalogCache &&
    clientCatalogCache.categories.length > 0 &&
    now - clientCatalogCache.categoriesTimestamp < CACHE_TTL_MS * 2
  ) {
    return clientCatalogCache.categories;
  }

  if (typeof window !== 'undefined' && !clientCatalogCache) {
    const hydrated = hydrateFromLocalStorage();
    if (
      hydrated &&
      hydrated.categories.length > 0 &&
      now - hydrated.categoriesTimestamp < CACHE_TTL_MS * 2
    ) {
      return hydrated.categories;
    }
  }

  if (categoriesInFlight) return categoriesInFlight;

  categoriesInFlight = (async () => {
    try {
      const res = await fetch('/api/categories', {
        headers: { Accept: 'application/json' },
      });
      if (!res.ok) return clientCatalogCache?.categories || [];

      const json: CategoriesApiResponse = await res.json();
      if (json.success && Array.isArray(json.data)) {
        if (clientCatalogCache) {
          clientCatalogCache.categories = json.data;
          clientCatalogCache.categoriesTimestamp = Date.now();
          persistCatalogToLocalStorage(clientCatalogCache);
        } else {
          clientCatalogCache = {
            timestamp: 0,
            categoriesTimestamp: Date.now(),
            products: [],
            categories: json.data,
          };
        }
        return json.data;
      }
      return clientCatalogCache?.categories || [];
    } catch {
      return clientCatalogCache?.categories || [];
    } finally {
      categoriesInFlight = null;
    }
  })();

  return categoriesInFlight;
}

export async function fetchProducts(params: ProductQueryParams = {}): Promise<ProductsApiResponse> {
  const catalog = await ensureCatalogCache();

  if (catalog && catalog.length > 0) {
    return filterAndPaginateProducts(catalog, params);
  }

  return {
    success: false,
    data: [],
    pagination: { total: 0, page: 1, limit: params.limit || 24, totalPages: 1 },
  };
}

export async function submitCheckout(
  payload: CheckoutPayload,
  idempotencyKey?: string
): Promise<CheckoutApiResponse> {
  const key = idempotencyKey || `chk_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`;

  const res = await fetch('/api/checkout', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-idempotency-key': key,
    },
    body: JSON.stringify(payload),
  });

  const json: CheckoutApiResponse = await res.json().catch(() => ({
    success: false,
    error: `Server error HTTP ${res.status}`,
  } as any));

  if (!res.ok || !json.success) {
    throw new Error((json as any).error || json.message || `Checkout failed with status ${res.status}`);
  }

  // Clear client RAM & localStorage so updated stock reflects immediately
  clientCatalogCache = null;
  if (typeof window !== 'undefined') {
    try {
      localStorage.removeItem(LOCAL_STORAGE_KEY);
      localStorage.removeItem('pgs_catalog_cache_v3');
    } catch {
      // ignore
    }
  }

  return json;
}
