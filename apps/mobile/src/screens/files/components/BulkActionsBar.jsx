import React, { useEffect, useRef, useState } from "react";
import { Alert } from "react-native";
import { FolderInput, Copy, Trash2, Download } from "lucide-react-native";
import * as Sharing from "expo-sharing";

// Rtk
import { useBulkDeleteMutation } from "@api/bulkApi";

// Constants
import { ByteMultipliers } from "@shared-constants";

// Lib
import backgroundTransfer from "@lib/backgroundTransfer";

// Theme
import { useTheme } from "@theme/useTheme";

// Components
import { Dialog } from "@components/ui/alert-dialog/AlertDialog";
import Text from "@components/ui/text/Text";
import IconButton from "@components/ui/icon-button/IconButton";
import SelectionBar from "./SelectionBar";

/**
 * Floating glass bar shown while selection mode has ≥1 item selected.
 * Move/Copy delegate to the caller (`onRequestMove`/`onRequestCopy`) — the
 * destination picker is owned by `ItemActionSheets` so only one bottom
 * sheet is ever open at a time.
 *
 * @param {{id: string, type: string}[]} selectedItems
 * @param {(items) => void} onRequestMove
 * @param {(items) => void} onRequestCopy
 * @param {() => void} onDone - called after delete/zip-download completes (clears selection)
 * @param {() => void} onCancel - exit selection mode without acting
 */
export default function BulkActionsBar({
  selectedItems = [],
  onRequestMove = () => {},
  onRequestCopy = () => {},
  onDone = () => {},
  onCancel = () => {},
}) {
  const { colors } = useTheme();
  const [bulkDelete, { isLoading: isDeleting }] = useBulkDeleteMutation();

  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [zipMegabytes, setZipMegabytes] = useState(null); // null: no zip is being prepared
  const zipRequest = useRef(null);

  // Cancel and leaving the screen both remove this bar, and with it the zip nobody waits for any more
  useEffect(() => () => zipRequest.current?.abort(), []);

  const isZipping = zipMegabytes !== null;

  async function handleDownloadZip() {
    const request = new AbortController();
    zipRequest.current = request;
    setZipMegabytes(0);
    try {
      const uri = await backgroundTransfer.downloadZip(selectedItems, {
        signal: request.signal,
        onProgress: (bytes) => setZipMegabytes(Math.floor(bytes / ByteMultipliers.MB)),
      });
      await Sharing.shareAsync(uri);
      onDone();
    } catch (ex) {
      if (!request.signal.aborted) Alert.alert("Download failed", ex.message);
    } finally {
      setZipMegabytes(null);
    }
  }

  async function handleDeleteConfirm() {
    setShowDeleteConfirm(false);
    try {
      await bulkDelete({ items: selectedItems }).unwrap();
    } finally {
      onDone();
    }
  }

  return (
    <>
      <SelectionBar
        label={isZipping ? `Preparing zip... ${zipMegabytes} MB` : `${selectedItems.length} selected`}
        onCancel={onCancel}
        cancelLabel={isZipping ? "Cancel download" : "Cancel selection"}
      >
        <IconButton
          icon={<FolderInput size={18} color={colors.neutral.DEFAULT} />}
          onPress={() => onRequestMove(selectedItems)}
          size="sm"
          disabled={isZipping}
          accessibilityLabel="Move selected"
        />
        <IconButton
          icon={<Copy size={18} color={colors.neutral.DEFAULT} />}
          onPress={() => onRequestCopy(selectedItems)}
          size="sm"
          disabled={isZipping}
          accessibilityLabel="Copy selected"
        />
        <IconButton
          icon={<Download size={18} color={colors.neutral.DEFAULT} />}
          onPress={handleDownloadZip}
          size="sm"
          disabled={isZipping}
          accessibilityLabel="Download selected as zip"
        />
        <IconButton
          icon={<Trash2 size={18} color={colors.danger.DEFAULT} />}
          onPress={() => setShowDeleteConfirm(true)}
          size="sm"
          disabled={isDeleting || isZipping}
          accessibilityLabel="Delete selected"
        />
      </SelectionBar>

      <Dialog
        isOpen={showDeleteConfirm}
        onClose={() => setShowDeleteConfirm(false)}
        size="md"
        title="Delete selected"
        contentClassName="bg-surface rounded-2xl p-2"
        footerClassName="gap-3 mt-2"
        onCancel={() => setShowDeleteConfirm(false)}
        onConfirm={handleDeleteConfirm}
        confirmLabel="Delete"
        confirmVariant="destructive"
      >
        <Text size="sm" className="text-secondary">
          {`Delete ${selectedItems.length} item${selectedItems.length === 1 ? "" : "s"}? They move to trash.`}
        </Text>
      </Dialog>
    </>
  );
}
