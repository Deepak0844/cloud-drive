import React, { useState } from "react";
import { ActivityIndicator } from "react-native";
import { CloudDownload, CloudCheck } from "lucide-react-native";

// Hooks
import { useTheme } from "@theme/useTheme";
import { useIsOffline, useOfflineFiles } from "@hooks/useOfflineFiles";

// Components
import IconButton from "@components/ui/icon-button/IconButton";

export default function OfflineToggle({ file = {} }) {
  const { colors } = useTheme();
  const isOffline = useIsOffline(file.id);
  const { markOffline, removeOffline } = useOfflineFiles();
  const [isSaving, setIsSaving] = useState(false);

  async function handleSave() {
    setIsSaving(true);
    await markOffline(file);
    setIsSaving(false);
  }

  if (isSaving) {
    return (
      <IconButton
        icon={<ActivityIndicator size="small" />}
        size="sm"
        disabled
        accessibilityLabel="Saving for offline"
      />
    );
  }

  return isOffline ? (
    <IconButton
      icon={<CloudCheck size={20} color={colors.primary.DEFAULT} />}
      onPress={() => removeOffline(file.id)}
      size="sm"
      accessibilityLabel="Remove from this phone"
    />
  ) : (
    <IconButton
      icon={<CloudDownload size={20} color={colors.neutral.DEFAULT} />}
      onPress={handleSave}
      size="sm"
      accessibilityLabel="Keep on this phone"
    />
  );
}
