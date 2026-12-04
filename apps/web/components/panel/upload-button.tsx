"use client";

import { useRef, type ComponentProps } from "react";

import { Button } from "@/components/ui/button";
import { PICTURE_TYPES } from "@/lib/pictures";

/** A button that opens the file chooser for pictures. */
export function UploadButton({ onFiles, multiple = true, ...props }: Omit<ComponentProps<typeof Button>, "onClick" | "type"> & { onFiles: (files: File[]) => void; multiple?: boolean }) {
  const input = useRef<HTMLInputElement>(null);
  return <>
    <Button type="button" onClick={() => input.current?.click()} {...props} />
    <input
      ref={input}
      type="file"
      accept={PICTURE_TYPES}
      multiple={multiple}
      hidden
      onChange={(event) => {
        const files = [...(event.target.files ?? [])];
        // Emptied so that choosing the same file again still counts.
        event.target.value = "";
        if (files.length) onFiles(files);
      }}
    />
  </>;
}
