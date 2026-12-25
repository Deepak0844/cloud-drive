import React, { useState } from "react";
import { View, Platform, Pressable, ScrollView, TextInput } from "react-native";
import DateTimePicker from "@react-native-community/datetimepicker";
import { X } from "lucide-react-native";

// Constants
import { ByteMultipliers } from "@shared-constants";

// Utils
import { DateUtils } from "@shared-utils/utils";

// Theme
import { useTheme } from "@theme/useTheme";

// Components
import Text from "@components/ui/text/Text";
import Button, { ButtonText } from "@components/ui/button/Button";
import IconButton from "@components/ui/icon-button/IconButton";
import { FILE_CATEGORIES, DATE_PRESETS, OWN_RANGE, presetToRange, toDateRange } from "./searchFilters";

const { MB } = ByteMultipliers;

function SectionLabel({ children }) {
  return (
    <Text size="2xs" bold className="text-secondary uppercase tracking-widest mb-2">
      {children}
    </Text>
  );
}

function Pill({ label, selected = false, onPress = () => {} }) {
  return (
    <Pressable
      onPress={onPress}
      className={`h-8 px-3 rounded-full border items-center justify-center ${selected ? "bg-primary-subtle border-primary" : "border-border"}`}
    >
      <Text size="xs" bold className={selected ? "text-primary-light" : "text-secondary"}>
        {label}
      </Text>
    </Pressable>
  );
}

function DateField({ label, date = null, isOpen = false, onPress = () => {}, onClear = () => {} }) {
  const { colors } = useTheme();
  const text = date ? DateUtils.convertTimestampToDateFormat(date, "MMM D, YYYY") : "Any day";

  return (
    <View
      className={`flex-1 h-10 flex-row items-center border rounded-md ${isOpen || date ? "border-primary" : "border-border"}`}
    >
      <Pressable
        onPress={onPress}
        accessibilityRole="button"
        accessibilityLabel={`${label}: ${text}`}
        className="flex-1 h-full justify-center px-md"
      >
        <Text size="sm" className={date ? "" : "text-secondary"} numberOfLines={1}>
          {date ? text : label}
        </Text>
      </Pressable>
      {date ? (
        <IconButton
          icon={<X size={14} color={colors.neutral.DEFAULT} />}
          onPress={onClear}
          size="sm"
          accessibilityLabel={`Clear ${label}`}
        />
      ) : null}
    </View>
  );
}

/**
 * Advanced-filter panel for the search screen. The draft lives here and starts with `filters`, so the panel is mounted
 * only while it is open. `onApply` receives server-ready params:
 * { category?, startDate?, endDate?, minSize?, maxSize?, tag? } (sizes in bytes) and `datePreset`, which names the
 * chosen range.
 */
export default function SearchFiltersPanel({ filters = {}, onApply = () => {}, onClear = () => {} }) {
  const { colors, colorScheme } = useTheme();
  const hasOwnRange = filters.datePreset === OWN_RANGE;
  const [category, setCategory] = useState(filters.category ?? null);
  const [datePreset, setDatePreset] = useState(hasOwnRange ? null : (filters.datePreset ?? null));
  const [days, setDays] = useState({
    from: hasOwnRange && filters.startDate ? new Date(filters.startDate) : null,
    to: hasOwnRange && filters.endDate ? new Date(filters.endDate) : null,
  });
  const [openDay, setOpenDay] = useState(null); // "from" | "to" | null
  const [minMb, setMinMb] = useState(filters.minSize ? String(filters.minSize / MB) : "");
  const [maxMb, setMaxMb] = useState(filters.maxSize ? String(filters.maxSize / MB) : "");
  const [tag, setTag] = useState(filters.tag ?? "");

  const ownRange = toDateRange(days.from, days.to); // null: the end is before the start

  function handlePresetPress(key) {
    setDatePreset((prev) => (prev === key ? null : key));
    setDays({ from: null, to: null });
    setOpenDay(null);
  }

  function handleDayChange(day, date) {
    setDatePreset(null);
    setDays((prev) => ({ ...prev, [day]: date }));
  }

  function handleDayPicked(_event, date) {
    handleDayChange(openDay, date);
    // On Android the picker is a dialog that has closed by itself; on iOS the calendar stays until its field is tapped
    if (Platform.OS === "android") setOpenDay(null);
  }

  function handleApply() {
    const next = {};
    if (category) next.category = category;
    if (datePreset) {
      next.datePreset = datePreset;
      Object.assign(next, presetToRange(datePreset));
    } else if (days.from || days.to) {
      next.datePreset = OWN_RANGE;
      Object.assign(next, ownRange);
    }
    const min = parseFloat(minMb);
    const max = parseFloat(maxMb);
    if (!Number.isNaN(min) && min > 0) next.minSize = Math.round(min * MB);
    if (!Number.isNaN(max) && max > 0) next.maxSize = Math.round(max * MB);
    if (tag.trim()) next.tag = tag.trim();
    onApply(next);
  }

  const inputClassName = "border border-border rounded-md px-md py-sm text-sm text-neutral";

  return (
    <ScrollView
      className="grow-0 shrink-0 max-h-[75%] border-b border-border"
      contentContainerClassName="px-4 py-3 gap-4"
      keyboardShouldPersistTaps="handled"
      automaticallyAdjustKeyboardInsets
    >
      <View>
        <SectionLabel>File Type</SectionLabel>
        <View className="flex-row flex-wrap gap-2">
          {FILE_CATEGORIES.map(({ key, label }) => (
            <Pill
              key={key}
              label={label}
              selected={category === key}
              onPress={() => setCategory((prev) => (prev === key ? null : key))}
            />
          ))}
        </View>
      </View>

      <View className="gap-2">
        <View>
          <SectionLabel>Date Range</SectionLabel>
          <View className="flex-row flex-wrap gap-2">
            {DATE_PRESETS.map(({ key, label }) => (
              <Pill key={key} label={label} selected={datePreset === key} onPress={() => handlePresetPress(key)} />
            ))}
          </View>
        </View>
        <View className="flex-row items-center gap-2">
          <DateField
            label="First day"
            date={days.from}
            isOpen={openDay === "from"}
            onPress={() => setOpenDay((prev) => (prev === "from" ? null : "from"))}
            onClear={() => handleDayChange("from", null)}
          />
          <Text size="sm" className="text-secondary">
            —
          </Text>
          <DateField
            label="Last day"
            date={days.to}
            isOpen={openDay === "to"}
            onPress={() => setOpenDay((prev) => (prev === "to" ? null : "to"))}
            onClear={() => handleDayChange("to", null)}
          />
        </View>
        {openDay ? (
          <DateTimePicker
            key={openDay}
            mode="date"
            display={Platform.OS === "ios" ? "inline" : "default"}
            value={days[openDay] ?? new Date()}
            maximumDate={new Date()}
            onValueChange={handleDayPicked}
            onDismiss={() => setOpenDay(null)}
            themeVariant={colorScheme === "dark" ? "dark" : "light"}
            accentColor={colors.primary.DEFAULT}
          />
        ) : null}
        {ownRange ? null : (
          <Text size="xs" className="text-danger">
            The last day is before the first day.
          </Text>
        )}
      </View>

      <View>
        <SectionLabel>File Size (MB)</SectionLabel>
        <View className="flex-row items-center gap-2">
          <TextInput
            value={minMb}
            onChangeText={setMinMb}
            placeholder="Min"
            accessibilityLabel="Smallest size in MB"
            placeholderTextColor={colors.surface.textDisabled}
            keyboardType="numeric"
            className={`${inputClassName} flex-1`}
          />
          <Text size="sm" className="text-secondary">
            —
          </Text>
          <TextInput
            value={maxMb}
            onChangeText={setMaxMb}
            placeholder="Max"
            accessibilityLabel="Largest size in MB"
            placeholderTextColor={colors.surface.textDisabled}
            keyboardType="numeric"
            className={`${inputClassName} flex-1`}
          />
        </View>
      </View>

      <View>
        <SectionLabel>Tag</SectionLabel>
        <TextInput
          value={tag}
          onChangeText={setTag}
          placeholder="Exact tag"
          accessibilityLabel="Tag"
          placeholderTextColor={colors.surface.textDisabled}
          autoCapitalize="none"
          autoCorrect={false}
          className={inputClassName}
        />
      </View>

      <View className="flex-row gap-2">
        <Button variant="outline" className="flex-1" onPress={onClear}>
          <ButtonText>Clear all</ButtonText>
        </Button>
        <Button className="flex-[2]" onPress={handleApply} disabled={!ownRange}>
          <ButtonText>Apply Filters</ButtonText>
        </Button>
      </View>
    </ScrollView>
  );
}
