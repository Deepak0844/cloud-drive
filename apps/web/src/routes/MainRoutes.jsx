import React, { lazy } from "react";
import { Navigate } from "react-router-dom";

// HOC
import ProtectedRoute from "@components/hoc/ProtectedRoute";

// Constants
import PageUrls from "@constants/pageUrls";
import { Roles } from "@shared-constants/constants";

// Pages
import RoleBasedDefaultPage from "./RoleBasedDefaultPage";

// Components
import PageError from "@components/common/PageError";

// Layout
import AppLayout from "@components/layout/AppLayout";

// Each page is downloaded when it is first opened
const MyFilesPage = lazy(() => import("@pages/MyFilesPage"));
const PhotosPage = lazy(() => import("@pages/PhotosPage"));
const FavoritesPage = lazy(() => import("@pages/FavoritesPage"));
const RecentPage = lazy(() => import("@pages/RecentPage"));
const TrashPage = lazy(() => import("@pages/TrashPage"));
const SettingsPage = lazy(() => import("@pages/SettingsPage"));
const AdminDashboardPage = lazy(() => import("@pages/AdminDashboardPage"));
const AdminUsersPage = lazy(() => import("@pages/AdminUsersPage"));
const AdminQuotaPage = lazy(() => import("@pages/AdminQuotaPage"));

const USER_ONLY = [Roles.USER];
const ADMIN_ONLY = [Roles.ADMIN];

export const MainRoutes = {
  path: PageUrls.DashboardPage,
  // Any authenticated user may enter the shell; inner routes refine further
  element: (
    <ProtectedRoute>
      <AppLayout />
    </ProtectedRoute>
  ),
  children: [
    {
      // Catches errors below the layout, so the upload panel in it stays
      errorElement: <PageError />,
      children: [
        {
          index: true,
          element: (
            <ProtectedRoute>
              <RoleBasedDefaultPage />
            </ProtectedRoute>
          ),
        },
        {
          path: PageUrls.MyFilesPage,
          element: (
            <ProtectedRoute allowedRoles={USER_ONLY}>
              <MyFilesPage />
            </ProtectedRoute>
          ),
        },
        {
          path: PageUrls.PhotosPage,
          element: (
            <ProtectedRoute allowedRoles={USER_ONLY}>
              <PhotosPage />
            </ProtectedRoute>
          ),
        },
        {
          path: PageUrls.RecentPage,
          element: (
            <ProtectedRoute allowedRoles={USER_ONLY}>
              <RecentPage />
            </ProtectedRoute>
          ),
        },
        {
          path: PageUrls.FavoritesPage,
          element: (
            <ProtectedRoute allowedRoles={USER_ONLY}>
              <FavoritesPage />
            </ProtectedRoute>
          ),
        },
        {
          path: PageUrls.TrashPage,
          element: (
            <ProtectedRoute allowedRoles={USER_ONLY}>
              <TrashPage />
            </ProtectedRoute>
          ),
        },
        {
          path: PageUrls.SettingsPage,
          element: (
            <ProtectedRoute allowedRoles={USER_ONLY}>
              <SettingsPage />
            </ProtectedRoute>
          ),
        },
        {
          path: PageUrls.AdminPage,
          element: (
            <ProtectedRoute allowedRoles={ADMIN_ONLY}>
              <AdminDashboardPage />
            </ProtectedRoute>
          ),
        },
        {
          path: "/admin",
          element: (
            <ProtectedRoute allowedRoles={ADMIN_ONLY}>
              <Navigate to={PageUrls.AdminPage} replace />
            </ProtectedRoute>
          ),
        },
        {
          path: PageUrls.AdminUsersPage,
          element: (
            <ProtectedRoute allowedRoles={ADMIN_ONLY}>
              <AdminUsersPage />
            </ProtectedRoute>
          ),
        },
        {
          path: PageUrls.AdminQuotaPage,
          element: (
            <ProtectedRoute allowedRoles={ADMIN_ONLY}>
              <AdminQuotaPage />
            </ProtectedRoute>
          ),
        },
      ],
    },
  ],
};
