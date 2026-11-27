import type { GenBaseDisplay } from "./GenBaseResults";

const pythonBody = String.raw`import base64
import json
import os
import re
import shutil
import ssl
import sys
import tempfile
import time
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path

QUERY = json.loads(base64.b64decode("__QUERY__"))
BASE = "https://ngdc.cncb.ac.cn/genbase"
PAGE_SIZE = 10
LIMIT = 100000
MAX_WORKERS = 4  # Concurrent accession downloads; each downloads FASTA then GBF.
started = time.perf_counter()
color = sys.stdout.isatty() and "NO_COLOR" not in os.environ
if color and os.name == "nt":
    try:
        import ctypes
        kernel = ctypes.windll.kernel32
        kernel.GetStdHandle.restype = ctypes.c_void_p
        handle = ctypes.c_void_p(kernel.GetStdHandle(-11))
        mode = ctypes.c_ulong()
        color = bool(kernel.GetConsoleMode(handle, ctypes.byref(mode)) and kernel.SetConsoleMode(handle, mode.value | 4))
    except Exception:
        color = False
context = ssl.create_default_context()
try:
    import truststore
    context = truststore.SSLContext(ssl.PROTOCOL_TLS_CLIENT)
except ImportError:
    pass

def get_bytes(url):
    request = urllib.request.Request(url, headers={"Accept": "*/*", "X-Requested-With": "XMLHttpRequest", "User-Agent": "Mozilla/5.0", "Referer": BASE + "/search/advanced/detail"})
    with urllib.request.urlopen(request, context=context, timeout=180) as response:
        return response.read()

root = Path(tempfile.mkdtemp(prefix="genbase_download_", dir=Path.cwd())).resolve()
failed = []
failed_pages = []
seen = set()
processed = 0
success = 0
target = None
last_update = 0.0
previous_width = 0

def show_progress(force=False):
    global last_update, previous_width
    now = time.perf_counter()
    if not force and now - last_update < 0.1:
        return
    last_update = now
    ratio = processed / target if target else 0
    suffix = f" {ratio:5.1%} {processed}/{target or 0} | OK {success} FAIL {len(failed)}"
    columns = max(2, shutil.get_terminal_size((80, 20)).columns)
    width = max(1, min(24, columns - len(suffix) - 3))
    filled = min(width, int(width * ratio))
    line = ("[" + "=" * filled + " " * (width - filled) + "]" + suffix)[:columns - 1]
    rendered = "\033[32m" + line + "\033[0m" if color else line
    sys.stdout.write("\r" + rendered + " " * max(0, previous_width - len(line)))
    sys.stdout.flush()
    previous_width = len(line)

def download_accession(accession):
    directory = root / accession
    try:
        directory.mkdir()
    except Exception:
        return False
    complete = True
    for format_name in ("fasta", "gbf"):
        try:
            content = get_bytes(BASE + "/api/file/" + format_name + "?" + urllib.parse.urlencode({"acc": accession}))
            if not content.strip() or (format_name == "fasta" and not content.lstrip().startswith(b">")) or (format_name == "gbf" and not content.lstrip().startswith(b"LOCUS")):
                raise ValueError()
            (directory / f"{accession}.{format_name}").write_bytes(content)
        except Exception:
            complete = False
    return complete

for page in range(1, 10001):
    params = {**QUERY, "page": page, "length": PAGE_SIZE}
    try:
        result = json.loads(get_bytes(BASE + "/search/advanced/query?" + urllib.parse.urlencode(params)))
        items = result["data"]
        total = result["totalHits"]
        if not isinstance(items, list) or type(total) is not int or total < 0:
            raise ValueError()
    except Exception:
        failed_pages.append(str(page))
        break
    if target is None:
        target = min(total, LIMIT)
        show_progress(force=True)
    if processed >= target or not items:
        break
    with ThreadPoolExecutor(max_workers=MAX_WORKERS) as executor:
        futures = {}
        for item in items[:target - processed]:
            accession = item.get("accession") if isinstance(item, dict) else None
            if not isinstance(accession, str) or not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_.-]*", accession):
                processed += 1
                if isinstance(accession, str):
                    failed.append(accession.replace("\n", " ").replace("\r", " "))
                show_progress()
                continue
            if accession in seen:
                processed += 1
                show_progress()
                continue
            seen.add(accession)
            futures[executor.submit(download_accession, accession)] = accession
        for future in as_completed(futures):
            processed += 1
            if future.result():
                success += 1
            else:
                failed.append(futures[future])
            show_progress()
    if processed >= target or len(items) < PAGE_SIZE:
        break
(root / "failed_accessions.txt").write_text("\n".join(failed), encoding="utf-8")
(root / "failed_pages.txt").write_text("\n".join(failed_pages), encoding="utf-8")
show_progress(force=True)
print()
if failed_pages:
    print(f"Query page {failed_pages[0]} failed. Stopped pagination; no retry.", flush=True)
print("Creating ZIP...", flush=True)
archive = shutil.make_archive(str(root), "zip", root_dir=root.parent, base_dir=root.name)
print(f"Finished. Complete: {success}; failed: {len(failed)}; processed: {processed}/{target or 0}")
print(f"ZIP: {archive}")
print(f"Files: {root}")
print(f"Elapsed: {time.perf_counter() - started:.1f}s")
`;

const shellBody = String.raw`#!/usr/bin/env bash
# Requires Bash, curl, jq and zip. No request is retried.
set -u
started=$SECONDS
MAX_WORKERS=4  # Maximum concurrent accession downloads.
for command_name in curl jq zip; do
  command -v "$command_name" >/dev/null || { echo "Missing dependency: $command_name" >&2; exit 1; }
done
base='https://ngdc.cncb.ac.cn/genbase'
query=__QUERY__
root=$(mktemp -d "$PWD/genbase_download_XXXXXXXX") || exit 1
failed="$root/failed_accessions.txt"
failed_pages="$root/failed_pages.txt"
: > "$failed"
: > "$failed_pages"
processed=0
success=0
target=0
green=''
reset=''
if [[ -t 1 && "${"${"}TERM:-}" != dumb && ! -v NO_COLOR ]]; then
  green=$'\033[32m'
  reset=$'\033[0m'
fi
previous_width=0
last_update=-1
show_progress() {
  local force=${"${"}1:-0} percent=0 columns=${"${"}COLUMNS:-80} width filled bar line
  # Limit terminal writes to once per second, plus the initial and final states.
  ((force == 0 && SECONDS == last_update)) && return
  last_update=$SECONDS
  ((target > 0)) && percent=$((processed * 100 / target))
  local suffix=" $percent% $processed/$target | OK $success FAIL $failures"
  width=$((columns - ${"${"}#suffix} - 3))
  ((width > 24)) && width=24
  ((width < 1)) && width=1
  filled=$((width * percent / 100))
  printf -v bar '%*s' "$filled" ''
  bar=${"${"}bar// /=}
  printf -v line '[%s%*s]%s' "$bar" "$((width - filled))" '' "$suffix"
  line=${"${"}line:0:$((columns > 1 ? columns - 1 : 1))}
  printf '\r%s%s%s%*s' "$green" "$line" "$reset" "$((previous_width > ${"${"}#line} ? previous_width - ${"${"}#line} : 0))" ''
  previous_width=${"${"}#line}
}
failures=0
download_accession() {
  local accession=$1 directory="$root/$1" complete=1 format_name path prefix
  mkdir -p "$directory" 2>/dev/null || return 1
  for format_name in fasta gbf; do
    path="$directory/$accession.$format_name"
    if curl --silent --fail --max-time 180 --get "$base/api/file/$format_name" -H 'User-Agent: Mozilla/5.0' -H "Referer: $base/search/advanced/detail" --data-urlencode "acc=$accession" -o "$path" 2>/dev/null; then
      prefix='>'
      [[ "$format_name" == gbf ]] && prefix='LOCUS'
      if [[ ! -s "$path" ]] || ! grep -q "^$prefix" "$path"; then
        rm -f "$path"
        complete=0
      fi
    else
      rm -f "$path"
      complete=0
    fi
  done
  ((complete))
}
pids=()
pending_accessions=()
collect_one() {
  if wait "${"${"}pids[0]}"; then
    success=$((success + 1))
  else
    printf '%s\n' "${"${"}pending_accessions[0]}" >> "$failed"
    failures=$((failures + 1))
  fi
  processed=$((processed + 1))
  pids=("${"${"}pids[@]:1}")
  pending_accessions=("${"${"}pending_accessions[@]:1}")
  show_progress
}
declare -A seen
for ((page=1; page<=10000; page++)); do
  response="$root/.page.json"
  if ! curl --silent --fail --max-time 180 --get "$base/search/advanced/query" \
    -H 'X-Requested-With: XMLHttpRequest' -H 'User-Agent: Mozilla/5.0' -H "Referer: $base/search/advanced/detail" \
__PARAMS__
    --data-urlencode "page=$page" --data-urlencode 'length=10' -o "$response" 2>/dev/null; then
    printf '%s\n' "$page" >> "$failed_pages"
    break
  fi
  if ! jq -e '(.data | type == "array") and (.totalHits | type == "number") and (.totalHits >= 0) and (.totalHits == (.totalHits | floor))' "$response" >/dev/null 2>&1; then
    printf '%s\n' "$page" >> "$failed_pages"
    break
  fi
  if ((page == 1)); then
    total=$(jq -r '.totalHits' "$response")
    target=$((total < 100000 ? total : 100000))
    show_progress 1
  fi
  count=$(jq '.data | length' "$response")
  ((processed >= target || count == 0)) && break
  page_remaining=$((target - processed))
  page_seen=0
  while IFS= read -r accession; do
    ((page_seen >= page_remaining)) && break
    page_seen=$((page_seen + 1))
    if [[ ! "$accession" =~ ^[A-Za-z0-9][A-Za-z0-9_.-]*$ ]]; then
      processed=$((processed + 1))
      [[ -n "$accession" ]] && printf '%s\n' "$accession" >> "$failed"
      failures=$(wc -l < "$failed")
      show_progress
      continue
    fi
    if [[ -n "__SEEN__" ]]; then
      processed=$((processed + 1))
      show_progress
      continue
    fi
    seen["$accession"]=1
    download_accession "$accession" &
    pids+=("$!")
    pending_accessions+=("$accession")
    ((${"${"}#pids[@]} >= MAX_WORKERS)) && collect_one
  done < <(jq -r '.data[] | if type == "object" then (.accession // "") else "" end' "$response")
  while ((${"${"}#pids[@]})); do collect_one; done
  ((processed >= target || count < 10)) && break
done
rm -f "$root/.page.json"
show_progress 1
printf '\n'
if [[ -s "$failed_pages" ]]; then
  echo "Query page $page failed. Stopped pagination; no retry."
fi
echo 'Creating ZIP...'
archive="$root.zip"
(cd "$(dirname "$root")" && zip -qr "$archive" "$(basename "$root")") || exit 1
echo "Finished. Complete: $success; failed: $failures; processed: $processed/$target"
echo "ZIP: $archive"
echo "Files: $root"
echo "Elapsed: $((SECONDS - started))s"
`;

function shellQuote(value: string): string {
  return "'" + value.replaceAll("'", "'\"'\"'") + "'";
}

export function buildGenBaseScript(
  content: GenBaseDisplay,
  language: "python" | "curl",
): string {
  const query = {
    term: content.result.term,
    dataTypeName: content.result.data_type,
    sortField: "date",
    sortRule: content.sort_rule,
    searchType: "2",
    seqLength1: "",
    seqLength2: "",
    updateDate1: "",
    updateDate2: "",
    speciesName: "",
    moleculeTypeName: "",
    dataSource: "",
    ...content.result.filters,
  };
  if (language === "python") {
    const bytes = new TextEncoder().encode(JSON.stringify(query));
    const encoded = btoa(
      Array.from(bytes, (byte) => String.fromCharCode(byte)).join(""),
    );
    return pythonBody.replace("__QUERY__", encoded);
  }
  const params = Object.entries(query)
    .map(
      ([key]) =>
        `    --data-urlencode "${key}=$(printf '%s' "$query" | jq -r '.${key}')" \\`,
    )
    .join("\n");
  return shellBody
    .replace("__QUERY__", () => shellQuote(JSON.stringify(query)))
    .replace("__PARAMS__", params)
    .replace("__SEEN__", "${seen[$accession]+yes}");
}
