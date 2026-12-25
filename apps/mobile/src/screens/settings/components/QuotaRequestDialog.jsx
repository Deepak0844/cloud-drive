import React, { useState, useEffect } from "react";
import { View, Pressable, TextInput } from "react-native";
import { ByteMultipliers } from "@shared-constants";

// Rtk
import { useRequestQuotaMutation } from "@api/quotaApi";

// Theme
import { useTheme } from "@theme/useTheme";

// Components
import { Dialog } from "@components/ui/alert-dialog/AlertDialog";
import Text from "@components/ui/text/Text";

// Added to the present storage; the web app allows 1 to 100 GB
const SIZE_OPTIONS_GB = [10, 25, 50, 100];

export default function QuotaRequestDialog({ visible = false, onClose = () => {} }) {
  const { colors } = useTheme();
  const [requestQuota, { isLoading }] = useRequestQuotaMutation();

  const [selectedGb, setSelectedGb] = useState(null);
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const [success, setSuccess] = useState(false);

  useEffect(() => {
    if (visible) {
      setSelectedGb(null);
      setReason("");
      setError("");
      setSuccess(false);
    }
  }, [visible]);

  async function handleConfirm() {
    setError("");
    if (!selectedGb) {
      setError("Pick a storage size");
      return;
    }
    if (!reason.trim()) {
      setError("Please provide a reason");
      return;
    }
    try {
      await requestQuota({ requested_bytes: selectedGb * ByteMultipliers.GB, reason: reason.trim() }).unwrap();
      setSuccess(true);
      setTimeout(onClose, 1200);
    } catch (ex) {
      setError(ex?.data?.message ?? "Could not submit request — try again");
    }
  }

  return (
    <Dialog
      isOpen={visible}
      onClose={onClose}
      size="md"
      title="Request Additional Storage"
      contentClassName="bg-surface rounded-2xl p-2"
      footerClassName="gap-3 mt-2"
      onCancel={onClose}
      onConfirm={handleConfirm}
      confirmLabel="Send Request"
      confirmDisabled={isLoading || success || !selectedGb}
      confirmLoading={isLoading}
    >
      <View className="gap-3">
        <View className="flex-row flex-wrap gap-2">
          {SIZE_OPTIONS_GB.map((gb) => {
            const selected = selectedGb === gb;
            return (
              <Pressable
                key={gb}
                onPress={() => setSelectedGb(gb)}
                className={`h-9 px-3 rounded-full border items-center justify-center ${selected ? "bg-primary-subtle border-primary" : "border-border"}`}
              >
                <Text size="xs" bold className={selected ? "text-primary-light" : undefined}>
                  +{gb} GB
                </Text>
              </Pressable>
            );
          })}
        </View>
        <TextInput
          value={reason}
          onChangeText={setReason}
          placeholder="Reason"
          placeholderTextColor={colors.surface.textDisabled}
          multiline
          numberOfLines={3}
          className="border border-border rounded-md px-md py-[10px] text-sm text-neutral min-h-[72px]"
          style={{ textAlignVertical: "top" }}
        />
        {error.length > 0 ? (
          <Text size="xs" className="text-danger">
            {error}
          </Text>
        ) : null}
        {success ? (
          <Text size="xs" className="text-success">
            Request submitted — an admin will review it
          </Text>
        ) : null}
      </View>
    </Dialog>
  );
}
