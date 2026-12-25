import React, { useState } from "react";
import { SectionList, View } from "react-native";

// Rtk
import { useGetRecentFilesInfiniteQuery } from "@api/fileApi";

// Hooks
import { usePagedList } from "@hooks/usePagedList";
import { usePullToRefresh } from "@hooks/usePullToRefresh";

// Constants
import { AppScreens } from "@constants/appScreens";

// Components
import ScreenLayout from "@components/ui/screen/ScreenLayout";
import GlassHeader from "@components/ui/header/GlassHeader";
import Skeleton from "@components/ui/skeleton/Skeleton";
import EmptyState from "@components/ui/empty-state/EmptyState";
import DrawerMenuButton from "@components/ui/glass/DrawerMenuButton";
import FileListItem from "@screens/files/components/FileListItem";
import ItemActionSheets from "@screens/files/components/ItemActionSheets";
import SearchField from "@screens/files/components/SearchField";
import SectionHeader from "@screens/files/components/SectionHeader";

function groupByLastOpened(items) {
  const now = new Date();
  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const yesterdayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  const sections = [
    { title: "Today", data: [] },
    { title: "Yesterday", data: [] },
    { title: "Earlier", data: [] },
  ];
  for (const item of items) {
    const openedAt = new Date(item.last_opened_at ?? item.updatedAt);
    if (openedAt >= todayStart) sections[0].data.push(item);
    else if (openedAt >= yesterdayStart) sections[1].data.push(item);
    else sections[2].data.push(item);
  }
  return sections.filter((s) => s.data.length > 0);
}

export default function RecentScreen({ navigation = {} }) {
  const [searchTerm, setSearchTerm] = useState("");
  const [request, setRequest] = useState(null); // what ItemActionSheets has open
  const recentQuery = useGetRecentFilesInfiniteQuery({ search: searchTerm || undefined });
  const { currentData, isFetching, isError, refetch } = recentQuery;
  // currentData: `data` still holds the results of the previous search until the new ones arrive
  const { items, loadMore } = usePagedList({ ...recentQuery, data: currentData });
  const { isRefreshing, onRefresh } = usePullToRefresh(refetch);
  const sections = groupByLastOpened(items);

  let emptyMessage = searchTerm ? `No results for "${searchTerm}"` : "No recent files";
  if (isError) emptyMessage = "Your recent files could not be loaded. Pull down to try again.";

  function renderItem({ item }) {
    const onOpenMenu = () => setRequest({ mode: "menu", items: [item] });
    return (
      <View className="px-4">
        <FileListItem
          item={item}
          onPress={() => navigation.navigate(AppScreens.FILE_DETAIL, { file: item, siblings: items })}
          onLongPress={onOpenMenu}
          onOpenMenu={onOpenMenu}
        />
      </View>
    );
  }

  return (
    <ScreenLayout>
      <GlassHeader title="Recent" left={<DrawerMenuButton navigation={navigation} />} accentColor="#fb923c" />

      <View className="px-4 py-2">
        <SearchField placeholder="Search recent files..." onSearch={setSearchTerm} />
      </View>

      <Skeleton loading={isFetching && !currentData}>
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
          contentContainerClassName="pb-4"
          stickySectionHeadersEnabled={false}
          keyboardShouldPersistTaps="handled"
          ListEmptyComponent={<EmptyState message={emptyMessage} />}
        />
      </Skeleton>

      <ItemActionSheets request={request} setRequest={setRequest} />
    </ScreenLayout>
  );
}
