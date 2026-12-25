import React, { useState } from "react";
import { Keyboard, View, Pressable, SectionList } from "react-native";
import { SlidersHorizontal, X } from "lucide-react-native";
import { useSelector } from "react-redux";

// Rtk
import { useGetFilesInfiniteQuery } from "@api/fileApi";
import { useGetFoldersQuery } from "@api/folderApi";

// Hooks
import { usePagedList } from "@hooks/usePagedList";
import { usePullToRefresh } from "@hooks/usePullToRefresh";

// Utils
import { DateUtils, NumberUtils } from "@shared-utils/utils";

// Theme
import { useTheme } from "@theme/useTheme";

// Constants
import { AppScreens } from "@constants/appScreens";

// Components
import ScreenLayout from "@components/ui/screen/ScreenLayout";
import GlassHeader from "@components/ui/header/GlassHeader";
import Skeleton from "@components/ui/skeleton/Skeleton";
import EmptyState from "@components/ui/empty-state/EmptyState";
import Text from "@components/ui/text/Text";

// Sections
import FileListItem from "@screens/files/components/FileListItem";
import FolderListItem from "@screens/files/components/FolderListItem";
import ItemActionSheets from "@screens/files/components/ItemActionSheets";
import SearchField from "@screens/files/components/SearchField";
import SectionHeader from "@screens/files/components/SectionHeader";
import SearchFiltersPanel from "./components/SearchFiltersPanel";
import { FILE_CATEGORIES, DATE_PRESETS, OWN_RANGE, filterFolders } from "./components/searchFilters";

const DATE_FORMAT = "MMM D, YYYY";

function dateLabel({ datePreset, startDate, endDate }) {
  if (datePreset !== OWN_RANGE) return DATE_PRESETS.find((p) => p.key === datePreset)?.label ?? datePreset;
  if (startDate && endDate) return DateUtils.constructDateString(startDate, endDate, DATE_FORMAT);
  return startDate
    ? `Since ${DateUtils.convertTimestampToDateFormat(startDate, DATE_FORMAT)}`
    : `Until ${DateUtils.convertTimestampToDateFormat(endDate, DATE_FORMAT)}`;
}

function activeFilterChips(filters) {
  const chips = [];
  if (filters.category) {
    chips.push({
      key: "category",
      label: FILE_CATEGORIES.find((c) => c.key === filters.category)?.label ?? filters.category,
    });
  }
  if (filters.datePreset) chips.push({ key: "datePreset", label: dateLabel(filters) });
  if (filters.minSize) chips.push({ key: "minSize", label: `> ${NumberUtils.formatBytes(filters.minSize)}` });
  if (filters.maxSize) chips.push({ key: "maxSize", label: `< ${NumberUtils.formatBytes(filters.maxSize)}` });
  if (filters.tag) chips.push({ key: "tag", label: `Tag: ${filters.tag}` });
  return chips;
}

export default function SearchScreen({ navigation = {} }) {
  const { colors } = useTheme();
  const isOnline = useSelector((state) => state.offline.isOnline);
  const [searchTerm, setSearchTerm] = useState("");
  const [filters, setFilters] = useState({});
  const [panelOpen, setPanelOpen] = useState(false);
  const [request, setRequest] = useState(null); // what ItemActionSheets has open

  const hasFilters = Object.keys(filters).length > 0;
  const isIdle = searchTerm.length < 2 && !hasFilters;
  const skip = isIdle || !isOnline;

  const { datePreset: _datePreset, ...serverFilters } = filters;
  const filesQuery = useGetFilesInfiniteQuery({ search: searchTerm, recursive: true, ...serverFilters }, { skip });
  // currentData: `data` still holds the results of the previous search until the new ones arrive
  const { items: files, loadMore } = usePagedList({ ...filesQuery, data: filesQuery.currentData });
  // The server returns every matching folder at once; only the files are paged
  const foldersQuery = useGetFoldersQuery({ search: searchTerm, tag: filters.tag, recursive: true }, { skip });
  const { isRefreshing, onRefresh } = usePullToRefresh(() =>
    Promise.all([filesQuery.refetch(), foldersQuery.refetch()])
  );
  const folders = filterFolders(foldersQuery.currentData?.items ?? [], filters);

  const isLoading = [filesQuery, foldersQuery].some(({ currentData, isFetching }) => isFetching && !currentData);
  const isError = filesQuery.isError || foldersQuery.isError;
  const chips = activeFilterChips(filters);
  const total = folders.length + (filesQuery.currentData?.pages[0]?.pagination?.total ?? files.length);
  const sections = skip
    ? []
    : [
        { title: "Folders", data: folders },
        { title: "Files", data: files },
      ].filter(({ data }) => data.length > 0);

  let emptyMessage = searchTerm ? `No results for "${searchTerm}"` : "No matching files or folders";
  if (isError) emptyMessage = "The search failed. Pull down to try again.";

  function togglePanel() {
    Keyboard.dismiss(); // it would cover the lower half of the panel
    setPanelOpen((prev) => !prev);
  }

  function removeFilter(key) {
    setFilters((prev) => {
      const next = { ...prev };
      delete next[key];
      if (key === "datePreset") {
        delete next.startDate;
        delete next.endDate;
      }
      return next;
    });
  }

  function renderItem({ item }) {
    const onOpenMenu = () => setRequest({ mode: "menu", items: [item] });
    return (
      <View className="px-4">
        {item.type === "folder" ? (
          <FolderListItem
            item={item}
            onPress={() => navigation.navigate(AppScreens.FOLDER, { folderId: item.id, folderName: item.name })}
            onLongPress={onOpenMenu}
            onOpenMenu={onOpenMenu}
          />
        ) : (
          <FileListItem
            item={item}
            onPress={() => navigation.navigate(AppScreens.FILE_DETAIL, { file: item, siblings: files })}
            onLongPress={onOpenMenu}
            onOpenMenu={onOpenMenu}
          />
        )}
      </View>
    );
  }

  return (
    <ScreenLayout>
      <GlassHeader title="Search" onBack={navigation.goBack ? () => navigation.goBack() : null} />

      <View className="px-4 py-2 flex-row items-center gap-2">
        <SearchField className="flex-1" placeholder="Search files and folders..." onSearch={setSearchTerm} />
        <Pressable
          onPress={togglePanel}
          accessibilityRole="button"
          accessibilityLabel="Filters"
          accessibilityState={{ expanded: panelOpen }}
          className={`flex-row items-center gap-1 h-8 px-2.5 rounded-full border ${panelOpen || hasFilters ? "bg-primary-subtle border-primary" : "border-border"}`}
        >
          <SlidersHorizontal
            size={14}
            color={panelOpen || hasFilters ? colors.primary.light : colors.neutral.DEFAULT}
          />
          {chips.length > 0 ? (
            <View className="w-4 h-4 rounded-full bg-primary items-center justify-center">
              <Text size="2xs" bold className="text-primary-foreground">
                {chips.length}
              </Text>
            </View>
          ) : null}
        </Pressable>
      </View>

      {panelOpen ? (
        <SearchFiltersPanel
          filters={filters}
          onApply={(next) => {
            setFilters(next);
            setPanelOpen(false);
          }}
          onClear={() => {
            setFilters({});
            setPanelOpen(false);
          }}
        />
      ) : null}

      {chips.length > 0 ? (
        <View className="flex-row flex-wrap gap-2 px-4 py-2">
          {chips.map(({ key, label }) => (
            <Pressable
              key={key}
              onPress={() => removeFilter(key)}
              accessibilityRole="button"
              accessibilityLabel={`Remove filter ${label}`}
              className="h-7 px-2.5 rounded-full border flex-row items-center gap-1 bg-primary-subtle border-primary"
            >
              <Text size="2xs" bold className="text-primary-light">
                {label}
              </Text>
              <X size={11} color={colors.primary.light} />
            </Pressable>
          ))}
        </View>
      ) : null}

      {sections.length > 0 && !isLoading ? (
        <Text size="xs" className="text-secondary px-4 py-1">
          {total} result{total === 1 ? "" : "s"}
        </Text>
      ) : null}

      <Skeleton loading={isLoading}>
        <SectionList
          sections={sections}
          keyExtractor={(item) => item.id}
          renderItem={renderItem}
          renderSectionHeader={({ section }) => <SectionHeader title={section.title} />}
          ItemSeparatorComponent={() => <View className="h-2" />}
          refreshing={isRefreshing}
          onRefresh={skip ? undefined : onRefresh}
          onEndReached={skip ? undefined : loadMore}
          onEndReachedThreshold={0.4}
          contentContainerClassName="pb-4"
          stickySectionHeadersEnabled={false}
          keyboardShouldPersistTaps="handled"
          ListEmptyComponent={
            skip ? (
              <Text size="sm" className="text-secondary text-center px-4 pt-16">
                {isOnline ? "Type to search" : "Search requires an internet connection"}
              </Text>
            ) : (
              <EmptyState message={emptyMessage} />
            )
          }
        />
      </Skeleton>

      <ItemActionSheets request={request} setRequest={setRequest} />
    </ScreenLayout>
  );
}
