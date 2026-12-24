import { useEffect } from "react";

/**
 * Makes the browser ask for confirmation before the tab is refreshed or closed.
 *
 * @param {boolean} isActive  Whether leaving now would interrupt something
 */
export function useLeaveWarning(isActive) {
  useEffect(() => {
    if (!isActive) return undefined;

    const askFirst = (event) => event.preventDefault();
    window.addEventListener("beforeunload", askFirst);
    return () => window.removeEventListener("beforeunload", askFirst);
  }, [isActive]);
}
