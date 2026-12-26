import React, { useContext } from "react";
import { View } from "react-native";
import { DrawerStatusContext } from "@react-navigation/drawer";
import { DrawerActions } from "@react-navigation/native";
import { Menu } from "lucide-react-native";

// Theme
import { useTheme } from "@theme/useTheme";

// Components
import IconButton from "@components/ui/icon-button/IconButton";

/**
 * Hamburger button that opens the nearest ancestor drawer navigator.
 * `DrawerActions.openDrawer()` bubbles up through parent navigators, so this
 * works regardless of how deeply the screen is nested inside stacks/tabs.
 * Without a drawer (the admin app on a phone) it only keeps the space free.
 */
export default function DrawerMenuButton({ navigation = {} }) {
  const { colors } = useTheme();
  const hasDrawer = useContext(DrawerStatusContext) !== undefined;

  if (!hasDrawer) return <View className="w-8" />;

  return (
    <IconButton
      icon={<Menu size={20} color={colors.neutral.DEFAULT} />}
      onPress={() => navigation.dispatch(DrawerActions.openDrawer())}
      variant="ghost"
      size="sm"
      accessibilityLabel="Open menu"
    />
  );
}
