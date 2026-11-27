"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";

export function DownloadScriptDialog({
  buildScript,
  filenamePrefix,
  descriptionKey,
  curlHelpKey = "scriptCurlHelp",
}: {
  buildScript: (language: "python" | "curl") => string;
  filenamePrefix: string;
  descriptionKey: "scriptDescription" | "gwhScriptDescription";
  curlHelpKey?: "scriptCurlHelp" | "gwhScriptCurlHelp";
}) {
  const t = useTranslations("Renderer");
  const common = useTranslations("Common");
  const [language, setLanguage] = useState<"python" | "curl">("python");
  const [copied, setCopied] = useState(false);
  const [copyFailed, setCopyFailed] = useState(false);
  const source = buildScript(language);
  // Preview can be pasted into Bash; the downloadable Python file contains pure Python.
  const marker = filenamePrefix.toUpperCase();
  const command =
    language === "python"
      ? `python3 - <<'${marker}_PYTHON'\n${source}\n${marker}_PYTHON\n`
      : `bash <<'${marker}_BASH'\n${source}\n${marker}_BASH\n`;

  async function copy() {
    try {
      await navigator.clipboard.writeText(command);
      setCopied(true);
      setCopyFailed(false);
    } catch {
      setCopyFailed(true);
    }
  }

  function download() {
    const url = URL.createObjectURL(
      new Blob([source], { type: "text/plain;charset=utf-8" }),
    );
    const link = document.createElement("a");
    link.href = url;
    link.download =
      language === "python"
        ? `${filenamePrefix}_download.py`
        : `${filenamePrefix}_download.sh`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 60000);
  }

  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button variant="outline" size="sm">
          {t("scriptTitle")}
        </Button>
      </DialogTrigger>
      <DialogContent className="flex max-h-[90svh] flex-col sm:max-w-5xl">
        <DialogHeader>
          <DialogTitle>{t("scriptTitle")}</DialogTitle>
          <DialogDescription>{t(descriptionKey)}</DialogDescription>
        </DialogHeader>
        <div className="flex flex-wrap items-center gap-3">
          <select
            aria-label={t("scriptLanguage")}
            value={language}
            onChange={(event) => {
              setLanguage(event.target.value as "python" | "curl");
              setCopied(false);
              setCopyFailed(false);
            }}
            className="h-9 rounded-md border bg-background px-3"
          >
            <option value="python">Python</option>
            <option value="curl">curl (Bash)</option>
          </select>
          <Button variant="outline" size="sm" onClick={() => void copy()}>
            {copied ? t("scriptCopied") : common("copy")}
          </Button>
          <Button size="sm" onClick={download}>
            {t("scriptSave")}
          </Button>
        </div>
        <p className="text-sm text-muted-foreground">
          {language === "python" ? t("scriptPythonHelp") : t(curlHelpKey)}
        </p>
        {copyFailed && (
          <p role="alert" className="text-sm text-destructive">
            {t("scriptCopyFailed")}
          </p>
        )}
        <pre
          className="min-h-0 flex-1 overflow-auto rounded-md border bg-muted p-4 text-xs"
          tabIndex={0}
          aria-label={t("scriptPreview")}
          dir="ltr"
        >
          <code>{command}</code>
        </pre>
      </DialogContent>
    </Dialog>
  );
}
