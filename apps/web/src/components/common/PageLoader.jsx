import React from "react";

// Components
import Loader from "@components/common/Loader";

/** Shown while the code of a page is being downloaded. */
function PageLoader() {
  return (
    <div role="status" aria-label="Loading page" className="flex h-full min-h-40 w-full items-center justify-center">
      <Loader size={32} />
    </div>
  );
}

export default PageLoader;
