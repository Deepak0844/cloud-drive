import React, { useState } from "react";
import { ActivityIndicator, View } from "react-native";
import { useSelector } from "react-redux";

// Rtk
import { useGetPlaybackInfoQuery } from "@api/fileApi";

// Config
import Config from "@config";

// Lib
import { getLocalUri } from "@lib/localFiles";

// Components
import GlassCard from "@components/ui/glass/GlassCard";
import Text from "@components/ui/text/Text";
import Button, { ButtonText } from "@components/ui/button/Button";
import AudioPlayer from "./AudioPlayer";
import DocumentViewer from "./DocumentViewer";
import ImageViewer from "./ImageViewer";
import VideoPlayer from "./VideoPlayer";

/**
 * Preview of one image, video, song or PDF. Give it a `key` when the file changes.
 *
 * It uses the copy on the phone if there is one. Otherwise the server says whether a video or song is played as it is
 * or converted, as in the web app.
 *
 * @param {object} file
 * @param {object} fileDownload  result of useFileDownload
 * @param {(() => void)|null} onPrevious
 * @param {(() => void)|null} onNext
 * @param {(isLocked: boolean) => void} onScrollLock
 */
export default function FilePreview({ file, fileDownload, onPrevious = null, onNext = null, onScrollLock = () => {} }) {
  const isOnline = useSelector((state) => state.offline.isOnline);
  // Looked up once, so that a download that finishes does not restart what is playing
  const [localUri] = useState(() => getLocalUri(file.id));
  const [failedUris, setFailedUris] = useState([]);

  const mimeType = file.mimeType ?? "";
  const isImage = mimeType.startsWith("image/");
  const isVideo = mimeType.startsWith("video/");
  const isAudio = mimeType.startsWith("audio/");
  const isPlayable = isVideo || isAudio;
  const needsStream = localUri === null || failedUris.includes(localUri);
  const {
    data: playbackInfo,
    isError,
    refetch,
  } = useGetPlaybackInfoQuery({ id: file.id }, { skip: !isPlayable || !needsStream });

  // The converted stream comes last: a phone cannot play every format a browser can
  const playbackUris = playbackInfo ? [`${Config.API_SERVICE_URL}${playbackInfo.playbackUrl}`, file.hlsUrl] : [];
  const uri = [localUri, ...(isPlayable ? playbackUris : [file.previewUrl])].find(
    (candidate) => candidate && !failedUris.includes(candidate)
  );
  const isWaiting = isPlayable && !playbackInfo && !isError;

  function handleError() {
    setFailedUris((prev) => [...prev, uri]);
  }

  function handleRetry() {
    if (isError) refetch();
    setFailedUris([]);
  }

  if (mimeType === "application/pdf") {
    return (
      <DocumentViewer
        localUri={fileDownload.localUri}
        isBusy={fileDownload.busyAction !== null}
        onDownload={fileDownload.download}
        onOpen={fileDownload.open}
      />
    );
  }

  if (!isImage && !isPlayable) {
    return (
      <GlassCard className="m-4">
        <Text size="sm" className="text-secondary text-center">
          No preview available
        </Text>
      </GlassCard>
    );
  }

  if (!uri && isWaiting) {
    return (
      <View className="w-full aspect-video items-center justify-center">
        <ActivityIndicator size="large" accessibilityLabel="Loading" />
      </View>
    );
  }

  if (!uri) {
    return (
      <GlassCard className="m-4">
        <View className="items-center gap-3">
          <Text size="sm" className="text-secondary text-center">
            {isOnline || localUri
              ? "The preview could not be loaded."
              : "This file is not saved on this phone. Connect to the internet to see it."}
          </Text>
          <Button variant="outline" onPress={handleRetry}>
            <ButtonText>Try again</ButtonText>
          </Button>
        </View>
      </GlassCard>
    );
  }

  if (isImage) {
    return (
      <ImageViewer
        key={uri}
        uri={uri}
        name={file.name}
        onPrevious={onPrevious}
        onNext={onNext}
        onScrollLock={onScrollLock}
        onError={handleError}
      />
    );
  }

  if (isVideo) {
    return <VideoPlayer key={uri} uri={uri} onPrevious={onPrevious} onNext={onNext} onError={handleError} />;
  }

  return <AudioPlayer key={uri} uri={uri} coverUrl={file.thumbnailUrl} onError={handleError} />;
}
