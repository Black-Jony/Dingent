"use client";

import { DownloadScriptDialog } from "./DownloadScriptDialog";
import { buildGenBaseScript } from "./genbase-script";
import type { GenBaseDisplay } from "./GenBaseResults";

export function GenBaseScriptDialog({ content }: { content: GenBaseDisplay }) {
  return (
    <DownloadScriptDialog
      buildScript={(language) => buildGenBaseScript(content, language)}
      filenamePrefix="genbase"
      descriptionKey="scriptDescription"
    />
  );
}
