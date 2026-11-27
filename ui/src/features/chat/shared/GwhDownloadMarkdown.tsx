import { Children, isValidElement, useId, type ReactNode } from "react";
import { Streamdown } from "streamdown";
import { twMerge } from "tailwind-merge";
import { Download } from "lucide-react";

const FILE_TYPES_ONLY = "仅显示文件类型";
const DOWNLOAD_BUTTON_CLASS =
  "inline-flex min-h-8 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-md border px-2.5 py-1.5 text-xs font-medium !no-underline";
const GWH_FILE_TYPES = new Set(["DNA", "GFF", "Feature", "CDS", "Protein"]);

export function shouldUseGwhDownloadMarkdown(content: string): boolean {
  return (
    content.includes("https://download.cncb.ac.cn/") ||
    content.includes(FILE_TYPES_ONLY)
  );
}

function getUnavailableFileTypes(text: string): string[] {
  const labels = text
    .trim()
    .replace(/\s*[（(]仅显示文件类型[）)]$/, "")
    .split(/[\s,，、·|]+/);
  return labels.every((label) => GWH_FILE_TYPES.has(label)) ? labels : [];
}

function isGwhFile(href?: string): boolean {
  if (!href) return false;
  try {
    const url = new URL(href);
    return (
      url.origin === "https://download.cncb.ac.cn" &&
      /^\/(assembly|gwh)\//.test(url.pathname) &&
      /\.(gz|zip)$/i.test(url.pathname)
    );
  } catch {
    return false;
  }
}

export function GwhDownloadMarkdown({
  content,
  inline = false,
}: {
  content: string;
  inline?: boolean;
}) {
  const downloadTarget = `gwh-download-${useId()}`;

  return (
    <div
      style={{
        width: inline ? "max-content" : "100%",
        maxWidth: inline ? undefined : "100%",
        minWidth: 0,
        contain: inline ? undefined : "inline-size",
      }}
    >
      <Streamdown
        mode="static"
        components={{
          ...(inline
            ? {
                p: ({ children }: { children?: ReactNode }) => (
                  <p className="flex w-max flex-nowrap items-center gap-1.5 whitespace-nowrap">
                    {children}
                  </p>
                ),
              }
            : {}),
          table: ({ children }) => (
            <div
              data-gwh-table-scroll
              tabIndex={0}
              style={{
                width: "100%",
                maxWidth: "100%",
                minWidth: 0,
                overflowX: "auto",
                overscrollBehaviorX: "contain",
                paddingBottom: 8,
                scrollbarWidth: "auto",
              }}
            >
              <table
                data-streamdown="table"
                className="border-collapse text-left"
                style={{
                  width: "max-content",
                  minWidth: "100%",
                  tableLayout: "auto",
                }}
              >
                {children}
              </table>
            </div>
          ),
          th: ({ children, align, colSpan, rowSpan }) => {
            const title = Children.toArray(children).join("").toLowerCase();
            const isOrganism = /生物|物种|organism/.test(title);
            const isAssembly = /组装名称|assembly name|^assembly$/.test(title);
            return (
              <th
                data-streamdown="table-header"
                className="px-4 py-3 text-left font-semibold whitespace-nowrap"
                style={{ minWidth: isOrganism ? 240 : isAssembly ? 220 : 140 }}
                align={align}
                colSpan={colSpan}
                rowSpan={rowSpan}
              >
                {children}
              </th>
            );
          },
          td: ({ children, className, align, colSpan, rowSpan }) => {
            const parts = Children.toArray(children);
            const items = parts.filter(
              (part) =>
                !(typeof part === "string" && /^[\s,，;；、·|]*$/.test(part)) &&
                !(isValidElement(part) && part.type === "br"),
            );
            const isDownloadCell =
              items.length > 0 &&
              items.every(
                (part) =>
                  isValidElement<{ href?: string }>(part) &&
                  isGwhFile(part.props.href),
              );
            const cellText = parts.every((part) => typeof part === "string")
              ? parts.join("")
              : "";
            const unavailableItems = cellText.includes(FILE_TYPES_ONLY)
              ? getUnavailableFileTypes(cellText)
              : [];

            return (
              <td
                className={twMerge("px-4 py-2 text-sm align-top", className)}
                style={{
                  minWidth: 140,
                  maxWidth:
                    isDownloadCell || unavailableItems.length > 0
                      ? undefined
                      : 320,
                  whiteSpace:
                    isDownloadCell || unavailableItems.length > 0
                      ? "nowrap"
                      : "normal",
                  wordBreak: "normal",
                  overflowWrap: "break-word",
                }}
                data-streamdown="table-cell"
                align={align}
                colSpan={colSpan}
                rowSpan={rowSpan}
              >
                {isDownloadCell ? (
                  <div className="flex w-max flex-nowrap items-center gap-1.5">
                    {items}
                  </div>
                ) : unavailableItems.length > 0 ? (
                  <div className="flex w-max flex-nowrap gap-1.5">
                    {Array.from(new Set(unavailableItems)).map((label) => (
                      <button
                        key={label}
                        type="button"
                        disabled
                        className={`${DOWNLOAD_BUTTON_CLASS} cursor-not-allowed bg-muted text-muted-foreground`}
                      >
                        <Download size={14} aria-hidden="true" />
                        {label}
                      </button>
                    ))}
                  </div>
                ) : (
                  children
                )}
              </td>
            );
          },
          a: ({ href, children }) => {
            const isDownload = isGwhFile(href);
            return (
              <a
                href={href}
                target={isDownload ? downloadTarget : "_blank"}
                rel={isDownload ? undefined : "noopener noreferrer"}
                referrerPolicy={isDownload ? "no-referrer" : undefined}
                download={isDownload || undefined}
                style={{
                  overflowWrap: "normal",
                  wordBreak: "normal",
                  whiteSpace:
                    !isDownload &&
                    typeof children === "string" &&
                    /^(?:GC[AF]_\d+\.\d+|PRJ[A-Z]+\d+|SAM[A-Z]*\d+)$/.test(
                      children,
                    )
                      ? "nowrap"
                      : undefined,
                }}
                className={
                  isDownload
                    ? `${DOWNLOAD_BUTTON_CLASS} border-border bg-primary/5 !text-primary hover:bg-primary/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring`
                    : "font-medium text-primary underline"
                }
              >
                {isDownload && <Download size={14} aria-hidden="true" />}
                {children}
              </a>
            );
          },
        }}
      >
        {content}
      </Streamdown>
      <iframe name={downloadTarget} hidden sandbox="allow-downloads" />
    </div>
  );
}
