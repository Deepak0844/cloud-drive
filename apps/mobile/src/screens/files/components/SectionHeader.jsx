import React from "react";

// Components
import Text from "@components/ui/text/Text";

export default function SectionHeader({ title = "" }) {
  return (
    <Text size="xs" className="text-secondary uppercase tracking-widest px-4 pt-4 pb-1 font-semibold">
      {title}
    </Text>
  );
}
