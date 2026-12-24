import NetInfo from "@react-native-community/netinfo";
import * as Battery from "expo-battery";

// Store
import Store from "@store";

/**
 * True when the user's settings allow a photo to be backed up right now.
 *
 * @returns {Promise<boolean>}
 */
export async function canBackUpNow() {
  const { enabled, wifiOnly, chargingOnly } = Store.getState().photoBackup;
  if (!enabled) return false;
  if (wifiOnly && (await NetInfo.fetch()).type !== "wifi") return false;
  if (!chargingOnly) return true;
  const state = await Battery.getBatteryStateAsync();
  return state === Battery.BatteryState.CHARGING || state === Battery.BatteryState.FULL;
}
