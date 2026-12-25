import { useState } from "react";

/**
 * Shows the pull-to-refresh spinner only while a refresh runs that the user started. Lists also reload by
 * themselves, for example after an upload. With a spinner the list would jump each time, and iOS leaves the spinner
 * on the screen for good if such a reload ends while the tab is hidden.
 *
 * @param {() => Promise<unknown>} refetch
 * @returns {{ isRefreshing: boolean, onRefresh: () => Promise<void> }}
 */
export function usePullToRefresh(refetch) {
  const [isRefreshing, setIsRefreshing] = useState(false);

  async function onRefresh() {
    setIsRefreshing(true);
    try {
      await refetch();
    } finally {
      setIsRefreshing(false);
    }
  }

  return { isRefreshing, onRefresh };
}
