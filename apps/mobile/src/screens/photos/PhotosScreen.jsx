import React, { useMemo, useState } from "react";
import { SectionList, View } from "react-native";

// Rtk
import { useGetFilesInfiniteQuery } from "@api/fileApi";

// Constants
import { AppScreens } from "@constants/appScreens";

// Hooks
import { usePagedList } from "@hooks/usePagedList";
import { usePullToRefresh } from "@hooks/usePullToRefresh";
import { useResponsive } from "@hooks/useResponsive";

// Theme
import { useTheme } from "@theme/useTheme";

// Components
import ScreenLayout from "@components/ui/screen/ScreenLayout";
import GlassHeader from "@components/ui/header/GlassHeader";
import Skeleton from "@components/ui/skeleton/Skeleton";
import EmptyState from "@components/ui/empty-state/EmptyState";
import DrawerMenuButton from "@components/ui/glass/DrawerMenuButton";
import ItemActionSheets from "@screens/files/components/ItemActionSheets";
import SectionHeader from "@screens/files/components/SectionHeader";
import FileGrid from "./components/FileGrid";

function chunkItems(arr, size) {
  const rows = [];
  for (let i = 0; i < arr.length; i += size) {
    rows.push(arr.slice(i, i + size));
  }
  return rows;
}

function groupByMonth(items, columns) {
  const map = new Map();
  for (const item of items) {
    const d = new Date(item.createdAt ?? item.updatedAt ?? 0);
    const key = `${d.getFullYear()}-${String(d.getMonth()).padStart(2, "0")}`;
    if (!map.has(key)) {
      const label = new Intl.DateTimeFormat(undefined, { month: "long", year: "numeric" }).format(d);
      map.set(key, { title: label, rawItems: [] });
    }
    map.get(key).rawItems.push(item);
  }
  return Array.from(map.values()).map(({ title, rawItems }) => ({
    title,
    data: chunkItems(rawItems, columns),
  }));
}

export default function PhotosScreen({ navigation = {} }) {
  const { columns } = useResponsive();
  const { colors } = useTheme();
  const imagesQuery = useGetFilesInfiniteQuery({ category: "image", recursive: true });
  const videosQuery = useGetFilesInfiniteQuery({ category: "video", recursive: true });
  const images = usePagedList(imagesQuery);
  const videos = usePagedList(videosQuery);
  const isLoading = imagesQuery.isLoading || videosQuery.isLoading;
  const isError = imagesQuery.isError || videosQuery.isError;
  const { isRefreshing, onRefresh } = usePullToRefresh(() =>
    Promise.all([imagesQuery.refetch(), videosQuery.refetch()])
  );
  const [request, setRequest] = useState(null); // what ItemActionSheets has open

  const merged = useMemo(
    () => [...images.items, ...videos.items].sort((a, b) => new Date(b.createdAt ?? 0) - new Date(a.createdAt ?? 0)),
    [images.items, videos.items]
  );

  const sections = groupByMonth(merged, columns);

  function handleEndReached() {
    images.loadMore();
    videos.loadMore();
  }

  return (
    <ScreenLayout>
      <GlassHeader
        title="Photos"
        left={<DrawerMenuButton navigation={navigation} />}
        accentColor={colors.alt.DEFAULT}
      />

      <Skeleton loading={isLoading}>
        <SectionList
          sections={sections}
          keyExtractor={(row) => row[0]?.id ?? "row"}
          renderItem={({ item: row }) => (
            <View className="flex-row px-4">
              {row.map((file) => (
                <FileGrid
                  key={file.id}
                  file={file}
                  onPress={() => navigation.navigate(AppScreens.FILE_DETAIL, { file, siblings: merged })}
                  onLongPress={() => setRequest({ mode: "menu", items: [file] })}
                />
              ))}
            </View>
          )}
          renderSectionHeader={({ section }) => <SectionHeader title={section.title} />}
          refreshing={isRefreshing}
          onRefresh={onRefresh}
          onEndReached={handleEndReached}
          onEndReachedThreshold={0.5}
          stickySectionHeadersEnabled={false}
          ListEmptyComponent={
            <EmptyState
              message={isError ? "Your photos could not be loaded. Pull down to try again." : "No photos yet"}
            />
          }
        />
      </Skeleton>

      <ItemActionSheets request={request} setRequest={setRequest} />
    </ScreenLayout>
  );
}
