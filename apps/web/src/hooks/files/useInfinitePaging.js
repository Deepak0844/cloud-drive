// Hooks
import { useInfiniteScroll } from "@shared-hooks";

/**
 * Loads the next page of an infinite query when the returned ref scrolls into view.
 *
 * @param {{ hasNextPage: boolean, isFetching: boolean, fetchNextPage: () => void }} query
 */
export function useInfinitePaging({ hasNextPage = false, isFetching = false, fetchNextPage = () => {} }) {
  const { loaderRef } = useInfiniteScroll({
    hasNext: hasNextPage,
    isLoading: isFetching,
    onLoadMore: fetchNextPage,
  });

  return { loaderRef };
}
