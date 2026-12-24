// React core & third-party libraries
import React, { Suspense, useEffect } from "react";
import { useDispatch } from "react-redux";
import { Outlet, useLocation } from "react-router-dom";

// Services (RTK Query hooks)
import baseApi from "@services/api/api";
import { useSubscribeToSocketEventsQuery } from "@services/api/socketApi";

// Components
import PageLoader from "@components/common/PageLoader";
import MainLayout from "./MainLayout";

/**
 * Layout wrapper for protected routes.
 * Wraps pages in MainLayout and provides an Outlet for nested routes.
 */
function AppLayout() {
  // Custom & shared hooks
  const dispatch = useDispatch();
  const { pathname } = useLocation();

  // RTK Query hooks
  // Activate the RTK Query socket subscription.
  // This lives inside AppLayout (which is inside ProtectedRoute),
  // so the user token is guaranteed to be available.
  useSubscribeToSocketEventsQuery();

  // useEffect
  useEffect(() => {
    return () => {
      // Reset all cached RTK Query data when the protected application unmounts (e.g., on logout)
      dispatch(baseApi.util.resetApiState());
    };
  }, [dispatch]);

  // Render
  return (
    <MainLayout>
      {/* The key shows the loader for each new page; without it the old page stays until the new one is ready */}
      <Suspense key={pathname} fallback={<PageLoader />}>
        <Outlet />
      </Suspense>
    </MainLayout>
  );
}

export default AppLayout;
