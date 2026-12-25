import React, { useState, useEffect, useRef, useCallback } from "react";
import { FlatList, Pressable, View } from "react-native";

// DB
import transfersRepository from "@db/repositories/transfersRepository";

// Components
import GlassBottomSheet from "@components/ui/glass/GlassBottomSheet";
import Text from "@components/ui/text/Text";

// Hooks
import { useAppStateActive } from "@hooks/useAppStateActive";

// Lib
import nativeTransfer from "@lib/nativeTransfer";
import { isPhotoTransfer } from "@lib/photoTransfers";
import { addSample, getSecondsLeft, getSpeed, WINDOW_MS } from "@lib/transferSpeed";

// Utils
import { NumberUtils } from "@shared-utils/utils";

const SHOWN_STATUSES = ["active", "pending", "queued", "paused", "failed"];
const NO_SAMPLES = { transferId: null, samples: [], bytesLeft: 0 };

/** Waiting and failed photos are left out: a full backup can queue thousands. Settings shows their count. */
function isShown({ id, status }) {
  return !isPhotoTransfer(id) || status === "active" || status === "paused";
}

function formatTimeLeft(seconds) {
  if (seconds < 60) return `${seconds} s left`;
  if (seconds < 3600) return `${Math.round(seconds / 60)} min left`;
  return `${Math.floor(seconds / 3600)} h ${Math.round((seconds % 3600) / 60)} min left`;
}

function getActiveLabel(row, { transferId, samples, bytesLeft }) {
  const verb = row.type === "download" ? "Downloading" : "Uploading";
  const speed = transferId === row.id ? getSpeed(samples) : null;
  const secondsLeft = getSecondsLeft(speed, bytesLeft);
  if (secondsLeft === null) return verb;
  return `${verb} · ${NumberUtils.formatBytes(speed, 1)}/s, ${formatTimeLeft(secondsLeft)}`;
}

function getLabel(row, progress) {
  if (row.status === "active") return getActiveLabel(row, progress);
  if (row.status === "failed") return row.errorMessage ?? "Something went wrong";
  return row.status === "paused" ? "Paused" : "Waiting";
}

function ProgressBar({ value = 0 }) {
  return (
    <View className="h-1.5 bg-neutral-subtle rounded-full overflow-hidden mt-1">
      <View className="h-full bg-primary rounded-full" style={{ width: `${value}%` }} />
    </View>
  );
}

function RowAction({ label, onPress }) {
  return (
    <Pressable onPress={onPress} className="px-2 py-1">
      <Text size="xs" className="text-primary">
        {label}
      </Text>
    </Pressable>
  );
}

function RowActions({ row }) {
  if (row.status === "failed") {
    return (
      <>
        <RowAction label="Retry" onPress={() => nativeTransfer.resume(row.id)} />
        <RowAction label="Dismiss" onPress={() => nativeTransfer.cancel(row.id)} />
      </>
    );
  }
  return (
    <>
      {row.status === "paused" ? (
        <RowAction label="Resume" onPress={() => nativeTransfer.resume(row.id)} />
      ) : (
        <RowAction label="Pause" onPress={() => nativeTransfer.pause(row.id)} />
      )}
      <RowAction label="Stop" onPress={() => nativeTransfer.cancel(row.id)} />
    </>
  );
}

function TransferRow({ row, progress }) {
  const pct = Math.round(row.progress ?? 0);
  const isFailed = row.status === "failed";

  return (
    <View className="py-2 gap-1">
      <View className="flex-row justify-between">
        <Text size="sm" numberOfLines={1} className="flex-1 mr-2">
          {row.name}
        </Text>
        <Text size="xs" className="text-secondary">
          {isFailed ? "Failed" : `${pct}%`}
        </Text>
      </View>
      {isFailed ? null : <ProgressBar value={pct} />}
      <View className="flex-row items-center">
        <Text size="xs" className={`flex-1 ${isFailed ? "text-danger" : "text-secondary"}`} numberOfLines={2}>
          {getLabel(row, progress)}
        </Text>
        <RowActions row={row} />
      </View>
    </View>
  );
}

function getSummary(rows) {
  const failedCount = rows.filter((row) => row.status === "failed").length;
  const openRows = rows.filter((row) => row.status !== "failed");
  if (openRows.length === 0) return `${failedCount} ${failedCount === 1 ? "file" : "files"} failed`;
  if (openRows.length > 1) return `Transferring ${openRows.length} files`;
  const [{ type, name, progress }] = openRows;
  return `${type === "download" ? "Downloading" : "Uploading"} ${name} · ${Math.round(progress ?? 0)}%`;
}

function StatusBar({ rows, onPress }) {
  return (
    <Pressable
      onPress={onPress}
      className="absolute bottom-0 inset-x-0 bg-surface px-4 py-3 border-t border-neutral-subtle"
    >
      <Text size="sm" className="text-primary text-center">
        {getSummary(rows)} — tap to view
      </Text>
    </Pressable>
  );
}

export default function UploadProgressSheet() {
  const [rows, setRows] = useState([]);
  const [isQueuePaused, setIsQueuePaused] = useState(false);
  const [progress, setProgress] = useState(NO_SAMPLES);
  const [dismissed, setDismissed] = useState(false);
  const hadRows = useRef(false);

  // A fresh batch of transfers (rows going from none to some) always pops the sheet again,
  // overriding a dismissal left over from an earlier, already-finished batch.
  useEffect(() => {
    const hasRows = rows.length > 0;
    if (hasRows && !hadRows.current) {
      setDismissed(false);
    }
    hadRows.current = hasRows;
  }, [rows.length]);

  const refreshNow = useCallback(async () => {
    setIsQueuePaused(nativeTransfer.isQueuePaused());
    setRows((await transfersRepository.getByStatus(SHOWN_STATUSES)).filter(isShown));
  }, []);

  useEffect(() => {
    refreshNow();
    const unsubscribeQueue = nativeTransfer.addQueueListener(refreshNow);
    const unsubscribeTransfer = nativeTransfer.addTransferListener(({ transferId, status, bytesDone, bytesTotal }) => {
      refreshNow();
      if (status !== "active" || !(bytesTotal > 0)) return;
      const sample = { time: Date.now(), bytes: bytesDone };
      setProgress((prev) => ({
        transferId,
        samples: prev.transferId === transferId ? addSample(prev.samples, sample) : [sample],
        bytesLeft: bytesTotal - bytesDone,
      }));
    });
    return () => {
      unsubscribeQueue();
      unsubscribeTransfer();
    };
  }, [refreshNow]);

  // Without a connection no event arrives, and the last speed would stay on the card
  useEffect(() => {
    const timer = setTimeout(() => setProgress(NO_SAMPLES), WINDOW_MS);
    return () => clearTimeout(timer);
  }, [progress]);

  // Native events fired while the app was backgrounded are missed (JS is suspended), so re-query
  // on foreground — otherwise the sheet shows the pre-background % until the next event lands.
  useAppStateActive(refreshNow);

  const hasRows = rows.length > 0;

  return (
    <>
      {dismissed && hasRows ? <StatusBar rows={rows} onPress={() => setDismissed(false)} /> : null}
      <GlassBottomSheet presentation="inline" visible={hasRows && !dismissed} onClose={() => setDismissed(true)}>
        <View className="px-4 flex-shrink">
          <View className="flex-row items-center mb-2">
            <Text size="sm" bold className="flex-1 text-secondary">
              {isQueuePaused ? "Transfers paused" : "Transfers"}
            </Text>
            {isQueuePaused ? <RowAction label="Resume all" onPress={nativeTransfer.resumeQueue} /> : null}
            <RowAction label="Stop all" onPress={() => nativeTransfer.cancelAll({ includePhotos: false })} />
          </View>
          <FlatList
            className="max-h-80"
            data={rows}
            keyExtractor={(row) => row.id}
            renderItem={({ item }) => <TransferRow row={item} progress={progress} />}
          />
        </View>
      </GlassBottomSheet>
    </>
  );
}
