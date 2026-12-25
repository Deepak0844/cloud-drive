import React, { useState } from "react";
import { View, Alert } from "react-native";
import { Download, Share2, Wifi, WifiOff, Star, Pencil, FolderInput, Copy, Info, Trash2 } from "lucide-react-native";

// Rtk
import { useToggleFileFavoriteMutation } from "@api/fileApi";

// Hooks
import { useFileDownload } from "@hooks/useFileDownload";
import { useIsOffline, useOfflineFiles } from "@hooks/useOfflineFiles";

// Lib
import haptics from "@lib/haptics";
import { getLocalUri } from "@lib/localFiles";

// Components
import Text from "@components/ui/text/Text";
import MenuSheetRow from "@components/ui/menu-sheet-row/MenuSheetRow";
import Divider from "@components/ui/divider/Divider";

/**
 * Single-file action list. Rename, move, copy, details and delete need another sheet or dialog, so they are handed to
 * `ItemActionSheets`, which keeps only one of them open at a time.
 *
 * @param {object} file
 * @param {() => void} onClose
 * @param {(mode: "rename"|"move"|"copy"|"details"|"delete") => void} onRequest
 */
export default function FileActionSheet({ file, onClose = () => {}, onRequest = () => {} }) {
  const [toggleFileFavorite, { isLoading: isTogglingFav }] = useToggleFileFavoriteMutation();
  const isOffline = useIsOffline(file.id);
  const { markOffline, removeOffline } = useOfflineFiles();
  const { busyAction, download, share, open } = useFileDownload(file);

  const [isTogglingOffline, setIsTogglingOffline] = useState(false);

  async function handleDownload() {
    await download();
    onClose();
    // Images and videos go to the gallery. Without a copy the download was stopped or has failed.
    const isInGallery = file.mimeType?.startsWith("image/") || file.mimeType?.startsWith("video/");
    if (!isInGallery && getLocalUri(file.id)) {
      Alert.alert("Downloaded", file.name, [
        { text: "Close", style: "cancel" },
        { text: "Open", onPress: open },
      ]);
    }
  }

  async function handleShare() {
    await share();
    onClose();
  }

  async function handleToggleFavourite() {
    haptics.success();
    await toggleFileFavorite({ id: file.id });
    onClose();
  }

  async function handleOfflineToggle() {
    setIsTogglingOffline(true);
    try {
      if (isOffline) {
        await removeOffline(file.id);
      } else {
        await markOffline(file);
      }
    } finally {
      setIsTogglingOffline(false);
      onClose();
    }
  }

  const isFavourite = file.isFavorite ?? false;

  return (
    <View className="p-4 gap-2">
      <Text size="sm" bold className="text-secondary mb-2 px-1">
        {file.name}
      </Text>
      <View className="gap-1">
        <MenuSheetRow
          icon={Download}
          label="Download"
          tint="alt"
          loading={busyAction === "download"}
          onPress={handleDownload}
        />
        <MenuSheetRow icon={Share2} label="Share" tint="alt" loading={busyAction === "share"} onPress={handleShare} />
        <MenuSheetRow
          icon={isOffline ? WifiOff : Wifi}
          label={isOffline ? "Remove offline" : "Mark offline"}
          tint={isOffline ? "primary" : "neutral"}
          loading={isTogglingOffline}
          onPress={handleOfflineToggle}
        />
        <MenuSheetRow
          icon={Star}
          label={isFavourite ? "Unfavourite" : "Favourite"}
          tint={isFavourite ? "warning" : "neutral"}
          loading={isTogglingFav}
          onPress={handleToggleFavourite}
        />
      </View>
      <Divider spacingSize="sm" />
      <View className="gap-1">
        <MenuSheetRow icon={Pencil} label="Rename" onPress={() => onRequest("rename")} />
        <MenuSheetRow icon={FolderInput} label="Move" onPress={() => onRequest("move")} />
        <MenuSheetRow icon={Copy} label="Copy" onPress={() => onRequest("copy")} />
        <MenuSheetRow icon={Info} label="Details" onPress={() => onRequest("details")} />
      </View>
      <Divider spacingSize="sm" />
      <MenuSheetRow icon={Trash2} label="Delete" tint="danger" danger onPress={() => onRequest("delete")} />
    </View>
  );
}
