// React core & third-party libraries
import React, { Suspense } from "react";
import { Outlet, useLocation } from "react-router-dom";
import { motion } from "framer-motion";

// Components
import PageLoader from "@components/common/PageLoader";

function AuthLayout() {
  const { pathname } = useLocation();

  return (
    <div className="auth-page-layout">
      <motion.div
        initial={{ opacity: 0, scale: 0.9 }}
        animate={{ opacity: 1, scale: 1 }}
        transition={{ duration: 0.5 }}
        className="mb-8 flex flex-col items-center gap-4"
      >
        <div className="w-20 h-20 flex items-center justify-center glass-card rounded-3xl shadow-aurora p-4">
          <img src="/logo.png" alt="Cloud Drive Logo" className="w-full h-full object-contain" />
        </div>
        <h1 className="text-4xl font-black text-gradient-primary tracking-tight">Cloud Drive</h1>
      </motion.div>

      <Suspense key={pathname} fallback={<PageLoader />}>
        <Outlet />
      </Suspense>
    </div>
  );
}

export default AuthLayout;
