const worker = String.raw`import base64
import json
import os
import re
import shutil
import ssl
import subprocess
import sys
import tempfile
import time
import urllib.parse
import urllib.request
import zipfile
from concurrent.futures import ThreadPoolExecutor, as_completed
from html import unescape
from html.parser import HTMLParser
from pathlib import Path

QUERY = json.loads(base64.b64decode("__QUERY__"))
TRANSPORT = "__TRANSPORT__"
ENDPOINT = "https://ngdc.cncb.ac.cn/gwh/gwhSearch/api"
PAGE_SIZE = 10
LIMIT = 100000
MAX_WORKERS = 4  # Concurrent assembly downloads, configurable.
started = time.perf_counter()
if TRANSPORT == "curl" and not shutil.which("curl"):
    raise SystemExit("curl is required")
context = ssl.create_default_context()
try:
    import truststore
    context = truststore.SSLContext(ssl.PROTOCOL_TLS_CLIENT)
except ImportError:
    pass

def fetch(url, path=None, timeout=1800):
    if TRANSPORT == "curl":
        args = ["curl", "--fail", "--silent", "--show-error", "--max-time", str(timeout), "--proto", "=https", "--header", "X-Requested-With: XMLHttpRequest"]
        if path is not None:
            args += ["--output", str(path)]
        result = subprocess.run(args + ["--url", url], stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
        if result.returncode:
            raise OSError("Download failed")
        return result.stdout
    request = urllib.request.Request(url, headers={"X-Requested-With": "XMLHttpRequest", "User-Agent": "Mozilla/5.0"})
    with urllib.request.urlopen(request, context=context, timeout=timeout) as response:
        if path is None:
            return response.read()
        with path.open("wb") as output:
            shutil.copyfileobj(response, output, 1024 * 1024)

def safe_name(value, fallback):
    value = re.sub(r'[\x00-\x1f<>:"/\\|?*]', "_", value).strip(" .")[:180]
    if not value or re.fullmatch(r"(?i:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\..*)?", value):
        return fallback
    return value

def plain(value):
    return unescape(re.sub(r"<[^>]+>", "", str(value or "")))

class Links(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.urls = []
    def handle_starttag(self, tag, attrs):
        href = dict(attrs).get("href") if tag.lower() == "a" else None
        if href and href not in self.urls:
            url = urllib.parse.urlsplit(href)
            if url.scheme != "https" or url.hostname != "download.cncb.ac.cn" or url.username or url.password or url.port not in (None, 443) or not url.path.startswith(("/assembly/", "/gwh/")) or any(c in href for c in "\r\n\x00\\") or any(p in (".", "..") for p in urllib.parse.unquote(url.path).split("/")):
                raise ValueError("Invalid file link")
            self.urls.append(href)

root = Path(tempfile.mkdtemp(prefix="gwh_download_", dir=Path.cwd())).resolve()
failed = []
failed_pages = []
processed = success = 0
target = None
seen = set()
directories = set()
last_update = 0.0
previous_width = 0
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

def download_assembly(item, directory):
    directory.mkdir()
    parser = Links()
    try:
        parser.feed(item.get("attrs", {}).get("download") or "")
    except Exception:
        return False
    complete = bool(parser.urls)
    filenames = set()
    for index, url in enumerate(parser.urls, 1):
        name = safe_name(urllib.parse.unquote(urllib.parse.urlsplit(url).path.rsplit("/", 1)[-1]), f"file_{index}")
        while name.casefold() in filenames:
            name = f"{index}_{name}"
        filenames.add(name.casefold())
        path = directory / name
        try:
            fetch(url, path)
            if path.stat().st_size == 0:
                raise ValueError("Empty file")
        except Exception:
            path.unlink(missing_ok=True)
            complete = False
    return complete

for page in range(1, 10001):
    params = {**QUERY, "page": page, "length": PAGE_SIZE}
    try:
        result = json.loads(fetch(ENDPOINT + "?" + urllib.parse.urlencode(params), timeout=45))
        items, total = result["data"], result["totalHits"]
        if not isinstance(items, list) or type(total) is not int or total < 0:
            raise ValueError("Invalid page")
    except Exception:
        failed_pages.append(str(page))
        break
    if target is None:
        target = min(total, LIMIT)
        show_progress(True)
    if processed >= target or not items:
        break
    with ThreadPoolExecutor(max_workers=MAX_WORKERS) as executor:
        futures = {}
        for index, item in enumerate(items[:target - processed]):
            if not isinstance(item, dict) or not isinstance(item.get("attrs"), dict):
                processed += 1
                failed.append(f"row_{(page - 1) * PAGE_SIZE + index + 1}")
                continue
            title = plain(item.get("title"))
            identity = plain(item["attrs"].get("accession")) or title or f"row_{(page - 1) * PAGE_SIZE + index + 1}"
            identity = identity.replace("\n", " ").replace("\r", " ")
            if identity in seen:
                processed += 1
                continue
            seen.add(identity)
            name = safe_name(title, f"assembly_{len(seen)}")
            unique, number = name, 2
            while unique.casefold() in directories:
                unique = f"{name}_{number}"
                number += 1
            directories.add(unique.casefold())
            futures[executor.submit(download_assembly, item, root / unique)] = identity
        for future in as_completed(futures):
            processed += 1
            try:
                complete = future.result()
            except Exception:
                complete = False
            if complete:
                success += 1
            else:
                failed.append(futures[future])
            show_progress()
    if processed >= target or len(items) < PAGE_SIZE:
        break
(root / "failed_assemblies.txt").write_text("\n".join(failed), encoding="utf-8")
(root / "failed_pages.txt").write_text("\n".join(failed_pages), encoding="utf-8")
show_progress(True)
print()
if failed_pages:
    print(f"Query page {failed_pages[0]} failed. Stopped pagination; no retry.")
print("Creating ZIP...", flush=True)
archive = str(root) + ".zip"
with zipfile.ZipFile(archive, "w", compression=zipfile.ZIP_STORED, allowZip64=True) as output:
    for path in root.rglob("*"):
        output.write(path, path.relative_to(root.parent))
print(f"Finished. Complete: {success}; failed: {len(failed)}; processed: {processed}/{target or 0}")
print(f"ZIP: {archive}")
print(f"Files: {root}")
print(f"Elapsed: {time.perf_counter() - started:.1f}s")
`;

export function buildGwhScript(
  query: Record<string, unknown>,
  language: "python" | "curl",
): string {
  const values: Record<string, unknown> = {
    exclude_unreleased: true,
    ...query,
  };
  const params = Object.fromEntries(
    Object.entries(values)
      .filter(
        ([key, value]) =>
          !["page", "length"].includes(key) &&
          value !== null &&
          value !== undefined &&
          value !== "",
      )
      .map(([key, value]) => [
        key,
        typeof value === "boolean"
          ? String(value)
          : typeof value === "string"
            ? value.trim()
            : value,
      ]),
  );
  const bytes = new TextEncoder().encode(JSON.stringify(params));
  const encoded = btoa(
    Array.from(bytes, (byte) => String.fromCharCode(byte)).join(""),
  );
  const source = worker
    .replace("__QUERY__", encoded)
    .replace("__TRANSPORT__", language === "curl" ? "curl" : "urllib");
  return language === "python"
    ? source
    : `#!/usr/bin/env bash\n# Requires Bash, Python 3 and curl. Python handles HTML, progress and ZIP.\npython3 - <<'GWH_DOWNLOAD_WORKER'\n${source}\nGWH_DOWNLOAD_WORKER\n`;
}
