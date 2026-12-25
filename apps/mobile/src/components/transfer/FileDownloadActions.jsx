import React from "react";
import { View, Pressable } from "react-native";
import { Download, ExternalLink, Share2 } from "lucide-react-native";

// Components
import Text from "@components/ui/text/Text";
import Button, { ButtonText } from "@components/ui/button/Button";

const STATUS_LABELS = { queued: "Waiting…", active: "Downloading…", paused: "Paused" };

/**
 * Download, Open and Share of one file, with the progress of its download.
 *
 * @param {object} fileDownload  result of useFileDownload
 * @param {boolean} isMedia  the download also goes to the gallery, so it stays useful when the file is on the phone
 */
export default function FileDownloadActions({ fileDownload, isMedia = false }) {
  const { localUri, activeRow, busyAction, download, share, open, pause, resume, stop } = fileDownload;
  const isPaused = activeRow?.status === "paused";
  const progress = activeRow?.progress ?? 0;

  return (
    <View className="px-4 gap-3 pb-4">
      {localUri ? (
        <Button size="lg" onPress={open} disabled={busyAction !== null}>
          <ExternalLink size={18} />
          <ButtonText>Open</ButtonText>
        </Button>
      ) : null}
      {!localUri || isMedia ? (
        <Button variant={localUri ? "outline" : "default"} size="lg" onPress={download} disabled={busyAction !== null}>
          <Download size={18} />
          <ButtonText>{busyAction === "download" ? "Downloading…" : "Download"}</ButtonText>
        </Button>
      ) : null}
      {activeRow ? (
        <View className="gap-1">
          <View className="flex-row justify-between">
            <Text size="xs" className="text-secondary">
              {STATUS_LABELS[activeRow.status]}
            </Text>
            <Text size="xs" className="text-secondary">
              {Math.round(progress)}%
            </Text>
          </View>
          <View className="h-1.5 bg-neutral-subtle rounded-full overflow-hidden">
            <View className="h-full bg-primary rounded-full" style={{ width: `${progress}%` }} />
          </View>
          <View className="flex-row justify-end gap-3">
            <Pressable onPress={isPaused ? resume : pause} className="px-2 py-1" accessibilityRole="button">
              <Text size="xs" className="text-primary">
                {isPaused ? "Resume" : "Pause"}
              </Text>
            </Pressable>
            <Pressable onPress={stop} className="px-2 py-1" accessibilityRole="button">
              <Text size="xs" className="text-primary">
                Stop
              </Text>
            </Pressable>
          </View>
        </View>
      ) : null}
      <Button variant="outline" size="lg" onPress={share} disabled={busyAction !== null}>
        <Share2 size={18} />
        <ButtonText>{busyAction === "share" ? "Preparing…" : "Share"}</ButtonText>
      </Button>
    </View>
  );
}
