import React, { useState } from "react";
import { View } from "react-native";
import Slider from "@react-native-community/slider";

// Theme
import { useTheme } from "@theme/useTheme";

// Components
import Text from "@components/ui/text/Text";

function formatTime(seconds) {
  const total = Math.floor(seconds);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const paddedSeconds = String(total % 60).padStart(2, "0");
  return hours > 0 ? `${hours}:${String(minutes).padStart(2, "0")}:${paddedSeconds}` : `${minutes}:${paddedSeconds}`;
}

/**
 * Seek bar with elapsed and total time, on a dark background.
 *
 * @param {number} position  seconds
 * @param {number} duration  seconds; 0 until it is known
 * @param {(seconds: number) => void} onSeek  called when the user lets go of the thumb
 */
export default function SeekBar({ position = 0, duration = 0, onSeek = () => {} }) {
  const { colors } = useTheme();
  // Where the user put the thumb. After the release it counts until the player reports a new position,
  // otherwise the thumb would jump back for a moment.
  const [target, setTarget] = useState(null); // { seconds, releasedAt: number|null }

  const isTargetValid = target !== null && (target.releasedAt === null || target.releasedAt === position);
  const shownPosition = isTargetValid ? target.seconds : position;

  function handleGrab(seconds) {
    setTarget({ seconds, releasedAt: null });
  }

  function handleMove(seconds) {
    setTarget((prev) => (prev?.releasedAt === null ? { seconds, releasedAt: null } : prev));
  }

  function handleRelease(seconds) {
    setTarget({ seconds, releasedAt: position });
    onSeek(seconds);
  }

  return (
    <View className="flex-row items-center gap-2">
      <Text size="xs" className="text-neutral-foreground">
        {formatTime(shownPosition)}
      </Text>
      <View className="flex-1">
        <Slider
          value={shownPosition}
          maximumValue={duration || 1}
          disabled={duration <= 0}
          tapToSeek
          onSlidingStart={handleGrab}
          onValueChange={handleMove}
          onSlidingComplete={handleRelease}
          minimumTrackTintColor={colors.primary.DEFAULT}
          maximumTrackTintColor={colors.neutral.light}
          thumbTintColor={colors.neutral.foreground}
          accessibilityLabel="Position"
        />
      </View>
      <Text size="xs" className="text-neutral-foreground">
        {formatTime(duration)}
      </Text>
    </View>
  );
}
