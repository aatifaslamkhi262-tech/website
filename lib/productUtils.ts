import { Product, ProductQueryParams, ProductsApiResponse } from './types';
import { smartSearchProducts } from './smartSearch';

export function getProductEffectivePrice(product: Product): number {
  if (!product) return 0;
  const minP = product.minSellingPrice || 0;
  const sellP = product.sellingPrice || 0;
  const origP = product.originalPrice || 0;

  if (minP > 0 && (minP < sellP || sellP <= 0)) {
    return minP;
  }
  if (sellP > 0) {
    return sellP;
  }
  if (origP > 0) {
    return origP;
  }
  return 0;
}

export function isPriceOnCall(product: Product): boolean {
  return getProductEffectivePrice(product) <= 0;
}

export function slugify(text: string): string {
  if (!text) return '';
  return text
    .toString()
    .toLowerCase()
    .trim()
    .replace(/\s+/g, '-')
    .replace(/[^\w\-]+/g, '')
    .replace(/\-\-+/g, '-')
    .replace(/^-+/, '')
    .replace(/-+$/, '');
}

export function getProductSlug(product: Product): string {
  if (!product) return '';
  const cleanName = slugify(product.name);
  if (product._id) {
    return `${cleanName}-${product._id}`;
  }
  return cleanName;
}

/**
 * Applies Cloudinary CDN auto-format, auto-quality, and responsive width transformations
 * so images are optimized at Cloudinary edge with zero VPS CPU/RAM usage.
 */
export function optimizeCloudinaryUrl(rawUrl: string, width: number = 400): string {
  if (!rawUrl) return '';
  if (
    rawUrl.includes('res.cloudinary.com') &&
    rawUrl.includes('/upload/') &&
    !rawUrl.includes('/upload/f_auto')
  ) {
    return rawUrl.replace('/upload/', `/upload/f_auto,q_auto:good,w_${width},c_limit/`);
  }
  return rawUrl;
}

/**
 * Lightweight catalog projection used for client-side search & listing index
 * (strips bulky descriptions and extra gallery arrays to shrink HTML/API payloads).
 */
export function toSlimCatalogProduct(p: Product): Product {
  const primaryImg = p.images && p.images.length > 0
    ? (p.images.find(img => img.isPrimary) || p.images[0])
    : undefined;

  return {
    _id: p._id,
    name: p.name,
    sku: p.sku,
    barcode: p.barcode,
    category: p.category,
    brand: p.brand,
    model: p.model,
    color: p.color,
    condition: p.condition,
    sellingPrice: p.sellingPrice,
    minSellingPrice: p.minSellingPrice,
    originalPrice: p.originalPrice,
    images: primaryImg ? [primaryImg] : [],
    serialTracking: p.serialTracking,
    warehouseStock: p.warehouseStock,
    inStock: p.inStock,
  };
}

export function filterAndPaginateProducts(
  catalog: Product[],
  params: ProductQueryParams = {}
): ProductsApiResponse {
  const {
    page = 1,
    limit = 24,
    search = '',
    category = '',
    condition = 'All',
    minPrice,
    maxPrice,
    sortBy = 'latest',
  } = params;

  let filtered = [...catalog];

  // Smart Multi-Word, Typo-Tolerant, Gaming-Synonym Search
  if (search.trim()) {
    filtered = smartSearchProducts(filtered, search.trim());
  }

  // Filter by category
  if (category && category !== 'All') {
    const catLower = category.toLowerCase();
    filtered = filtered.filter(p => {
      if (typeof p.category === 'object' && p.category !== null) {
        const catName = (p.category.name || '').toLowerCase();
        const catSlug = (p.category.slug || '').toLowerCase();
        return p.category._id === category || catSlug === catLower || catName.includes(catLower);
      }
      if (typeof p.category === 'string') {
        return p.category === category || p.category.toLowerCase().includes(catLower);
      }
      return false;
    });
  }

  // Filter by condition
  if (condition && condition !== 'All') {
    filtered = filtered.filter(p => p.condition === condition);
  }

  // Filter by minPrice / maxPrice
  if (minPrice !== undefined && !isNaN(minPrice)) {
    filtered = filtered.filter(p => getProductEffectivePrice(p) >= minPrice);
  }
  if (maxPrice !== undefined && !isNaN(maxPrice) && maxPrice > 0) {
    filtered = filtered.filter(p => getProductEffectivePrice(p) <= maxPrice);
  }

  // Always filter out-of-stock items
  filtered = filtered.filter(p => p.inStock && (p.warehouseStock === undefined || p.warehouseStock > 0));

  // Apply explicit user sorting (preserving relevance order for 'latest' + search)
  if (sortBy === 'price_asc') {
    filtered.sort((a, b) => getProductEffectivePrice(a) - getProductEffectivePrice(b));
  } else if (sortBy === 'price_desc') {
    filtered.sort((a, b) => getProductEffectivePrice(b) - getProductEffectivePrice(a));
  } else if (sortBy === 'name_asc') {
    filtered.sort((a, b) => a.name.localeCompare(b.name));
  }

  const total = filtered.length;
  const totalPages = Math.ceil(total / limit) || 1;
  const validPage = Math.min(Math.max(1, page), totalPages);
  const startIndex = (validPage - 1) * limit;
  const paginatedItems = filtered.slice(startIndex, startIndex + limit);

  return {
    success: true,
    data: paginatedItems,
    pagination: {
      total,
      page: validPage,
      limit,
      totalPages,
    },
  };
}
