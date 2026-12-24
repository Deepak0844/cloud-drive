import React from "react";
import { View, ScrollView } from "react-native";
import { useSelector } from "react-redux";
import { File, Folder } from "lucide-react-native";

// Rtk
import { useGetFolderContentsInfiniteQuery, useGetFolderDetailsQuery } from "@api/folderApi";

// Utils
import { DateUtils, NumberUtils } from "@shared-utils/utils";

// Theme
import { useTheme } from "@theme/useTheme";

// Components
import GlassBottomSheet from "@components/ui/glass/GlassBottomSheet";
import Divider from "@components/ui/divider/Divider";
import Text from "@components/ui/text/Text";
import TagEditor from "./TagEditor";

const DATE_FORMAT = "MMM D, YYYY h:mm A";

function DetailRow({ label = "", value = "" }) {
  return (
    <View className="flex-row justify-between gap-4 py-2">
      <Text size="sm" className="text-secondary">
        {label}
      </Text>
      <Text size="sm" className="flex-1 font-medium text-right">
        {value || "—"}
      </Text>
    </View>
  );
}

/** The details without the sheet around them, for a sheet that is already open. */
export function ItemDetails({ item, onTagsChange = () => {} }) {
  const { colors } = useTheme();
  const isOnline = useSelector((state) => state.offline.isOnline);
  const isFolder = item.type === "folder";
  // A file lies in the folder it names, a folder in the last but one of its own breadcrumbs
  const folderId = isFolder ? item.id : (item.folderId ?? item.folder ?? null);
  const { currentData: folder, isFetching } = useGetFolderDetailsQuery(
    { id: folderId },
    { skip: !folderId || !isOnline }
  );
  // Only the contents of a folder give the number of items for folders found by search or as favorites
  const { currentData: contents } = useGetFolderContentsInfiniteQuery(
    { id: item.id, ps: 1 },
    { skip: !isFolder || item.itemCount != null || !isOnline }
  );

  const parents = (folder?.breadcrumbs ?? []).slice(0, isFolder ? -1 : undefined);
  const path = ["My Files", ...parents.map(({ name }) => name)].join(" / ");
  const location = folder || !folderId ? path : isFetching ? "Loading…" : "";
  const itemCount = item.itemCount ?? contents?.pages[0]?.pagination?.total;
  const type = isFolder ? "Folder" : item.extension?.replace(".", "").toUpperCase() || item.mimeType || item.mime_type;
  const Icon = isFolder ? Folder : File;

  return (
    <ScrollView
      className="flex-shrink"
      contentContainerClassName="px-4 pb-4"
      keyboardShouldPersistTaps="handled"
      automaticallyAdjustKeyboardInsets
    >
      <View className="flex-row items-center gap-3 pb-4">
        <View className="w-10 h-10 rounded-xl bg-primary/10 items-center justify-center">
          <Icon size={20} color={colors.primary.DEFAULT} />
        </View>
        <Text bold className="flex-1" numberOfLines={2}>
          {item.name}
        </Text>
      </View>

      <TagEditor key={item.id} item={item} onTagsChange={onTagsChange} />
      <Divider spacingSize="md" />

      <DetailRow label="Type" value={type} />
      {isFolder ? (
        <DetailRow label="Items" value={itemCount != null ? String(itemCount) : ""} />
      ) : (
        <DetailRow label="Size" value={NumberUtils.formatBytes(item.size ?? item.size_bytes)} />
      )}
      <DetailRow label="Location" value={location} />
      <DetailRow label="Modified" value={DateUtils.convertTimestampToDateFormat(item.updatedAt, DATE_FORMAT)} />
      <DetailRow label="Created" value={DateUtils.convertTimestampToDateFormat(item.createdAt, DATE_FORMAT)} />
      {item.favorited_at ? (
        <DetailRow
          label="Favorite since"
          value={DateUtils.convertTimestampToDateFormat(item.favorited_at, DATE_FORMAT)}
        />
      ) : null}
    </ScrollView>
  );
}

/**
 * Bottom sheet with the details and tags of a file or folder.
 *
 * @param {object|null} item
 * @param {boolean} visible
 * @param {() => void} onClose
 * @param {(tags: string[]) => void} [onTagsChange]
 */
export default function ItemDetailsSheet({
  item = null,
  visible = false,
  onClose = () => {},
  onTagsChange = () => {},
}) {
  return (
    <GlassBottomSheet visible={visible} onClose={onClose}>
      {item ? <ItemDetails item={item} onTagsChange={onTagsChange} /> : null}
    </GlassBottomSheet>
  );
}
