/**
 * Paging rules shared by every scrolling list. RTK Query keeps the pages in one cache entry and, when
 * a tag is invalidated, reloads all of them in order, so no page goes stale or appears twice.
 */
const infiniteQueryOptions = {
  initialPageParam: 1,
  getNextPageParam: ({ pagination }) => (pagination?.hasNext ? pagination.page + 1 : undefined),
};

/**
 * Joins one list from all loaded pages. An item that moved between two page requests can arrive in
 * both, so only its first occurrence is kept.
 *
 * @param {{ pages: object[] }|undefined} data  Result of an infinite query
 * @param {string} key  Name of the array on each page
 * @returns {object[]}
 */
function flattenPages(data, key = "items") {
  const items = (data?.pages ?? []).flatMap((page) => page[key] ?? []);
  return [...new Map(items.map((item) => [item.id, item])).values()];
}

// Exports
const PagingUtils = { infiniteQueryOptions, flattenPages };

export default PagingUtils;
