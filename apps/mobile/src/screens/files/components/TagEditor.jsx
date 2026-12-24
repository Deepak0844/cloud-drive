import React, { useState } from "react";
import { View, Pressable } from "react-native";
import { X } from "lucide-react-native";

// Rtk
import { useUpdateFileTagsMutation } from "@api/fileApi";
import { useUpdateFolderTagsMutation } from "@api/folderApi";

// Theme
import { useTheme } from "@theme/useTheme";

// Components
import Text from "@components/ui/text/Text";
import { Input, InputField } from "@components/ui/input/Input";

/**
 * Adds and removes the tags of a file or folder. Every change is saved at once.
 *
 * @param {{ id: string, type?: "file"|"folder", tags?: string[] }} item
 * @param {(tags: string[]) => void} [onTagsChange] - called with the saved tags, for callers that keep their own copy
 *   of the item
 */
export default function TagEditor({ item = {}, onTagsChange = () => {} }) {
  const { colors } = useTheme();
  const [newTag, setNewTag] = useState("");
  // The item passed in stays the old one until its list has loaded again
  const [saved, setSaved] = useState(null);
  const [updateFileTags, fileUpdate] = useUpdateFileTagsMutation();
  const [updateFolderTags, folderUpdate] = useUpdateFolderTagsMutation();

  const isFolder = item.type === "folder";
  const { isLoading, isError } = isFolder ? folderUpdate : fileUpdate;
  const tags = saved?.id === item.id ? saved.tags : (item.tags ?? []);

  async function saveTags(nextTags) {
    const updateTags = isFolder ? updateFolderTags : updateFileTags;
    const { data } = await updateTags({ id: item.id, tags: nextTags });
    if (!data) return false;
    setSaved({ id: item.id, tags: data.tags });
    onTagsChange(data.tags);
    return true;
  }

  async function handleAdd() {
    const tag = newTag.trim();
    if (!tag) return;
    if (tags.includes(tag) || (await saveTags([...tags, tag]))) setNewTag("");
  }

  return (
    <View className="gap-2">
      <Input className="h-10" isDisabled={isLoading}>
        <InputField
          placeholder="Add a tag"
          aria-label="Add a tag"
          value={newTag}
          onChangeText={setNewTag}
          onSubmitEditing={handleAdd}
          editable={!isLoading}
          autoCapitalize="none"
          returnKeyType="done"
          submitBehavior="submit"
        />
      </Input>
      {isError ? (
        <Text size="xs" className="text-danger">
          The tags could not be saved. Try again.
        </Text>
      ) : null}
      {tags.length > 0 ? (
        <View className="flex-row flex-wrap gap-2">
          {tags.map((tag) => (
            <Pressable
              key={tag}
              onPress={() => saveTags(tags.filter((other) => other !== tag))}
              disabled={isLoading}
              hitSlop={4}
              accessibilityRole="button"
              accessibilityLabel={`Remove tag ${tag}`}
              className="h-7 px-2.5 rounded-full border flex-row items-center gap-1 bg-primary-subtle border-primary"
            >
              <Text size="xs" bold className="text-primary-light">
                {tag}
              </Text>
              <X size={11} color={colors.primary.light} />
            </Pressable>
          ))}
        </View>
      ) : null}
    </View>
  );
}
