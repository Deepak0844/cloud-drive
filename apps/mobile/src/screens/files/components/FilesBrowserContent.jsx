import React, { useState, useEffect } from "react";
import { View, SectionList, Pressable } from "react-native";
import { useSelector } from "react-redux";
import { ChevronRight } from "lucide-react-native";

// Rtk
import { useGetFolderContentsInfiniteQuery } from "@api/folderApi";

// Hooks
import { useItemSelection } from "@hooks/useItemSelection";
import { usePagedList } from "@hooks/usePagedList";
import { usePullToRefresh } from "@hooks/usePullToRefresh";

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
  const [keptFiles, setKeptFiles] = useState([]); // offline only: files in any folder that the user keeps on the phone
  const [sortKey, setSortKey] = useState("date-desc");
  const contentsQuery = useGetFolderContentsInfiniteQuery({
    id: folderId ?? "root",
    ps: PAGE_SIZE,
    ...SORT_MODES.find((mode) => mode.key === sortKey).query,
  });
  const { isLoading, isError, refetch } = contentsQuery;
  const { items, loadMore } = usePagedList(contentsQuery);
  const { isRefreshing, onRefresh } = usePullToRefresh(refetch);
  const [view, setView] = useState("list");
  const [showCreateFolder, setShowCreateFolder] = useState(false);
  const { selected, isSelecting, isSelected, toggle, start, clear } = useItemSelection();
  const [request, setRequest] = useState(null); // what ItemActionSheets has open

  useEffect(() => {
    if (isOnline) return;
    itemsRepository.queryItems(folderId ?? "root").then(setOfflineItems);
    if (!folderId) itemsRepository.queryMarkedFilesInFolders().then(setKeptFiles);
  }, [isOnline, folderId]);

  const displayItems = isOnline ? items : sortItems(offlineItems, sortKey);
  const folders = displayItems.filter((i) => i.type === "folder");
  const files = displayItems.filter((i) => i.type !== "folder");
  const shownKeptFiles = isOnline ? [] : sortItems(keptFiles, sortKey);

  function openMenu(item) {
    setRequest({ mode: "menu", items: [item] });
  }

  function handleFilePress(item, siblings) {
    if (isSelecting) {
      toggle(item);
    } else {
      navigation.navigate(AppScreens.FILE_DETAIL, { file: item, siblings });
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

  let emptyMessage = folderId ? "This folder is empty" : "No files yet";
  if (!isOnline) emptyMessage = "Nothing from here is saved on this phone";
  else if (isError) emptyMessage = "The files could not be loaded. Pull down to try again.";

  const sections = [
    { key: "kept", title: "Saved on this phone", items: shownKeptFiles },
    { key: "folders", title: "Folders", items: folders },
    { key: "files", title: "Files", items: files },
  ]
    .filter((section) => section.items.length > 0)
    .map((section) => ({ ...section, data: view === "grid" ? chunkIntoRows(section.items, 3) : section.items }));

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
                      onPress={() => handleFilePress(file, section.items)}
                      onLongPress={() => toggle(file)}
                      onOpenMenu={isSelecting ? null : () => openMenu(file)}
                    />
                  ))}
                </View>
              );
            }
            return renderSelectableRow(item, FileListItem, () => handleFilePress(item, section.items), {
              onRequestDelete: (file) => setRequest({ mode: "delete", items: [file] }),
              swipeDisabled: isSelecting,
            });
          }}
          renderSectionHeader={({ section }) => <SectionHeader title={section.title} />}
          ItemSeparatorComponent={() => <View className="h-2" />}
          refreshing={isRefreshing}
          onRefresh={isOnline ? onRefresh : undefined}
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
