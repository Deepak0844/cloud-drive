import { lazy } from "react";
import { Outlet, createBrowserRouter } from "react-router-dom";

// Constants
import PageUrls from "@constants/pageUrls";

// Routes
import { MainRoutes } from "./MainRoutes";

// HOC
import PublicRoute from "@components/hoc/PublicRoute";

// Pages
import ErrorPage from "@pages/ErrorPage";

// Components
import PageError from "@components/common/PageError";

// Layout
import AuthLayout from "@components/layout/AuthLayout";

// Utils
import NavigationSetter from "@components/common/NavigationSetter";

// Each page is downloaded when it is first opened. ErrorPage is not, because it must work without a connection.
const LoginPage = lazy(() => import("@pages/LoginPage"));
const RegisterPage = lazy(() => import("@pages/RegisterPage"));
const ForgotPasswordPage = lazy(() => import("@pages/ForgotPasswordPage"));
const ResetPasswordPage = lazy(() => import("@pages/ResetPasswordPage"));

function Root() {
  return (
    <>
      <NavigationSetter />
      <Outlet />
    </>
  );
}

/**
 * Main Router Configuration.
 */
const Router = createBrowserRouter([
  {
    path: "/",
    element: <Root />,
    errorElement: <ErrorPage />,
    children: [
      MainRoutes,

      {
        element: <AuthLayout />,
        children: [
          {
            errorElement: <PageError />,
            children: [
              {
                path: PageUrls.LoginPage,
                element: (
                  <PublicRoute>
                    <LoginPage />
                  </PublicRoute>
                ),
              },
              {
                path: PageUrls.RegisterPage,
                element: (
                  <PublicRoute>
                    <RegisterPage />
                  </PublicRoute>
                ),
              },
              {
                path: PageUrls.ForgotPasswordPage,
                element: (
                  <PublicRoute>
                    <ForgotPasswordPage />
                  </PublicRoute>
                ),
              },
              {
                path: PageUrls.ResetPasswordPage,
                element: (
                  <PublicRoute>
                    <ResetPasswordPage />
                  </PublicRoute>
                ),
              },
            ],
          },
        ],
      },

      {
        path: PageUrls.ErrorPage,
        element: <ErrorPage />,
      },

      // Catch-all route for 404s
      {
        path: "*",
        element: <ErrorPage forcedStatus={404} forcedMessage="Oops! The page you're looking for doesn't exist." />,
      },
    ],
  },
]);

export default Router;
