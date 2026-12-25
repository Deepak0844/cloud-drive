import React, { useState } from "react";
import { View, SectionList } from "react-native";

// Rtk
import { useGetFilesInfiniteQuery } from "@api/fileApi";
import { useGetFoldersQuery } from "@api/folderApi";

// Hooks
import { useItemSelection } from "@hooks/useItemSelection";
import { usePagedList } from "@hooks/usePagedList";
import { usePullToRefresh } from "@hooks/usePullToRefresh";

// Constants
import { AppScreens } from "@constants/appScreens";

// Theme
import { useTheme } from "@theme/useTheme";

// Components
import ScreenLayout from "@components/ui/screen/ScreenLayout";
import GlassHeader from "@components/ui/header/GlassHeader";
import Skeleton from "@components/ui/skeleton/Skeleton";
import EmptyState from "@components/ui/empty-state/EmptyState";
import DrawerMenuButton from "@components/ui/glass/DrawerMenuButton";
import BulkActionsBar from "@screens/files/components/BulkActionsBar";
import FileListItem from "@screens/files/components/FileListItem";
import FolderListItem from "@screens/files/components/FolderListItem";
import ItemActionSheets from "@screens/files/components/ItemActionSheets";
import SectionHeader from "@screens/files/components/SectionHeader";
import SelectableRow from "@screens/files/components/SelectableRow";

export default function FavoritesScreen({ navigation = {} }) {
  const { colors } = useTheme();
  const filesQuery = useGetFilesInfiniteQuery({ isFavorite: true });
  const { items: files, loadMore } = usePagedList(filesQuery);
  // The server returns every favorite folder at once; only the files are paged
  const foldersQuery = useGetFoldersQuery({ isFavorite: true });
  const { isRefreshing, onRefresh } = usePullToRefresh(() =>
    Promise.all([filesQuery.refetch(), foldersQuery.refetch()])
  );
  const { selected, isSelecting, isSelected, toggle, clear } = useItemSelection();
  const [request, setRequest] = useState(null); // what ItemActionSheets has open

  const isLoading = filesQuery.isLoading || foldersQuery.isLoading;
  const isError = filesQuery.isError || foldersQuery.isError;
  const sections = [
    { title: "Folders", data: foldersQuery.data?.items ?? [] },
    { title: "Files", data: files },
  ].filter(({ data }) => data.length > 0);

  function handlePress(item) {
    if (isSelecting) {
      toggle(item);
    } else if (item.type === "folder") {
      navigation.navigate(AppScreens.FOLDER, { folderId: item.id, folderName: item.name });
    } else {
      navigation.navigate(AppScreens.FILE_DETAIL, { file: item, siblings: files });
    }
  }

  function renderItem({ item }) {
    const Row = item.type === "folder" ? FolderListItem : FileListItem;
    return (
      <SelectableRow isSelecting={isSelecting} isSelected={isSelected(item.id)} onToggle={() => toggle(item)}>
        <Row
          item={item}
          onPress={() => handlePress(item)}
          onLongPress={() => toggle(item)}
          onOpenMenu={isSelecting ? null : () => setRequest({ mode: "menu", items: [item] })}
        />
      </SelectableRow>
    );
  }

  return (
    <ScreenLayout>
      <GlassHeader
        title="Favourites"
        left={<DrawerMenuButton navigation={navigation} />}
        accentColor={colors.warning.DEFAULT}
      />

      <Skeleton loading={isLoading}>
        <SectionList
          sections={sections}
          keyExtractor={(item) => item.id}
          renderItem={renderItem}
          renderSectionHeader={({ section }) => <SectionHeader title={section.title} />}
          ItemSeparatorComponent={() => <View className="h-2" />}
          refreshing={isRefreshing}
          onRefresh={onRefresh}
          onEndReached={loadMore}
          onEndReachedThreshold={0.5}
          stickySectionHeadersEnabled={false}
          contentContainerClassName="pb-24"
          ListEmptyComponent={
            <EmptyState
              message={isError ? "Your favourites could not be loaded. Pull down to try again." : "No favourites yet"}
            />
          }
        />
      </Skeleton>

      {selected.length > 0 ? (
        <BulkActionsBar
          selectedItems={selected}
          onRequestMove={(items) => setRequest({ mode: "move", items })}
          onRequestCopy={(items) => setRequest({ mode: "copy", items })}
          onDone={clear}
          onCancel={clear}
        />
      ) : null}

      <ItemActionSheets request={request} setRequest={setRequest} onTransferred={clear} />
    </ScreenLayout>
  );
}
