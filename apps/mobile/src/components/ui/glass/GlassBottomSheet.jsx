import React, { useEffect, useRef, useState } from "react";
import { Modal, Platform, Pressable, View, Dimensions, KeyboardAvoidingView } from "react-native";
import { Overlay } from "@gluestack-ui/core/overlay/creator";
import { Gesture, GestureDetector, GestureHandlerRootView } from "react-native-gesture-handler";
import Animated, {
  useSharedValue,
  useAnimatedStyle,
  withTiming,
  withSpring,
  interpolate,
  Extrapolation,
} from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";

// Constants
import { KeyboardBehavior } from "@constants/generalConstants";

const SCREEN_HEIGHT = Dimensions.get("window").height;
// Comfortably larger than any real sheet height, so the sheet fully clears the screen on close
// regardless of content height — sidesteps needing a layout-measurement callback for the exact height.
const OFFSCREEN_Y = SCREEN_HEIGHT + 100;
const DISMISS_DRAG_THRESHOLD = 120;
const DISMISS_VELOCITY_THRESHOLD = 800;
const ANIMATION_DURATION = 220;

/**
 * Glass-styled bottom sheet — animated with reanimated + gesture-handler's `Gesture.Pan()` /
 * `GestureDetector`. Avoids a ref-based presentation library, which silently failed to present under
 * reanimated 4 (gorhom/react-native-bottom-sheet#2547). Keeps the `{visible, children}` shape plus
 * `onClose`, fired on backdrop tap and swipe-to-dismiss. The Modal content has its own
 * GestureHandlerRootView because on iOS a Modal presents in a separate view hierarchy the app-root
 * one doesn't cover, so gestures would otherwise be dropped.
 *
 * `presentation`:
 *  - "modal" (default): on top of everything with a dimming, touch-capturing backdrop — blocking, one at a time.
 *    On Android an Overlay and not a Modal, because React Native does not report the keyboard to a Modal there.
 *  - "inline": no Modal, no backdrop — non-blocking, so content behind stays interactive and it can
 *    coexist with other sheets. Used by the upload progress sheet, which auto-presents while a
 *    picker's Modal is still dismissing (a Modal would be dropped by UIKit in that race).
 */
export default function GlassBottomSheet({
  visible = false,
  onClose = () => {},
  children = null,
  presentation = "modal",
}) {
  const [mounted, setMounted] = useState(visible);
  const isWanted = useRef(visible);
  const sheetY = useSharedValue(OFFSCREEN_Y);

  // The end of a closing animation arrives a moment later. By then the sheet may have been opened again.
  function unmountIfClosed() {
    if (!isWanted.current) setMounted(false);
  }

  useEffect(() => {
    isWanted.current = visible;
    if (visible) {
      setMounted(true);
      sheetY.value = withTiming(0, { duration: ANIMATION_DURATION });
    } else {
      // Guard on `finished`: a reopen cancels this animation with finished=false
      sheetY.value = withTiming(OFFSCREEN_Y, { duration: ANIMATION_DURATION }, (finished) => {
        if (finished) scheduleOnRN(unmountIfClosed);
      });
    }
  }, [visible, sheetY]);

  // Unmounts the Modal itself rather than leaning on the parent to flip `visible` back. A parent
  // that hardcodes `visible` would otherwise leave this Modal (and its full-screen backdrop) mounted
  // forever, absorbing every touch behind an invisible overlay. onClose still fires to keep parents
  // that DO track visible state in sync.
  function finishDismiss() {
    setMounted(false);
    onClose();
  }

  function dismiss() {
    sheetY.value = withTiming(OFFSCREEN_Y, { duration: 200 }, (finished) => {
      if (finished) scheduleOnRN(finishDismiss);
    });
  }

  const panGesture = Gesture.Pan()
    .onUpdate((event) => {
      // Clamp to the resting position: the sheet follows the finger downward but an upward drag
      // can't pull it above its anchored bottom position.
      sheetY.value = Math.max(0, event.translationY);
    })
    .onEnd((event) => {
      if (event.translationY > DISMISS_DRAG_THRESHOLD || event.velocityY > DISMISS_VELOCITY_THRESHOLD) {
        sheetY.value = withTiming(OFFSCREEN_Y, { duration: 200 }, (finished) => {
          if (finished) scheduleOnRN(finishDismiss);
        });
      } else {
        sheetY.value = withSpring(0, { damping: 15, stiffness: 180 });
      }
    });

  const sheetStyle = useAnimatedStyle(() => ({ transform: [{ translateY: sheetY.value }] }));
  const backdropStyle = useAnimatedStyle(() => ({
    opacity: interpolate(sheetY.value, [0, OFFSCREEN_Y], [0.5, 0], Extrapolation.CLAMP),
  }));

  if (!mounted) return null;

  const isInline = presentation === "inline";
  const sheet = (
    <Animated.View
      className={`max-h-[90%] rounded-t-2xl bg-surface ${isInline ? "absolute inset-x-0 bottom-0" : ""}`}
      style={sheetStyle}
    >
      <GestureDetector gesture={panGesture}>
        <View className="py-md items-center">
          <View className="w-9 h-1 rounded-full bg-neutral-light" />
        </View>
      </GestureDetector>
      <View className="flex-shrink pb-2xl">{children}</View>
    </Animated.View>
  );

  // Inline: no Modal, no backdrop. Renders in the normal view hierarchy (under the app-root
  // GestureHandlerRootView, so gestures work without a nested one) and leaves content behind interactive.
  if (isInline) {
    return sheet;
  }

  const content = (
    <GestureHandlerRootView className="flex-1">
      <View className="absolute inset-0">
        <Pressable className="absolute inset-0" onPress={dismiss}>
          <Animated.View className="flex-1 bg-black" style={backdropStyle} />
        </Pressable>
        {/* A field in the sheet has to stay above the keyboard */}
        <KeyboardAvoidingView className="flex-1 justify-end" behavior={KeyboardBehavior} pointerEvents="box-none">
          {sheet}
        </KeyboardAvoidingView>
      </View>
    </GestureHandlerRootView>
  );

  if (Platform.OS === "android") {
    return (
      <Overlay isOpen onRequestClose={dismiss}>
        {content}
      </Overlay>
    );
  }

  return (
    <Modal visible transparent animationType="none" onRequestClose={dismiss}>
      {content}
    </Modal>
  );
}
