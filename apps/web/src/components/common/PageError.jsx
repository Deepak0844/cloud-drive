import React from "react";
import { AlertTriangle, RefreshCw } from "lucide-react";

// Components
import { Button } from "@components/ui/button";

/**
 * Shown in place of a page that could not be opened, for example because the app was updated while this tab was
 * open and the old page code is gone. The layout around it stays, so running uploads continue. That is also why
 * it does not reload by itself.
 */
function PageError() {
  return (
    <div role="alert" className="flex min-h-80 flex-col items-center justify-center gap-4 p-8 text-center">
      <AlertTriangle className="text-error" size={48} />
      <h2 className="text-xl font-bold text-label">This page could not be opened</h2>
      <p className="max-w-md text-label-secondary">
        The app may have been updated, or the connection was lost. Reload to continue. If an upload is running, let it
        finish first, because reloading stops it.
      </p>
      <Button variant="aurora" size="lg" onClick={() => window.location.reload()}>
        <RefreshCw size={18} />
        Reload
      </Button>
    </div>
  );
}

export default PageError;
