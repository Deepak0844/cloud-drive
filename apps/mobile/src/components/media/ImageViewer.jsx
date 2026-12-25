import React, { useState } from "react";
import { ActivityIndicator, View } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";

// Hooks
import { useSiblingSwipe } from "@hooks/useSiblingSwipe";

// Theme
import { useTheme } from "@theme/useTheme";

// Components
import AuthImage from "@components/media/AuthImage";

const MAX_SCALE = 5;
const DOUBLE_TAP_SCALE = 2.5;

// Keeps the edges of the zoomed image outside the frame
function clampOffset(offset, frameLength, scale) {
  "worklet";
  const limit = (frameLength * (scale - 1)) / 2;
  return Math.min(limit, Math.max(-limit, offset));
}

// The offset that keeps the point under the fingers in its place while the scale changes
function getZoomOffset(focal, frameLength, from, fromScale, toScale) {
  "worklet";
  const distance = focal - frameLength / 2;
  return clampOffset(distance - (distance - from) * (toScale / fromScale), frameLength, toScale);
}

/**
 * Image with pinch and double tap to zoom. A horizontal swipe goes to the previous or next file while it is not zoomed.
 *
 * @param {string} uri
 * @param {string} name
 * @param {(() => void)|null} onPrevious
 * @param {(() => void)|null} onNext
 * @param {(isLocked: boolean) => void} onScrollLock  true while the fingers move the image instead of the screen
 * @param {() => void} onError
 */
export default function ImageViewer({
  uri = "",
  name = "",
  onPrevious = null,
  onNext = null,
  onScrollLock = () => {},
  onError = () => {},
}) {
  const { colors } = useTheme();
  const [isLoading, setIsLoading] = useState(true);
  const [isZoomed, setIsZoomed] = useState(false);
  const { swipe, swipeStyle } = useSiblingSwipe({ onPrevious, onNext, enabled: !isZoomed });
  const frame = useSharedValue({ width: 0, height: 0 });
  const scale = useSharedValue(1);
  const offsetX = useSharedValue(0);
  const offsetY = useSharedValue(0);
  // Where the running zoom ends. Every gesture decides by it, because scale changes during the animation
  const targetScale = useSharedValue(1);
  const pinchStart = useSharedValue({ scale: 1, x: 0, y: 0 });

  const zoomStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: offsetX.value }, { translateY: offsetY.value }, { scale: scale.value }],
  }));

  function finishZoom(nextIsZoomed) {
    setIsZoomed(nextIsZoomed);
    onScrollLock(nextIsZoomed);
  }

  const pinch = Gesture.Pinch()
    .onTouchesDown((event) => {
      // Before the pinch is recognized, or the screen would scroll with the two fingers
      if (event.numberOfTouches === 2) scheduleOnRN(onScrollLock, true);
    })
    .onStart(() => {
      pinchStart.value = { scale: scale.value, x: offsetX.value, y: offsetY.value };
    })
    .onUpdate((event) => {
      const start = pinchStart.value;
      const { width, height } = frame.value;
      const nextScale = Math.min(MAX_SCALE, Math.max(1, start.scale * event.scale));
      offsetX.value = getZoomOffset(event.focalX, width, start.x, start.scale, nextScale);
      offsetY.value = getZoomOffset(event.focalY, height, start.y, start.scale, nextScale);
      scale.value = nextScale;
      targetScale.value = nextScale;
    })
    .onFinalize(() => {
      scheduleOnRN(finishZoom, targetScale.value > 1);
    });

  const move = Gesture.Pan()
    .enabled(isZoomed)
    .maxPointers(1)
    .onChange((event) => {
      offsetX.value = clampOffset(offsetX.value + event.changeX, frame.value.width, scale.value);
      offsetY.value = clampOffset(offsetY.value + event.changeY, frame.value.height, scale.value);
    });

  const doubleTap = Gesture.Tap()
    .numberOfTaps(2)
    .onEnd((event, success) => {
      if (!success) return;
      const nextScale = targetScale.value > 1 ? 1 : DOUBLE_TAP_SCALE;
      const { width, height } = frame.value;
      offsetX.value = withTiming(getZoomOffset(event.x, width, offsetX.value, scale.value, nextScale));
      offsetY.value = withTiming(getZoomOffset(event.y, height, offsetY.value, scale.value, nextScale));
      scale.value = withTiming(nextScale);
      targetScale.value = nextScale;
      scheduleOnRN(finishZoom, nextScale > 1);
    });

  return (
    <GestureDetector gesture={Gesture.Race(pinch, move, swipe, doubleTap)}>
      <View
        className="w-full h-[55vh] bg-black overflow-hidden"
        onLayout={({ nativeEvent }) => {
          frame.value = { width: nativeEvent.layout.width, height: nativeEvent.layout.height };
        }}
        accessible
        accessibilityRole="image"
        accessibilityLabel={name}
      >
        <Animated.View className="flex-1" style={swipeStyle}>
          <Animated.View className="flex-1" style={zoomStyle}>
            {/* An image is decoded in the size of its view. Twice the size keeps it sharp when zoomed */}
            <View className="absolute -left-1/2 -top-1/2 w-[200%] h-[200%] scale-50">
              <AuthImage
                uri={uri}
                className="w-full h-full"
                contentFit="contain"
                transition={200}
                onLoad={() => setIsLoading(false)}
                onError={onError}
              />
            </View>
          </Animated.View>
        </Animated.View>
        {isLoading ? (
          <View className="absolute inset-0 items-center justify-center" pointerEvents="none">
            <ActivityIndicator size="large" color={colors.neutral.foreground} />
          </View>
        ) : null}
      </View>
    </GestureDetector>
  );
}
