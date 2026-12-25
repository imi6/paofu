export const SUPPLIER_USER_PAGE_SIZE = 20;

export type SupplierUserPage<T> = {
  items: T[];
  page: number;
  pageCount: number;
  total: number;
};

/** Slices an in-memory supplier user list into pages, clamping invalid page numbers. */
export function supplierUserPage<T>(
  items: ReadonlyArray<T>,
  requestedPage: number,
  pageSize: number = SUPPLIER_USER_PAGE_SIZE,
): SupplierUserPage<T> {
  const safeSize = Number.isSafeInteger(pageSize) && pageSize > 0 ? pageSize : SUPPLIER_USER_PAGE_SIZE;
  const total = items.length;
  const pageCount = Math.max(1, Math.ceil(total / safeSize));
  const page = Number.isSafeInteger(requestedPage) ? Math.min(Math.max(1, requestedPage), pageCount) : 1;
  const start = (page - 1) * safeSize;
  return { items: items.slice(start, start + safeSize), page, pageCount, total };
}
