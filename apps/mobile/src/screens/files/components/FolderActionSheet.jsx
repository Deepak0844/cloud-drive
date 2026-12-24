import React from "react";
import { View } from "react-native";
import { Star, Pencil, FolderInput, Copy, Info, Trash2 } from "lucide-react-native";

// Rtk
import { useToggleFolderFavoriteMutation } from "@api/folderApi";

// Lib
import haptics from "@lib/haptics";

// Components
import Text from "@components/ui/text/Text";
import MenuSheetRow from "@components/ui/menu-sheet-row/MenuSheetRow";
import Divider from "@components/ui/divider/Divider";

/**
 * Single-folder action list. Like `FileActionSheet`, it hands everything that needs another sheet or dialog to
 * `ItemActionSheets`.
 *
 * @param {object} folder
 * @param {() => void} onClose
 * @param {(mode: "rename"|"move"|"copy"|"details"|"delete") => void} onRequest
 */
export default function FolderActionSheet({ folder, onClose = () => {}, onRequest = () => {} }) {
  const [toggleFolderFavorite, { isLoading: isTogglingFav }] = useToggleFolderFavoriteMutation();

  async function handleToggleFavourite() {
    haptics.success();
    await toggleFolderFavorite({ id: folder.id });
    onClose();
  }

  const isFavourite = folder.is_favorite ?? false;

  return (
    <View className="p-4 gap-2">
      <Text size="sm" bold className="text-secondary mb-2 px-1">
        {folder.name}
      </Text>
      <View className="gap-1">
        <MenuSheetRow
          icon={Star}
          label={isFavourite ? "Unfavourite" : "Favourite"}
          tint={isFavourite ? "warning" : "neutral"}
          loading={isTogglingFav}
          onPress={handleToggleFavourite}
        />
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
