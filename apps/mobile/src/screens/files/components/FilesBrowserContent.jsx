import React, { useState, useEffect } from "react";
import { View, SectionList, Pressable } from "react-native";
import { useSelector } from "react-redux";
import { ChevronRight } from "lucide-react-native";

// Rtk
import { useGetFolderContentsInfiniteQuery } from "@api/folderApi";

// Hooks
import { useItemSelection } from "@hooks/useItemSelection";
import { usePagedList } from "@hooks/usePagedList";

// Constants
import { AppScreens } from "@constants/appScreens";

// Db
import itemsRepository from "@db/repositories/itemsRepository";

// Theme
import { useTheme } from "@theme/useTheme";

// Components
import Skeleton from "@components/ui/skeleton/Skeleton";
import EmptyState from "@components/ui/empty-state/EmptyState";
import OfflineBanner from "@components/offline/OfflineBanner";
import Text from "@components/ui/text/Text";
import FileListItem from "./FileListItem";
import FolderListItem from "./FolderListItem";
import ItemActionSheets from "./ItemActionSheets";
import SectionHeader from "./SectionHeader";
import SelectableRow from "./SelectableRow";
import FileToolbar from "./FileToolbar";
import { SORT_MODES, sortItems } from "./fileSort";
import FileGridCell from "./FileGridCell";
import FolderGridCell from "./FolderGridCell";
import BulkActionsBar from "./BulkActionsBar";
import UploadFab from "./UploadFab";
import UploadProgressSheet from "./UploadProgressSheet";
import CreateFolderDialog from "./CreateFolderDialog";

const PAGE_SIZE = 50;

function chunkIntoRows(items, size) {
  const rows = [];
  for (let i = 0; i < items.length; i += size) {
    rows.push(items.slice(i, i + size));
  }
  return rows;
}

function Breadcrumb({ path = [], onNavigateTo = () => {} }) {
  const { colors } = useTheme();
  // Collapse >3 levels to "… › parent › current" (design shows 3 segments).
  const visible = path.length > 3 ? path.slice(-2) : path;
  const collapsed = path.length > 3;

  return (
    <View className="flex-row items-center gap-1 px-4 py-2 flex-wrap">
      <Pressable onPress={() => onNavigateTo(-1)}>
        <Text size="xs" bold className="text-secondary">
          My Files
        </Text>
      </Pressable>
      {collapsed ? (
        <>
          <ChevronRight size={12} color={colors.neutral.light} />
          <Text size="xs" className="text-secondary">
            …
          </Text>
        </>
      ) : null}
      {visible.map((segment, i) => {
        const realIndex = collapsed ? path.length - 2 + i : i;
        const isLast = realIndex === path.length - 1;
        return (
          <React.Fragment key={segment.id}>
            <ChevronRight size={12} color={colors.neutral.light} />
            <Pressable onPress={() => (isLast ? null : onNavigateTo(realIndex))} disabled={isLast}>
              <Text size="xs" bold={isLast} className={isLast ? undefined : "text-secondary"}>
                {segment.name}
              </Text>
            </Pressable>
          </React.Fragment>
        );
      })}
    </View>
  );
}

/**
 * Shared folders/files browser used by MyFilesScreen (folderId null → root)
 * and FolderScreen (route folderId). Owns toolbar state, selection mode,
 * the item menus, upload FAB, and the offline fallback.
 *
 * @param {string|null} folderId
 * @param {{id: string, name: string}[]} path - breadcrumb segments (root screens pass [])
 * @param {object} navigation
 */
export default function FilesBrowserContent({ folderId = null, path = [], navigation = {} }) {
  const isOnline = useSelector((s) => s.offline.isOnline);
  const [offlineItems, setOfflineItems] = useState([]);
  const [sortKey, setSortKey] = useState("date-desc");
  const contentsQuery = useGetFolderContentsInfiniteQuery({
    id: folderId ?? "root",
    ps: PAGE_SIZE,
    ...SORT_MODES.find((mode) => mode.key === sortKey).query,
  });
  const { isLoading, isError, refetch } = contentsQuery;
  const { items, isRefreshing, loadMore } = usePagedList(contentsQuery);
  const [view, setView] = useState("list");
  const [showCreateFolder, setShowCreateFolder] = useState(false);
  const { selected, isSelecting, isSelected, toggle, start, clear } = useItemSelection();
  const [request, setRequest] = useState(null); // what ItemActionSheets has open

  useEffect(() => {
    if (!isOnline) {
      itemsRepository.queryItems(folderId ?? "root").then(setOfflineItems);
    }
  }, [isOnline, folderId]);

  const displayItems = isOnline ? items : sortItems(offlineItems, sortKey);
  const folders = displayItems.filter((i) => i.type === "folder");
  const files = displayItems.filter((i) => i.type !== "folder");

  function openMenu(item) {
    setRequest({ mode: "menu", items: [item] });
  }

  function handleFilePress(item) {
    if (isSelecting) {
      toggle(item);
    } else {
      navigation.navigate(AppScreens.FILE_DETAIL, { file: item, siblings: files });
    }
  }

  function handleFolderPress(item) {
    if (isSelecting) {
      toggle(item);
      return;
    }
    const nextPath = [...path, { id: item.id, name: item.name }];
    navigation.push(AppScreens.FOLDER, { folderId: item.id, folderName: item.name, path: nextPath });
  }

  function handleBreadcrumbNavigate(index) {
    // index -1 = root; otherwise pop back to that depth.
    const popCount = path.length - 1 - index;
    if (popCount > 0) {
      navigation.pop(popCount);
    }
  }

  function renderSelectableRow(item, RowComponent, onPress, extraProps = {}) {
    return (
      <SelectableRow isSelecting={isSelecting} isSelected={isSelected(item.id)} onToggle={() => toggle(item)}>
        <RowComponent
          item={item}
          onPress={onPress}
          onLongPress={() => toggle(item)}
          onOpenMenu={isSelecting ? null : () => openMenu(item)}
          {...extraProps}
        />
      </SelectableRow>
    );
  }

  const folderData = view === "grid" ? chunkIntoRows(folders, 3) : folders;
  const fileData = view === "grid" ? chunkIntoRows(files, 3) : files;
  const emptyMessage =
    isOnline && isError
      ? "The files could not be loaded. Pull down to try again."
      : folderId
        ? "This folder is empty"
        : "No files yet";
  const sections = [
    ...(folders.length > 0 ? [{ key: "folders", title: "Folders", data: folderData }] : []),
    ...(files.length > 0 ? [{ key: "files", title: "Files", data: fileData }] : []),
  ];

  return (
    <View className="flex-1">
      <OfflineBanner />
      {path.length > 0 ? <Breadcrumb path={path} onNavigateTo={handleBreadcrumbNavigate} /> : null}
      <FileToolbar
        sortKey={sortKey}
        onSortChange={setSortKey}
        view={view}
        onViewChange={setView}
        selectionMode={isSelecting}
        onToggleSelectionMode={isSelecting ? clear : start}
      />

      <Skeleton loading={isOnline && isLoading}>
        <SectionList
          sections={sections}
          keyExtractor={(item, index) => (Array.isArray(item) ? (item[0]?.id ?? `row-${index}`) : item.id)}
          renderItem={({ item, section }) => {
            if (section.key === "folders") {
              if (view === "grid") {
                return (
                  <View className="flex-row px-2">
                    {item.map((folder) => (
                      <FolderGridCell
                        key={folder.id}
                        folder={folder}
                        selected={isSelected(folder.id)}
                        selectionMode={isSelecting}
                        onPress={() => handleFolderPress(folder)}
                        onLongPress={() => toggle(folder)}
                        onOpenMenu={isSelecting ? null : () => openMenu(folder)}
                      />
                    ))}
                  </View>
                );
              }
              return renderSelectableRow(item, FolderListItem, () => handleFolderPress(item));
            }
            if (view === "grid") {
              return (
                <View className="flex-row px-2">
                  {item.map((file) => (
                    <FileGridCell
                      key={file.id}
                      file={file}
                      selected={isSelected(file.id)}
                      selectionMode={isSelecting}
                      onPress={() => handleFilePress(file)}
                      onLongPress={() => toggle(file)}
                      onOpenMenu={isSelecting ? null : () => openMenu(file)}
                    />
                  ))}
                </View>
              );
            }
            return renderSelectableRow(item, FileListItem, () => handleFilePress(item), {
              onRequestDelete: (file) => setRequest({ mode: "delete", items: [file] }),
              swipeDisabled: isSelecting,
            });
          }}
          renderSectionHeader={({ section }) => <SectionHeader title={section.title} />}
          ItemSeparatorComponent={() => <View className="h-2" />}
          refreshing={isOnline && isRefreshing}
          onRefresh={isOnline ? refetch : undefined}
          onEndReached={isOnline ? loadMore : undefined}
          onEndReachedThreshold={0.5}
          stickySectionHeadersEnabled={false}
          contentContainerClassName="pb-24"
          ListEmptyComponent={!isLoading ? <EmptyState message={emptyMessage} /> : null}
        />
      </Skeleton>

      {selected.length > 0 ? (
        <BulkActionsBar
          selectedItems={selected}
          onRequestMove={(selection) => setRequest({ mode: "move", items: selection })}
          onRequestCopy={(selection) => setRequest({ mode: "copy", items: selection })}
          onDone={clear}
          onCancel={clear}
        />
      ) : !isSelecting ? (
        <UploadFab folderId={folderId} onCreateFolder={() => setShowCreateFolder(true)} />
      ) : null}
      <UploadProgressSheet />

      <CreateFolderDialog visible={showCreateFolder} parentId={folderId} onClose={() => setShowCreateFolder(false)} />

      <ItemActionSheets request={request} setRequest={setRequest} onTransferred={clear} />
    </View>
  );
}
