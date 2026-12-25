import { createNavigationContainerRef } from "@react-navigation/native";

// Constants
import { AppScreens } from "@constants/appScreens";

export const navigationRef = createNavigationContainerRef();

// Phone, tablet and admin layouts nest the same screens differently, so the way to a screen is read
// from the navigators that are mounted
function findTarget(state, screen) {
  if (!state) return null;
  if (state.routeNames.includes(screen)) return { name: screen };

  for (const route of state.routes) {
    const inner = findTarget(route.state, screen);
    if (inner) return { name: route.name, params: { screen: inner.name, params: inner.params } };
  }
  return null;
}

/**
 * Opens a screen from outside the navigators. A screen the signed-in user does not have opens the
 * notification list instead.
 *
 * @param {string} screen  One of AppScreens
 */
export function openScreen(screen) {
  if (!navigationRef.isReady()) return;

  const state = navigationRef.getRootState();
  const target = findTarget(state, screen) ?? findTarget(state, AppScreens.NOTIFICATIONS);
  if (target) navigationRef.navigate(target.name, target.params, { pop: true });
}
