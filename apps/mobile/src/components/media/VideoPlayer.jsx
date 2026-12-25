import React, { useRef, useState } from "react";
import { View, Platform, Pressable, ActivityIndicator, Alert, StyleSheet } from "react-native";
import { useEvent, useEventListener } from "expo";
import { VideoView, isPictureInPictureSupported, useVideoPlayer } from "expo-video";
import { GestureDetector } from "react-native-gesture-handler";
import Animated from "react-native-reanimated";
import Slider from "@react-native-community/slider";
import { Play, Pause, Maximize, PictureInPicture2, Volume2, VolumeX } from "lucide-react-native";

// Utils
import TokenStorage from "@utils/tokenStorage";

// Hooks
import { useSiblingSwipe } from "@hooks/useSiblingSwipe";

// Theme
import { useTheme } from "@theme/useTheme";

// Components
import Text from "@components/ui/text/Text";
import IconButton from "@components/ui/icon-button/IconButton";
import SeekBar from "./SeekBar";

const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2];

/**
 * Plays one address. Give it a `key` when the address changes.
 *
 * @param {string} uri
 * @param {(() => void)|null} onPrevious
 * @param {(() => void)|null} onNext
 * @param {() => void} onError  the address cannot be played
 */
export default function VideoPlayer({ uri = "", onPrevious = null, onNext = null, onError = () => {} }) {
  const { colors } = useTheme();
  const { swipe, swipeStyle } = useSiblingSwipe({ onPrevious, onNext });
  const videoViewRef = useRef(null);
  const [isSpeedListOpen, setIsSpeedListOpen] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  // Read once: a renewed token would otherwise count as a new source and start the video again
  const [source] = useState(() => ({ uri, headers: TokenStorage.getAuthHeaders() }));

  const player = useVideoPlayer(source, (newPlayer) => {
    newPlayer.timeUpdateEventInterval = 0.5;
    newPlayer.bufferOptions = {
      preferredForwardBufferDuration: 20,
      minBufferForPlayback: 3,
      prioritizeTimeOverSizeThreshold: true,
    };
  });
  const { isPlaying } = useEvent(player, "playingChange", { isPlaying: player.playing });
  const { status } = useEvent(player, "statusChange", { status: player.status });
  const { currentTime } = useEvent(player, "timeUpdate", { currentTime: player.currentTime });
  const { volume } = useEvent(player, "volumeChange", { volume: player.volume });
  const { muted } = useEvent(player, "mutedChange", { muted: player.muted });
  const { playbackRate } = useEvent(player, "playbackRateChange", { playbackRate: player.playbackRate });
  useEventListener(player, "statusChange", ({ status: newStatus }) => {
    if (newStatus === "error") onError();
  });

  const duration = Math.max(0, player.duration); // Android reports a negative number until it is known
  const isSilent = muted || volume === 0;
  const iconColor = colors.neutral.foreground;

  function handleTogglePlay() {
    if (isPlaying) player.pause();
    else if (duration > 0 && player.currentTime >= duration) player.replay();
    else player.play();
  }

  function handleSeek(seconds) {
    player.seekBy(seconds - player.currentTime);
  }

  function handleVolumeChange(nextVolume) {
    player.volume = nextVolume;
    player.muted = false;
  }

  function handleToggleMuted() {
    // With the slider at 0, switching the sound on alone would change nothing
    if (volume === 0) handleVolumeChange(1);
    else player.muted = !muted;
  }

  function handleSpeedSelect(speed) {
    player.playbackRate = speed;
    setIsSpeedListOpen(false);
  }

  async function handlePictureInPicture() {
    try {
      await videoViewRef.current?.startPictureInPicture();
    } catch (ex) {
      Alert.alert("Picture in picture failed", ex.message);
    }
  }

  return (
    <View className="bg-black overflow-hidden">
      <GestureDetector gesture={swipe}>
        <Animated.View className="w-full aspect-video" style={swipeStyle}>
          <VideoView
            ref={videoViewRef}
            player={player}
            style={StyleSheet.absoluteFill}
            contentFit="contain"
            // The full screen of iOS has no other button to close it. Android always shows its own
            nativeControls={Platform.OS === "ios" && isFullscreen}
            onFullscreenEnter={() => setIsFullscreen(true)}
            onFullscreenExit={() => setIsFullscreen(false)}
            allowsPictureInPicture
          />
          {status === "loading" ? (
            <View className="absolute inset-0 items-center justify-center bg-black/40" pointerEvents="none">
              <ActivityIndicator size="large" color={iconColor} />
            </View>
          ) : null}
        </Animated.View>
      </GestureDetector>

      <View className="px-3 pt-2 pb-1">
        <SeekBar position={currentTime} duration={duration} onSeek={handleSeek} />
        <View className="flex-row items-center gap-1">
          <IconButton
            icon={isPlaying ? <Pause size={22} color={iconColor} /> : <Play size={22} color={iconColor} />}
            onPress={handleTogglePlay}
            accessibilityLabel={isPlaying ? "Pause" : "Play"}
          />
          <IconButton
            icon={isSilent ? <VolumeX size={20} color={iconColor} /> : <Volume2 size={20} color={iconColor} />}
            onPress={handleToggleMuted}
            accessibilityLabel={isSilent ? "Sound on" : "Sound off"}
          />
          <View className="flex-1">
            <Slider
              value={muted ? 0 : volume}
              onValueChange={handleVolumeChange}
              tapToSeek
              minimumTrackTintColor={iconColor}
              maximumTrackTintColor={colors.neutral.light}
              thumbTintColor={iconColor}
              accessibilityLabel="Volume"
            />
          </View>
          <Pressable
            onPress={() => setIsSpeedListOpen((prev) => !prev)}
            className="h-10 px-2 justify-center"
            accessibilityRole="button"
            accessibilityLabel={`Speed ${playbackRate}`}
            accessibilityState={{ expanded: isSpeedListOpen }}
          >
            <Text size="sm" bold className="text-neutral-foreground">
              {playbackRate}×
            </Text>
          </Pressable>
          {isPictureInPictureSupported() ? (
            <IconButton
              icon={<PictureInPicture2 size={20} color={iconColor} />}
              onPress={handlePictureInPicture}
              accessibilityLabel="Picture in picture"
            />
          ) : null}
          <IconButton
            icon={<Maximize size={20} color={iconColor} />}
            onPress={() => videoViewRef.current?.enterFullscreen()}
            accessibilityLabel="Fullscreen"
          />
        </View>
        {isSpeedListOpen ? (
          <View className="flex-row justify-between pb-1">
            {SPEEDS.map((speed) => (
              <Pressable
                key={speed}
                onPress={() => handleSpeedSelect(speed)}
                className={`px-2 py-1.5 rounded-full ${speed === playbackRate ? "bg-primary" : ""}`}
                accessibilityRole="button"
                accessibilityLabel={`Speed ${speed}`}
                accessibilityState={{ selected: speed === playbackRate }}
              >
                <Text size="xs" bold className="text-neutral-foreground">
                  {speed}×
                </Text>
              </Pressable>
            ))}
          </View>
        ) : null}
      </View>
    </View>
  );
}
