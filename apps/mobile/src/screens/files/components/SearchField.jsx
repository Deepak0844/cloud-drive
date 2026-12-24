import React, { useEffect, useState } from "react";
import { Search, X } from "lucide-react-native";

// Theme
import { useTheme } from "@theme/useTheme";

// Components
import IconButton from "@components/ui/icon-button/IconButton";
import { Input, InputField, InputSlot } from "@components/ui/input/Input";

const SEARCH_DELAY_MS = 400;

/**
 * Search field that reports the text once the user stops typing.
 *
 * @param {string} placeholder
 * @param {(term: string) => void} onSearch - must keep its identity between renders, for example a state setter
 * @param {string} [className]
 */
export default function SearchField({ placeholder = "Search...", onSearch = () => {}, className = "" }) {
  const { colors } = useTheme();
  const [text, setText] = useState("");

  useEffect(() => {
    const timer = setTimeout(() => onSearch(text.trim()), SEARCH_DELAY_MS);
    return () => clearTimeout(timer);
  }, [text, onSearch]);

  return (
    <Input className={`rounded-xl ${className}`}>
      <InputSlot className="pl-3">
        <Search size={16} color={colors.neutral.DEFAULT} />
      </InputSlot>
      <InputField
        placeholder={placeholder}
        aria-label={placeholder}
        value={text}
        onChangeText={setText}
        autoCapitalize="none"
        autoCorrect={false}
        returnKeyType="search"
      />
      {text.length > 0 ? (
        <IconButton
          icon={<X size={16} color={colors.neutral.DEFAULT} />}
          onPress={() => setText("")}
          size="sm"
          accessibilityLabel="Clear search"
        />
      ) : null}
    </Input>
  );
}
