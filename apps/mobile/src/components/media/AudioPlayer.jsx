import React, { useState } from "react";
import { View } from "react-native";
import { useEventListener } from "expo";
import { useAudioPlayer, useAudioPlayerStatus } from "expo-audio";
import { Music, Play, Pause } from "lucide-react-native";

// Theme
import { useTheme } from "@theme/useTheme";

// Utils
import TokenStorage from "@utils/tokenStorage";

// Components
import AuthImage from "@components/media/AuthImage";
import IconButton from "@components/ui/icon-button/IconButton";
import SeekBar from "./SeekBar";

/**
 * Plays one address. Give it a `key` when the address changes.
 *
 * @param {string} uri
 * @param {string} coverUrl  the file's thumbnail; an icon is shown if the file has none
 * @param {() => void} onError  the address cannot be played
 */
export default function AudioPlayer({ uri = "", coverUrl = "", onError = () => {} }) {
  const { colors } = useTheme();
  const [hasCover, setHasCover] = useState(Boolean(coverUrl));
  // Read once: a renewed token would otherwise count as a new source and start the song again
  const [source] = useState(() => ({ uri, headers: TokenStorage.getAuthHeaders() }));
  const player = useAudioPlayer(source);
  const { playing: isPlaying, currentTime, duration, isBuffering } = useAudioPlayerStatus(player);
  useEventListener(player, "playbackStatusUpdate", ({ error }) => {
    if (error) onError();
  });

  const iconColor = colors.neutral.foreground;

  async function handleTogglePlay() {
    if (isPlaying) {
      player.pause();
      return;
    }
    if (duration > 0 && currentTime >= duration) await player.seekTo(0);
    player.play();
  }

  return (
    <View className="m-4 p-4 gap-4 rounded-xl bg-black">
      <View className="self-center w-40 h-40 rounded-2xl overflow-hidden items-center justify-center bg-primary/20">
        {hasCover ? (
          <AuthImage uri={coverUrl} className="w-full h-full" contentFit="cover" onError={() => setHasCover(false)} />
        ) : (
          <Music size={56} color={iconColor} />
        )}
      </View>
      <View className="flex-row items-center gap-2">
        <IconButton
          icon={isPlaying ? <Pause size={28} color={iconColor} /> : <Play size={28} color={iconColor} />}
          onPress={handleTogglePlay}
          className={isBuffering ? "opacity-50" : ""}
          accessibilityLabel={isPlaying ? "Pause" : "Play"}
        />
        <View className="flex-1">
          <SeekBar position={currentTime} duration={duration} onSeek={(seconds) => player.seekTo(seconds)} />
        </View>
      </View>
    </View>
  );
}
