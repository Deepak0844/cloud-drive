import { useWindowDimensions } from "react-native";
import { Gesture } from "react-native-gesture-handler";
import { useAnimatedStyle, useSharedValue, withSpring, withTiming } from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";

const MIN_DISTANCE = 100;
const MIN_VELOCITY = 600;

/**
 * Horizontal swipe to the previous or next file. A vertical movement is left to the scroll view around it.
 *
 * @param {{ onPrevious: (() => void)|null, onNext: (() => void)|null, enabled?: boolean }} options  null: no such file
 * @returns {{ swipe: object, swipeStyle: object }} the gesture, and the style that moves the preview with the finger
 */
export function useSiblingSwipe({ onPrevious, onNext, enabled = true }) {
  const { width } = useWindowDimensions();
  const offsetX = useSharedValue(0);

  const swipe = Gesture.Pan()
    .enabled(enabled && Boolean(onPrevious || onNext))
    .maxPointers(1)
    .activeOffsetX([-15, 15])
    .failOffsetY([-10, 10])
    .onUpdate(({ translationX }) => {
      const hasTarget = translationX > 0 ? onPrevious : onNext;
      offsetX.value = hasTarget ? translationX : translationX / 4;
    })
    .onEnd(({ translationX, velocityX }) => {
      const direction = Math.sign(translationX);
      const goToTarget = direction > 0 ? onPrevious : onNext;
      const isSwipe = Math.abs(translationX) > MIN_DISTANCE || velocityX * direction > MIN_VELOCITY;
      if (goToTarget && isSwipe) {
        offsetX.value = withTiming(direction * width, { duration: 150 }, (finished) => {
          if (finished) scheduleOnRN(goToTarget);
        });
      } else {
        offsetX.value = withSpring(0, { damping: 20, stiffness: 200 });
      }
    });

  const swipeStyle = useAnimatedStyle(() => ({ transform: [{ translateX: offsetX.value }] }));

  return { swipe, swipeStyle };
}
