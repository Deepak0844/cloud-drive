import React, { useEffect } from "react";
import { Pressable, View } from "react-native";
import { useDispatch, useSelector } from "react-redux";
import Animated, { FadeInUp, FadeOutUp } from "react-native-reanimated";
import { SafeAreaView } from "react-native-safe-area-context";
import { Bell } from "lucide-react-native";

// Constants
import { AppScreens } from "@constants/appScreens";
import { NotificationTypes } from "@shared-constants";

// Actions
import { hideLiveAlert } from "@redux-slices/liveAlertSlice";

// Navigation
import { openScreen } from "@navigation/navigationRef";

// Theme
import { useTheme } from "@theme/useTheme";

// Components
import Text from "@components/ui/text/Text";

const VISIBLE_MS = 4000;
const ANIMATION_MS = 220;

// Settings holds the storage bar and the password; other types open the notification list
const SCREEN_BY_TYPE = {
  [NotificationTypes.STORAGE_ALERT]: AppScreens.SETTINGS,
  [NotificationTypes.SECURITY_ALERT]: AppScreens.SETTINGS,
  [NotificationTypes.QUOTA_APPROVED]: AppScreens.SETTINGS,
  [NotificationTypes.QUOTA_REJECTED]: AppScreens.SETTINGS,
  [NotificationTypes.QUOTA_CHANGE]: AppScreens.SETTINGS,
  [NotificationTypes.QUOTA_REQUEST]: AppScreens.ADMIN_QUOTA,
  [NotificationTypes.TRASH_CLEANUP]: AppScreens.TRASH,
};

/**
 * Shows a new notification at the top of the app for a few seconds. A newer one takes its place.
 */
export default function LiveAlert() {
  const dispatch = useDispatch();
  const { colors } = useTheme();
  const notification = useSelector((state) => state.liveAlert.notification);

  useEffect(() => {
    if (!notification) return undefined;

    const timer = setTimeout(() => dispatch(hideLiveAlert()), VISIBLE_MS);
    return () => clearTimeout(timer);
  }, [notification, dispatch]);

  function handlePress() {
    dispatch(hideLiveAlert());
    openScreen(SCREEN_BY_TYPE[notification.type] ?? AppScreens.NOTIFICATIONS);
  }

  return (
    <View className="absolute inset-x-0 top-0" pointerEvents="box-none">
      <SafeAreaView edges={["top"]} pointerEvents="box-none">
        {notification ? (
          <Animated.View
            key={notification._id}
            entering={FadeInUp.duration(ANIMATION_MS)}
            exiting={FadeOutUp.duration(ANIMATION_MS)}
          >
            <Pressable
              onPress={handlePress}
              accessibilityRole="button"
              accessibilityLiveRegion="polite"
              className="mx-4 mt-2 flex-row items-center gap-3 rounded-xl border border-border bg-surface px-4 py-3 shadow-lg"
            >
              <View className="w-9 h-9 rounded-xl items-center justify-center bg-primary-subtle">
                <Bell size={16} color={colors.primary.DEFAULT} />
              </View>
              <View className="flex-1">
                <Text size="sm" bold numberOfLines={1}>
                  {notification.title}
                </Text>
                <Text size="xs" className="text-secondary mt-0.5" numberOfLines={2}>
                  {notification.message}
                </Text>
              </View>
            </Pressable>
          </Animated.View>
        ) : null}
      </SafeAreaView>
    </View>
  );
}
