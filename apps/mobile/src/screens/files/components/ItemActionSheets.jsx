import React, { useState } from "react";
import { Alert, TextInput } from "react-native";

// Rtk
import { useCopyFileMutation, useDeleteFileMutation, useMoveFileMutation, useRenameFileMutation } from "@api/fileApi";
import {
  useCopyFolderMutation,
  useDeleteFolderMutation,
  useMoveFolderMutation,
  useRenameFolderMutation,
} from "@api/folderApi";
import { useBulkCopyMutation, useBulkMoveMutation } from "@api/bulkApi";

// Lib
import haptics from "@lib/haptics";

// Components
import GlassBottomSheet from "@components/ui/glass/GlassBottomSheet";
import { Dialog } from "@components/ui/alert-dialog/AlertDialog";
import Text from "@components/ui/text/Text";
import FileActionSheet from "./FileActionSheet";
import FolderActionSheet from "./FolderActionSheet";
import FolderPickerSheet from "./FolderPickerSheet";
import { ItemDetails } from "./ItemDetailsSheet";

function RenameDialog({ item, onClose = () => {} }) {
  const [name, setName] = useState(item.name);
  const [renameFile] = useRenameFileMutation();
  const [renameFolder] = useRenameFolderMutation();
  const isFolder = item.type === "folder";

  function handleConfirm() {
    const trimmed = name.trim();
    onClose();
    if (!trimmed || trimmed === item.name) return;
    const rename = isFolder ? renameFolder : renameFile;
    rename({ id: item.id, name: trimmed });
  }

  return (
    <Dialog
      isOpen
      onClose={onClose}
      size="md"
      title={isFolder ? "Rename folder" : "Rename file"}
      contentClassName="bg-surface rounded-2xl p-2"
      footerClassName="gap-3 mt-2"
      onConfirm={handleConfirm}
      confirmLabel="Save"
    >
      <TextInput
        value={name}
        onChangeText={setName}
        selectTextOnFocus
        accessibilityLabel="Name"
        className="border border-border rounded-md px-md py-[10px] text-sm text-neutral"
      />
    </Dialog>
  );
}

function DeleteDialog({ item, onClose = () => {} }) {
  const [deleteFile] = useDeleteFileMutation();
  const [deleteFolder] = useDeleteFolderMutation();
  const isFolder = item.type === "folder";

  function handleConfirm() {
    haptics.warning();
    onClose();
    const deleteItem = isFolder ? deleteFolder : deleteFile;
    deleteItem({ id: item.id });
  }

  return (
    <Dialog
      isOpen
      onClose={onClose}
      size="md"
      title={isFolder ? "Delete folder" : "Delete file"}
      contentClassName="bg-surface rounded-2xl p-2"
      footerClassName="gap-3 mt-2"
      onConfirm={handleConfirm}
      confirmLabel="Delete"
      confirmVariant="destructive"
    >
      <Text size="sm" className="text-secondary">
        {isFolder
          ? `Delete "${item.name}" and its contents? Items move to trash.`
          : `Delete "${item.name}"? This moves it to trash.`}
      </Text>
    </Dialog>
  );
}

/**
 * Everything a list opens for its files and folders: the item menu, details, the destination picker for move and copy,
 * and the rename and delete dialogs. One request at a time says what is open, so there is never more than one sheet.
 * Menu, details and picker share that sheet. The dialogs open after it, because they would appear behind it.
 *
 * @param {{ mode: "menu"|"details"|"move"|"copy"|"rename"|"delete", items: object[] } | null} request - every mode
 *   but move and copy takes one item
 * @param {React.Dispatch} setRequest - state setter of `request`
 * @param {() => void} [onTransferred] - called after a move or copy, for example to clear a selection
 */
export default function ItemActionSheets({ request = null, setRequest = () => {}, onTransferred = () => {} }) {
  const [moveFile, { isLoading: isMovingFile }] = useMoveFileMutation();
  const [copyFile, { isLoading: isCopyingFile }] = useCopyFileMutation();
  const [moveFolder, { isLoading: isMovingFolder }] = useMoveFolderMutation();
  const [copyFolder, { isLoading: isCopyingFolder }] = useCopyFolderMutation();
  const [bulkMove, { isLoading: isBulkMoving }] = useBulkMoveMutation();
  const [bulkCopy, { isLoading: isBulkCopying }] = useBulkCopyMutation();

  const { mode = null, items = [] } = request ?? {};
  const [item] = items;
  const isPicking = mode === "move" || mode === "copy";

  // A download that ends later must not close what was opened in the meantime
  function handleClose() {
    setRequest((current) => (current === request ? null : current));
  }

  function handleRequest(nextMode) {
    setRequest({ mode: nextMode, items });
  }

  async function handlePickerConfirm(destinationId) {
    const isMove = mode === "move";
    let result;
    if (items.length > 1) {
      const transfer = isMove ? bulkMove : bulkCopy;
      const targets = items.map(({ id, type }) => ({ id, type }));
      result = await transfer({ items: targets, targetFolderId: destinationId });
    } else if (item.type === "folder") {
      result = await (isMove ? moveFolder : copyFolder)({ id: item.id, parentId: destinationId });
    } else {
      result = await (isMove ? moveFile : copyFile)({ id: item.id, folderId: destinationId });
    }
    handleClose();
    onTransferred();
    // A failed move is reported by the global error message, a failed copy is not
    if (result.error && !isMove) Alert.alert("Copy failed", result.error.data?.message ?? "Something went wrong");
  }

  return (
    <>
      <GlassBottomSheet visible={mode === "menu" || mode === "details" || isPicking} onClose={handleClose}>
        {mode === "menu" && item.type === "folder" ? (
          <FolderActionSheet folder={item} onClose={handleClose} onRequest={handleRequest} />
        ) : null}
        {mode === "menu" && item.type !== "folder" ? (
          <FileActionSheet file={item} onClose={handleClose} onRequest={handleRequest} />
        ) : null}
        {mode === "details" ? <ItemDetails item={item} /> : null}
        {isPicking ? (
          <FolderPickerSheet
            confirmLabel={mode === "move" ? "Move here" : "Copy here"}
            excludedIds={items.filter(({ type }) => type === "folder").map(({ id }) => id)}
            onConfirm={handlePickerConfirm}
            onClose={handleClose}
            isLoading={
              isMovingFile || isCopyingFile || isMovingFolder || isCopyingFolder || isBulkMoving || isBulkCopying
            }
          />
        ) : null}
      </GlassBottomSheet>

      {mode === "rename" ? <RenameDialog item={item} onClose={handleClose} /> : null}
      {mode === "delete" ? <DeleteDialog item={item} onClose={handleClose} /> : null}
    </>
  );
}
