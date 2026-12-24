import PropTypes from "prop-types";
import React, { useRef } from "react";
import { X } from "lucide-react";
import { toast } from "sonner";

// Contexts
import { useUploadDetails } from "@contexts/UploadContext";

// Utils
import UploadSessionStore from "@utils/uploadSessionStore";

// Components
import { Button } from "@components/ui/button";

/** An upload that a refresh cut off, with a button to choose its file again and continue. */
function InterruptedUploadItem({ session }) {
  const { addUpload, discardInterruptedUpload } = useUploadDetails();
  const inputRef = useRef(null);
  const { fingerprint, fileName, folderId, progress } = session;

  function handleFileChange(event) {
    const [file] = event.target.files;
    if (!UploadSessionStore.loadUploadSession(fingerprint)) {
      toast.info(`"${fileName}" was already finished or discarded in another tab`);
      discardInterruptedUpload(fingerprint);
    } else if (file && UploadSessionStore.getFileFingerprint(file) === fingerprint) {
      addUpload(file, folderId);
    } else if (file) {
      toast.error(`Choose "${fileName}" to continue`, {
        description: "The chosen file has a different name, size or date, so this upload cannot continue with it.",
      });
    }
    event.target.value = null; // so the same file can be chosen again
  }

  return (
    <div className="flex flex-col gap-3 rounded-2xl border border-white/10 bg-surface p-4">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="truncate text-sm font-bold text-label" title={fileName}>
            {fileName}
          </p>
          <p className="text-xs text-label-secondary">Interrupted, {progress}% uploaded</p>
        </div>
        <Button
          variant="ghost"
          size="icon"
          className="h-7 w-7 shrink-0"
          aria-label={`Discard the upload of ${fileName}`}
          onClick={() => discardInterruptedUpload(fingerprint)}
        >
          <X size={16} />
        </Button>
      </div>
      <Button variant="outline" size="sm" onClick={() => inputRef.current?.click()}>
        Choose file to continue
      </Button>
      <input
        type="file"
        className="hidden"
        ref={inputRef}
        aria-label={`Choose ${fileName}`}
        onChange={handleFileChange}
      />
    </div>
  );
}

InterruptedUploadItem.propTypes = {
  session: PropTypes.shape({
    fingerprint: PropTypes.string.isRequired,
    fileName: PropTypes.string.isRequired,
    folderId: PropTypes.string,
    progress: PropTypes.number.isRequired,
  }).isRequired,
};

export default InterruptedUploadItem;
