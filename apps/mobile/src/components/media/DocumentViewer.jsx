import React, { useState } from "react";
import { Platform, View } from "react-native";
import { WebView } from "react-native-webview";
import { FileText } from "lucide-react-native";

// Theme
import { useTheme } from "@theme/useTheme";

// Components
import GlassCard from "@components/ui/glass/GlassCard";
import Text from "@components/ui/text/Text";
import Button, { ButtonText } from "@components/ui/button/Button";

const CAN_SHOW_PDF = Platform.OS === "ios";

/**
 * PDF preview. iOS shows the file here once it is on the phone. The web view of Android cannot show PDF files, so
 * there it opens in the user's PDF app.
 *
 * @param {string|null} localUri  the file's copy on this phone
 * @param {boolean} isBusy  the file is being downloaded or opened
 * @param {() => void} onDownload
 * @param {() => void} onOpen  downloads the file if necessary and opens it in another app
 */
export default function DocumentViewer({ localUri = null, isBusy = false, onDownload = () => {}, onOpen = () => {} }) {
  const { colors } = useTheme();
  const [hasFailed, setHasFailed] = useState(false);
  const canShow = CAN_SHOW_PDF && !hasFailed;

  if (canShow && localUri) {
    return (
      <View className="w-full h-[70vh]">
        <WebView
          source={{ uri: localUri }}
          originWhitelist={["file://*"]}
          allowingReadAccessToURL={localUri}
          onError={() => setHasFailed(true)}
        />
      </View>
    );
  }

  return (
    <GlassCard className="m-4">
      <View className="items-center gap-3">
        <FileText size={40} color={colors.danger.DEFAULT} />
        <Text size="sm" className="text-secondary text-center">
          {canShow ? "The PDF is downloaded before it is shown." : "The PDF opens in another app on this phone."}
        </Text>
        <Button onPress={canShow ? onDownload : onOpen} disabled={isBusy}>
          <ButtonText>{isBusy ? "Opening…" : "Open PDF"}</ButtonText>
        </Button>
      </View>
    </GlassCard>
  );
}
