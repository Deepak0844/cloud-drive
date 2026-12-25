import { Platform } from "react-native";
import * as FileSystem from "expo-file-system/legacy";
import * as IntentLauncher from "expo-intent-launcher";
import * as Sharing from "expo-sharing";

const FLAG_GRANT_READ_URI_PERMISSION = 1;

/**
 * Opens a file that is on this phone. Android starts the app the user has for this type, or shows the share sheet
 * if there is none. iOS always shows the share sheet, which offers the apps that can open the file.
 *
 * @param {string} uri  file:// address
 * @param {string|null} mimeType
 * @param {string} name  title of the share sheet on Android
 */
export async function openFile(uri, mimeType, name) {
  if (Platform.OS !== "android") {
    // Without the type: iOS would add a second extension to the name
    await Sharing.shareAsync(uri);
    return;
  }

  const type = mimeType ?? "*/*";
  const contentUri = await FileSystem.getContentUriAsync(uri);
  try {
    await IntentLauncher.startActivityAsync("android.intent.action.VIEW", {
      data: contentUri,
      type,
      flags: FLAG_GRANT_READ_URI_PERMISSION,
    });
  } catch {
    // No app for this type is installed
    await Sharing.shareAsync(uri, { mimeType: type, dialogTitle: name });
  }
}
