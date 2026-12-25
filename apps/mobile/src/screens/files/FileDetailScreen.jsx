import React, { useEffect, useState } from "react";
import { ScrollView, View } from "react-native";
import { ChevronLeft, ChevronRight, Star } from "lucide-react-native";
import { useSelector } from "react-redux";

// Rtk
import { useToggleFileFavoriteMutation, useTouchFileMutation } from "@api/fileApi";

// Utils
import { DateUtils, NumberUtils } from "@shared-utils/utils";

// Lib
import haptics from "@lib/haptics";

// Hooks
import { useFileDownload } from "@hooks/useFileDownload";

// Theme
import { useTheme } from "@theme/useTheme";

// Components
import ScreenLayout from "@components/ui/screen/ScreenLayout";
import GlassHeader from "@components/ui/header/GlassHeader";
import GlassCard from "@components/ui/glass/GlassCard";
import Text from "@components/ui/text/Text";
import IconButton from "@components/ui/icon-button/IconButton";
import EmptyState from "@components/ui/empty-state/EmptyState";
import OfflineToggle from "@components/offline/OfflineToggle";
import FilePreview from "@components/media/FilePreview";
import FileDownloadActions from "@components/transfer/FileDownloadActions";
import ItemDetailsSheet from "./components/ItemDetailsSheet";

function SiblingBar({ index = 0, count = 0, onPrevious = null, onNext = null }) {
  const { colors } = useTheme();

  return (
    <View className="flex-row items-center justify-center gap-4 pt-2">
      <IconButton
        icon={<ChevronLeft size={24} color={colors.neutral.DEFAULT} />}
        onPress={onPrevious}
        disabled={!onPrevious}
        accessibilityLabel="Previous file"
      />
      <Text size="sm" className="text-secondary">
        {index + 1} of {count}
      </Text>
      <IconButton
        icon={<ChevronRight size={24} color={colors.neutral.DEFAULT} />}
        onPress={onNext}
        disabled={!onNext}
        accessibilityLabel="Next file"
      />
    </View>
  );
}

/** Everything about one file. The screen gives it a new `key` for every file, so no state is carried over. */
function FileDetails({ file, index, count, onPrevious, onNext, onChange, onBack }) {
  const { colors } = useTheme();
  const isOnline = useSelector((state) => state.offline.isOnline);
  const [isScrollLocked, setIsScrollLocked] = useState(false);
  const [showDetails, setShowDetails] = useState(false);
  const fileDownload = useFileDownload(file);
  const [toggleFileFavorite] = useToggleFileFavoriteMutation();
  const [touchFile] = useTouchFileMutation();

  // Moves the file to the top of the recent files
  useEffect(() => {
    if (isOnline) touchFile({ id: file.id });
  }, [isOnline, touchFile, file.id]);

  async function handleToggleFavorite() {
    const isFavorite = file.isFavorite ?? false;
    haptics.success();
    onChange({ isFavorite: !isFavorite });
    try {
      await toggleFileFavorite({ id: file.id }).unwrap();
    } catch {
      onChange({ isFavorite });
    }
  }

  const isMedia = Boolean(file.mimeType?.startsWith("image/") || file.mimeType?.startsWith("video/"));
  const summary = [
    NumberUtils.formatBytes(file.size),
    file.mimeType,
    DateUtils.convertTimestampToDateFormat(file.updatedAt, "MMM D, YYYY"),
  ];

  const headerRight = (
    <View className="flex-row gap-1">
      <IconButton
        icon={
          <Star
            size={20}
            color={file.isFavorite ? colors.warning.DEFAULT : colors.neutral.DEFAULT}
            fill={file.isFavorite ? colors.warning.DEFAULT : "none"}
          />
        }
        onPress={handleToggleFavorite}
        size="sm"
        accessibilityLabel={file.isFavorite ? "Remove from favorites" : "Add to favorites"}
      />
      <OfflineToggle file={file} />
    </View>
  );

  return (
    <>
      <GlassHeader title={file.name} onBack={onBack} right={headerRight} />

      <ScrollView className="flex-1" scrollEnabled={!isScrollLocked}>
        <FilePreview
          file={file}
          fileDownload={fileDownload}
          onPrevious={onPrevious}
          onNext={onNext}
          onScrollLock={setIsScrollLocked}
        />
        {count > 1 ? <SiblingBar index={index} count={count} onPrevious={onPrevious} onNext={onNext} /> : null}

        <GlassCard className="m-4" pressable onPress={() => setShowDetails(true)}>
          <View className="flex-row items-center gap-2">
            <View className="flex-1 gap-1">
              <Text className="font-medium">{file.name}</Text>
              <Text size="sm" className="text-secondary">
                {summary.filter(Boolean).join(" · ")}
              </Text>
              <Text size="sm" className="text-secondary">
                {file.tags?.length > 0 ? `Tags: ${file.tags.join(", ")}` : "No tags"}
              </Text>
              <Text size="sm" className="text-primary">
                Details and tags
              </Text>
            </View>
            <ChevronRight size={20} color={colors.neutral.DEFAULT} />
          </View>
        </GlassCard>

        <FileDownloadActions fileDownload={fileDownload} isMedia={isMedia} />
      </ScrollView>

      <ItemDetailsSheet
        item={file}
        visible={showDetails}
        onClose={() => setShowDetails(false)}
        onTagsChange={(tags) => onChange({ tags })}
      />
    </>
  );
}

/**
 * Route params: `file`, and optionally `siblings`, the files of the list it was opened from, in the order of the list.
 */
export default function FileDetailScreen({ navigation = {}, route = {} }) {
  const { file: openedFile = null, siblings = [] } = route.params ?? {};
  const [openedId, setOpenedId] = useState(openedFile?.id);
  // Changes made here, by file id: the files in the params stay as they were when the screen was opened
  const [changes, setChanges] = useState({});

  // The swipe to the previous file starts in the middle of the screen, where iOS 26 would go back
  useEffect(() => {
    navigation.setOptions({ fullScreenGestureEnabled: false });
  }, [navigation]);

  function handleChange(id, change) {
    setChanges((prev) => ({ ...prev, [id]: { ...prev[id], ...change } }));
  }

  if (!openedFile) {
    return (
      <ScreenLayout>
        <GlassHeader title="File" onBack={() => navigation.goBack()} />
        <EmptyState message="File details unavailable" />
      </ScreenLayout>
    );
  }

  const siblingIndex = siblings.findIndex(({ id }) => id === openedId);
  const files = siblingIndex === -1 ? [openedFile] : siblings;
  const index = Math.max(0, siblingIndex);
  const file = { ...files[index], ...changes[files[index].id] };
  const previousFile = files[index - 1];
  const nextFile = files[index + 1];

  return (
    <ScreenLayout>
      <FileDetails
        key={file.id}
        file={file}
        index={index}
        count={files.length}
        onPrevious={previousFile ? () => setOpenedId(previousFile.id) : null}
        onNext={nextFile ? () => setOpenedId(nextFile.id) : null}
        onChange={(change) => handleChange(file.id, change)}
        onBack={() => navigation.goBack()}
      />
    </ScreenLayout>
  );
}
