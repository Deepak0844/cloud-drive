import { useMemo } from "react";

// Utils
import { PagingUtils } from "@shared-utils/utils";

/**
 * Turns an infinite query into the props a FlatList or SectionList needs.
 *
 * @param {object} query  Result of an RTK Query useXxxInfiniteQuery hook
 * @param {string} key  Name of the array on each page
 * @returns {{ items: object[], isRefreshing: boolean, loadMore: () => void }}
 */
export function usePagedList(query, key = "items") {
  const { data, isLoading, isFetching, isFetchingNextPage, hasNextPage, fetchNextPage } = query;
  const items = useMemo(() => PagingUtils.flattenPages(data, key), [data, key]);

  function loadMore() {
    if (hasNextPage && !isFetching) fetchNextPage();
  }

  // Scrolling to the next page must not show the pull-to-refresh spinner at the top
  return { items, isRefreshing: isFetching && !isLoading && !isFetchingNextPage, loadMore };
}
