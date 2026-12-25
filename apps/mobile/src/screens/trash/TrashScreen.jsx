import React, { useState } from "react";
import { Pressable, SectionList, View } from "react-native";
import { Folder, File, RotateCcw, Trash2, TriangleAlert } from "lucide-react-native";

// Rtk
import {
  useGetTrashInfiniteQuery,
  useRestoreItemsMutation,
  usePermanentlyDeleteItemsMutation,
  useEmptyTrashMutation,
} from "@api/trashApi";

// Utils
import { NumberUtils } from "@shared-utils/utils";

// Hooks
import { useItemSelection } from "@hooks/useItemSelection";
import { usePagedList } from "@hooks/usePagedList";
import { usePullToRefresh } from "@hooks/usePullToRefresh";

// Theme
import { useTheme } from "@theme/useTheme";

// Components
import ScreenLayout from "@components/ui/screen/ScreenLayout";
import GlassHeader from "@components/ui/header/GlassHeader";
import GlassCard from "@components/ui/glass/GlassCard";
import Skeleton from "@components/ui/skeleton/Skeleton";
import EmptyState from "@components/ui/empty-state/EmptyState";
import Text from "@components/ui/text/Text";
import IconButton from "@components/ui/icon-button/IconButton";
import Button, { ButtonText, ButtonSpinner } from "@components/ui/button/Button";
import { Dialog } from "@components/ui/alert-dialog/AlertDialog";
import DrawerMenuButton from "@components/ui/glass/DrawerMenuButton";
import ItemDetailsSheet from "@screens/files/components/ItemDetailsSheet";
import SearchField from "@screens/files/components/SearchField";
import SectionHeader from "@screens/files/components/SectionHeader";
import SelectableRow from "@screens/files/components/SelectableRow";
import SelectionBar from "@screens/files/components/SelectionBar";

function formatDeletedDate(ts) {
  if (!ts) return null;
  return new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short" }).format(new Date(ts));
}

function TrashItemRow({
  item = {},
  isSelecting = false,
  onPress = () => {},
  onLongPress = () => {},
  onRestore = () => {},
  onDelete = () => {},
}) {
  const { colors } = useTheme();
  const isFolder = item.type === "folder";
  const deletedAt = formatDeletedDate(item.deleted_at);
  const size = isFolder
    ? `${item.itemCount} item${item.itemCount === 1 ? "" : "s"}`
    : NumberUtils.formatBytes(item.size_bytes);
  const meta = [size, deletedAt ? `Deleted ${deletedAt}` : null].filter(Boolean).join(" · ");

  // The tap area and the buttons are siblings, not nested Pressables (see FileListItem's RowBody)
  return (
    <GlassCard>
      <View className="flex-row items-center gap-3">
        <Pressable
          onPress={onPress}
          onLongPress={onLongPress}
          android_ripple={{ color: colors.ripple.glass }}
          className="flex-1 flex-row items-center gap-3"
        >
          <View
            className={`w-10 h-10 rounded-xl items-center justify-center ${isFolder ? "bg-primary/10" : "bg-neutral/10"}`}
          >
            {isFolder ? (
              <Folder size={20} color={colors.primary.DEFAULT} />
            ) : (
              <File size={20} color={colors.neutral.DEFAULT} />
            )}
          </View>
          <View className="flex-1">
            <Text size="sm" bold numberOfLines={1}>
              {item.name}
            </Text>
            <Text size="xs" className="text-secondary">
              {meta}
            </Text>
          </View>
        </Pressable>
        {isSelecting ? null : (
          <View className="flex-row gap-1">
            <IconButton
              icon={<RotateCcw size={16} color={colors.success.DEFAULT} />}
              onPress={onRestore}
              size="sm"
              accessibilityLabel="Restore"
            />
            <IconButton
              icon={<Trash2 size={16} color={colors.danger.DEFAULT} />}
              onPress={onDelete}
              size="sm"
              accessibilityLabel="Delete permanently"
            />
          </View>
        )}
      </View>
    </GlassCard>
  );
}

export default function TrashScreen({ navigation = {} }) {
  const { colors } = useTheme();
  const [searchTerm, setSearchTerm] = useState("");
  const trashQuery = useGetTrashInfiniteQuery({ search: searchTerm || undefined });
  const { currentData, isFetching, isError, refetch } = trashQuery;
  // currentData: `data` still holds the results of the previous search until the new ones arrive
  const pagedQuery = { ...trashQuery, data: currentData };
  // Every page repeats the full folder list; usePagedList keeps each folder once
  const { items: folders } = usePagedList(pagedQuery, "folders");
  const { items: files, loadMore } = usePagedList(pagedQuery, "files");
  const { isRefreshing, onRefresh } = usePullToRefresh(refetch);
  const [restoreItems, { isLoading: isRestoring }] = useRestoreItemsMutation();
  const [permanentlyDelete, { isLoading: isDeleting }] = usePermanentlyDeleteItemsMutation();
  const [emptyTrash, { isLoading: isEmptying }] = useEmptyTrashMutation();
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [itemsToDelete, setItemsToDelete] = useState([]);
  const [detailsItem, setDetailsItem] = useState(null);
  const { selected, isSelecting, isSelected, toggle, clear } = useItemSelection();

  const sections = [
    ...(folders.length > 0 ? [{ title: "Folders", data: folders }] : []),
    ...(files.length > 0 ? [{ title: "Files", data: files }] : []),
  ];

  let emptyMessage = searchTerm ? `No results for "${searchTerm}"` : "Trash is empty";
  if (isError) emptyMessage = "The trash could not be loaded. Pull down to try again.";

  async function handleConfirmEmpty() {
    try {
      await emptyTrash().unwrap();
      clear();
    } finally {
      setConfirmOpen(false);
    }
  }

  // Selected items stay selected if the server refuses, so the user can try again
  async function handleRestoreSelected() {
    const { error } = await restoreItems({ items: selected });
    if (!error) clear();
  }

  async function handleConfirmDelete() {
    setItemsToDelete([]);
    const { error } = await permanentlyDelete({ items: itemsToDelete.map(({ id, type }) => ({ id, type })) });
    if (!error) clear();
  }

  const totalItems = folders.length + (currentData?.pages[0]?.pagination?.total ?? files.length);

  // An item deleted with its own button brings its name, selected items are only counted
  const [firstToDelete] = itemsToDelete;
  const deleteTarget = firstToDelete?.name
    ? `"${firstToDelete.name}"`
    : `${itemsToDelete.length} item${itemsToDelete.length === 1 ? "" : "s"}`;

  const emptyAllButton =
    totalItems > 0 ? (
      <Button variant="destructive" size="sm" onPress={() => setConfirmOpen(true)} disabled={isEmptying}>
        {isEmptying ? <ButtonSpinner /> : null}
        <ButtonText>Empty Trash</ButtonText>
      </Button>
    ) : null;

  return (
    <ScreenLayout>
      <GlassHeader
        titleElement={
          <View className="flex-1">
            <Text size="xl" bold className="text-danger-light">
              Trash
            </Text>
            {totalItems > 0 ? (
              <Text size="xs" className="text-secondary">
                {totalItems} item{totalItems === 1 ? "" : "s"}
              </Text>
            ) : null}
          </View>
        }
        left={<DrawerMenuButton navigation={navigation} />}
        right={emptyAllButton}
        accentColor={colors.danger.DEFAULT}
      />

      {totalItems > 0 ? (
        <View className="flex-row items-center gap-2.5 mx-4 mt-3 px-3.5 py-2.5 rounded-xl border bg-warning/10 border-warning/20">
          <TriangleAlert size={16} color={colors.warning.DEFAULT} />
          <Text size="xs" className="flex-1 text-warning-light">
            Items are permanently deleted after 30 days
          </Text>
        </View>
      ) : null}

      <View className="px-4 pt-3 pb-1">
        <SearchField placeholder="Search in trash..." onSearch={setSearchTerm} />
      </View>

      <Skeleton loading={isFetching && !currentData}>
        <SectionList
          sections={sections}
          keyExtractor={(item) => item.id}
          renderItem={({ item }) => (
            <SelectableRow
              isSelecting={isSelecting}
              isSelected={isSelected(item.id)}
              onToggle={() => toggle(item)}
              className="px-4 py-1"
            >
              <TrashItemRow
                item={item}
                isSelecting={isSelecting}
                onPress={() => (isSelecting ? toggle(item) : setDetailsItem(item))}
                onLongPress={() => toggle(item)}
                onRestore={() => restoreItems({ items: [{ id: item.id, type: item.type }] })}
                onDelete={() => setItemsToDelete([item])}
              />
            </SelectableRow>
          )}
          renderSectionHeader={({ section }) => <SectionHeader title={section.title} />}
          refreshing={isRefreshing}
          onRefresh={onRefresh}
          onEndReached={loadMore}
          onEndReachedThreshold={0.5}
          contentContainerClassName="pb-24"
          stickySectionHeadersEnabled={false}
          keyboardShouldPersistTaps="handled"
          ListEmptyComponent={<EmptyState message={emptyMessage} />}
        />
      </Skeleton>

      {selected.length > 0 ? (
        <SelectionBar label={`${selected.length} selected`} onCancel={clear} cancelLabel="Cancel selection">
          <Button variant="ghost" size="sm" onPress={handleRestoreSelected} disabled={isRestoring || isDeleting}>
            <ButtonText>Restore</ButtonText>
          </Button>
          <Button
            variant="destructive"
            size="sm"
            onPress={() => setItemsToDelete(selected)}
            disabled={isRestoring || isDeleting}
          >
            <ButtonText>Delete</ButtonText>
          </Button>
        </SelectionBar>
      ) : null}

      <ItemDetailsSheet item={detailsItem} visible={!!detailsItem} onClose={() => setDetailsItem(null)} />

      <Dialog
        isOpen={confirmOpen}
        onClose={() => setConfirmOpen(false)}
        title="Empty Trash"
        onCancel={() => setConfirmOpen(false)}
        onConfirm={handleConfirmEmpty}
        confirmLabel="Delete All"
        confirmVariant="destructive"
        confirmDisabled={isEmptying}
        confirmLoading={isEmptying}
      >
        <Text size="sm" className="text-secondary">
          All items will be permanently deleted. This cannot be undone.
        </Text>
      </Dialog>

      <Dialog
        isOpen={itemsToDelete.length > 0}
        onClose={() => setItemsToDelete([])}
        title="Delete permanently"
        onCancel={() => setItemsToDelete([])}
        onConfirm={handleConfirmDelete}
        confirmLabel="Delete"
        confirmVariant="destructive"
      >
        <Text size="sm" className="text-secondary">
          {`Permanently delete ${deleteTarget}? This cannot be undone.`}
        </Text>
      </Dialog>
    </ScreenLayout>
  );
}
