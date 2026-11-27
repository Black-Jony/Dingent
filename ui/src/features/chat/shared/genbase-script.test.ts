// @vitest-environment node
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { buildGenBaseScript } from "./genbase-script";
import type { GenBaseDisplay } from "./GenBaseResults";

const content: GenBaseDisplay = {
  type: "genbase-search",
  title: "GenBase",
  sort_rule: "asc",
  result: {
    source: "GenBase",
    term: "(人类[Organism]) OR (O'Brien $() `value` $& $' $`)",
    data_type: "Protein",
    page: 9,
    page_size: 100,
    total: 12,
    has_next: false,
    items: [],
  },
};
const python =
  process.platform === "win32"
    ? path.resolve("../.venv/Scripts/python.exe")
    : "python3";

it("preserves all standalone filters in both download script languages", () => {
  const filters = {
    speciesName: "Animals",
    dataSource: "genbase",
    moleculeTypeName: "DNA",
    seqLength1: 10,
    seqLength2: 1000,
    updateDate1: "2024-01-01",
    updateDate2: "2025-12-31",
  };
  const filtered = {
    ...content,
    result: { ...content.result, term: "", filters },
  };
  const source = buildGenBaseScript(filtered, "python");
  const encoded = source.match(/base64\.b64decode\("([^"]+)"\)/)![1];
  expect(
    JSON.parse(Buffer.from(encoded, "base64").toString("utf8")),
  ).toMatchObject({ term: "", ...filters });
  const shell = buildGenBaseScript(filtered, "curl");
  for (const [key, value] of Object.entries(filters)) {
    expect(shell).toContain(JSON.stringify(key) + ":" + JSON.stringify(value));
    expect(shell).toContain(`--data-urlencode "${key}=`);
  }
});
const harness = String.raw`
import contextlib, io, json, pathlib, urllib.parse, urllib.request, zipfile, sys
payload = json.load(sys.stdin)
requests = []
def urlopen(request, **kwargs):
    url = urllib.parse.urlparse(request.full_url)
    params = urllib.parse.parse_qs(url.query, keep_blank_values=True)
    requests.append([url.path, params])
    if url.path.endswith('/query'):
        page = int(params['page'][0])
        if payload['scenario'] == 'query_failure' and page == 2:
            raise OSError('This reason must not appear in logs')
        start, stop = (0, 10) if page == 1 else (10, 12)
        result = {'totalHits': 12, 'data': [{'accession': f'A{i}.1'} for i in range(start, stop)]}
        return contextlib.closing(io.BytesIO(json.dumps(result).encode()))
    acc = params['acc'][0]
    if acc == 'A2.1' and url.path.endswith('/fasta'):
        raise OSError('This reason must not appear in logs')
    return contextlib.closing(io.BytesIO(b'>test\nACGT' if url.path.endswith('/fasta') else b'LOCUS test\n//'))
urllib.request.urlopen = urlopen
exec(compile(payload['source'], '<download>', 'exec'))
root = next(pathlib.Path.cwd().glob('genbase_download_*'))
archive = pathlib.Path(str(root) + '.zip')
with zipfile.ZipFile(archive) as z:
    names = z.namelist()
print('TEST_RESULT=' + json.dumps({'requests': requests, 'failed': (root/'failed_accessions.txt').read_text(), 'pages': (root/'failed_pages.txt').read_text(), 'names': names, 'root': root.name, 'zip': archive.exists()}))
`;

function run(scenario: string) {
  const cwd = mkdtempSync(path.join(tmpdir(), "genbase-script-test-"));
  try {
    const result = spawnSync(python, ["-c", harness], {
      cwd,
      input: JSON.stringify({
        source: buildGenBaseScript(content, "python"),
        scenario,
      }),
      encoding: "utf8",
    });
    expect(result.stderr).toBe("");
    expect(result.status).toBe(0);
    expect(result.stdout).not.toContain("This reason");
    return JSON.parse(result.stdout.split("TEST_RESULT=")[1]) as {
      requests: [string, Record<string, string[]>][];
      failed: string;
      pages: string;
      names: string[];
      root: string;
      zip: boolean;
    };
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}

describe("GenBase download scripts", () => {
  it("runs four Python downloads concurrently and finishes each page before querying the next", () => {
    const cwd = mkdtempSync(path.join(tmpdir(), "genbase-thread-test-"));
    const program = String.raw`
import contextlib, io, json, sys, threading, time, urllib.parse, urllib.request
source = json.load(sys.stdin)
lock = threading.Lock()
active = peak = completed = 0
workers = set()
def urlopen(request, **kwargs):
    global active, peak, completed
    url = urllib.parse.urlparse(request.full_url)
    query = urllib.parse.parse_qs(url.query)
    if url.path.endswith('/query'):
        page = int(query['page'][0])
        assert active == 0
        assert page == 1 or completed == 10
        start, stop = (0, 10) if page == 1 else (10, 12)
        body = json.dumps({'totalHits': 12, 'data': [{'accession': f'A{i}.1'} for i in range(start, stop)]}).encode()
    else:
        assert threading.current_thread() is not threading.main_thread()
        with lock:
            workers.add(threading.get_ident())
            active += 1
            peak = max(peak, active)
        time.sleep(0.02)
        with lock:
            active -= 1
            if url.path.endswith('/gbf'):
                completed += 1
        body = b'>test\nACGT' if url.path.endswith('/fasta') else b'LOCUS test\n//'
    return contextlib.closing(io.BytesIO(body))
urllib.request.urlopen = urlopen
exec(compile(source, '<download>', 'exec'))
assert MAX_WORKERS == 4
assert peak == 4, peak
assert completed == success == 12
assert not failed
`;
    try {
      const result = spawnSync(python, ["-c", program], {
        cwd,
        input: JSON.stringify(buildGenBaseScript(content, "python")),
        encoding: "utf8",
      });
      expect(result.stderr).toBe("");
      expect(result.status).toBe(0);
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  it("limits Bash background downloads to four and collects failed accessions in the parent", () => {
    const cwd = mkdtempSync(path.join(tmpdir(), "genbase-bash-thread-test-"));
    const mocks = String.raw`
curl() {
  local url='' output='' arg
  while (($#)); do
    case "$1" in
      -o) output=$2; shift 2;;
      https:*) url=$1; shift;;
      *) shift;;
    esac
  done
  if [[ "$url" == */query ]]; then printf '{}' > "$output"; return; fi
  if [[ "$url" == */fasta ]]; then
    printf 'start %s\n' "$BASHPID" >> events
    sleep 0.05
    [[ "$output" == */A2.1.fasta ]] && return 1
    printf '>test\nACGT' > "$output"
  else
    sleep 0.05
    printf 'LOCUS test\n//' > "$output"
    printf 'end %s\n' "$BASHPID" >> events
  fi
}
jq() {
  case "$*" in
    *'.data[]'*) printf 'A0.1\nA1.1\nA2.1\nA3.1\nA4.1\nA5.1\n';;
    *'.data | length'*) printf 6;;
    *'.totalHits'*) printf 6;;
    *) cat >/dev/null; printf value;;
  esac
}
zip() { : > "$2"; }
`;
    const bash =
      process.platform === "win32"
        ? "C:/Program Files/Git/bin/bash.exe"
        : "/bin/bash";
    try {
      const result = spawnSync(
        bash,
        [
          "-c",
          mocks +
            "\n" +
            buildGenBaseScript(content, "curl") +
            '\ncat events\ncat "$failed"',
        ],
        { cwd, encoding: "utf8" },
      );
      expect(result.stderr).toBe("");
      expect(result.status).toBe(0);
      expect(result.stdout).toContain("Complete: 5; failed: 1; processed: 6/6");
      expect(result.stdout).toContain("A2.1");
      let active = 0;
      let peak = 0;
      for (const event of result.stdout.matchAll(/^(start|end) \d+$/gm)) {
        active += event[1] === "start" ? 1 : -1;
        peak = Math.max(peak, active);
        expect(active).toBeGreaterThanOrEqual(0);
      }
      expect(active).toBe(0);
      expect(peak).toBe(4);
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  it("refreshes Python progress on one line and prints counts, ZIP path and elapsed time", () => {
    const cwd = mkdtempSync(path.join(tmpdir(), "genbase-progress-test-"));
    try {
      const result = spawnSync(python, ["-c", harness], {
        cwd,
        input: JSON.stringify({
          source: buildGenBaseScript(content, "python"),
          scenario: "files",
        }),
        encoding: "utf8",
      });
      expect(result.status).toBe(0);
      const output = result.stdout.split("TEST_RESULT=")[0];
      expect(output).toContain("\r[");
      expect(output).toContain("100.0% 12/12 | OK 11 FAIL 1");
      expect(output).toContain("Complete: 11; failed: 1");
      expect(output).toContain("ZIP: ");
      expect(output).toMatch(/Elapsed: \d+\.\ds/);
      expect(output.split("\n").length).toBeLessThan(9);
      expect(output).not.toContain("Page 1 |");
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  it("renders a green Python progress bar without newlines or wrapping", () => {
    const cwd = mkdtempSync(path.join(tmpdir(), "genbase-color-test-"));
    const program = String.raw`
import json, sys
source = json.load(sys.stdin).split('for page in range(1, 10001):')[0]
exec(compile(source, '<progress>', 'exec'))
color = True
target = 100
processed = 25
success = 24
failed = ['A0.1']
show_progress(force=True)
processed = 100
show_progress(force=True)
`;
    try {
      const result = spawnSync(python, ["-c", program], {
        cwd,
        input: JSON.stringify(buildGenBaseScript(content, "python")),
        encoding: "utf8",
      });
      expect(result.stderr).toBe("");
      expect(result.status).toBe(0);
      expect(result.stdout).toContain("\x1b[32m[======");
      expect(result.stdout).toContain("\x1b[0m");
      expect(result.stdout.split("\r")).toHaveLength(3);
      expect(result.stdout).not.toContain("\n");
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  it("refreshes Bash progress with a green bar on one line", () => {
    const source = buildGenBaseScript(content, "curl");
    const progress = source.slice(
      source.indexOf("green=''"),
      source.indexOf("declare -A seen"),
    );
    const bash =
      process.platform === "win32"
        ? "C:/Program Files/Git/bin/bash.exe"
        : "/bin/bash";
    const result = spawnSync(
      bash,
      [
        "-c",
        `set -u\n${progress}\ngreen=$'\\033[32m'\nreset=$'\\033[0m'\ntarget=100\nprocessed=25\nsuccess=24\nfailures=1\nshow_progress 1\nprocessed=100\nshow_progress 1`,
      ],
      { encoding: "utf8" },
    );
    expect(result.stderr).toBe("");
    expect(result.status).toBe(0);
    expect(result.stdout).toContain("\x1b[32m[======");
    expect(result.stdout).toContain("100% 100/100 | OK 24 FAIL 1");
    expect(result.stdout.split("\r")).toHaveLength(3);
    expect(result.stdout).not.toContain("\n");
    expect(source).toContain("failed: $failures");
    expect(source).toContain("Elapsed: $((SECONDS - started))s");
  });

  it("preserves shell metacharacters as literal query text", () => {
    const source = buildGenBaseScript(content, "curl");
    const assignment = source
      .split("\n")
      .find((line) => line.startsWith("query="));
    const bash =
      process.platform === "win32"
        ? "C:/Program Files/Git/bin/bash.exe"
        : "/bin/bash";
    const result = spawnSync(
      bash,
      ["-c", `${assignment}\nprintf '%s' "$query"`],
      { encoding: "utf8" },
    );
    expect(result.status).toBe(0);
    expect(JSON.parse(result.stdout).term).toBe(content.result.term);
  });

  it("actually stops at 100,000 records and 10,000 query pages when totalHits exceeds the cap", () => {
    const cwd = mkdtempSync(path.join(tmpdir(), "genbase-cap-test-"));
    const program = String.raw`
import contextlib, io, json, sys, urllib.parse, urllib.request
source = json.load(sys.stdin)
pages = []
files = []
def urlopen(request, **kwargs):
    url = urllib.parse.urlparse(request.full_url)
    query = urllib.parse.parse_qs(url.query)
    if url.path.endswith('/query'):
        pages.append(int(query['page'][0]))
        # Repeated accession keeps the test small while exercising every page and row.
        body = json.dumps({'totalHits': 100005, 'data': [{'accession': 'A0.1'}] * 10}).encode()
    else:
        files.append(url.path)
        body = b'>test\nACGT' if url.path.endswith('/fasta') else b'LOCUS test\n//'
    return contextlib.closing(io.BytesIO(body))
urllib.request.urlopen = urlopen
exec(compile(source, '<download>', 'exec'))
assert pages == list(range(1, 10001)), (len(pages), pages[-1])
assert len(files) == 2, files
assert processed == 100000, processed
assert target == 100000, target
`;
    try {
      const result = spawnSync(python, ["-c", program], {
        cwd,
        input: JSON.stringify(buildGenBaseScript(content, "python")),
        encoding: "utf8",
      });
      expect(result.stderr).toBe("");
      expect(result.status).toBe(0);
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  it("executes paginated downloads, preserves query, archives both formats and records failures without retry", () => {
    const result = run("files");
    const queries = result.requests.filter(([url]) => url.endsWith("/query"));
    expect(queries.map(([, p]) => p.page)).toEqual([["1"], ["2"]]);
    for (const [, p] of queries) {
      expect(p.term).toEqual([content.result.term]);
      expect(p.length).toEqual(["10"]);
      expect(p.sortRule).toEqual(["asc"]);
      expect(p.dataTypeName).toEqual(["Protein"]);
      expect(p.searchType).toEqual(["2"]);
    }
    expect(result.failed).toBe("A2.1");
    expect(result.pages).toBe("");
    expect(
      result.requests.filter(
        ([url, p]) => url.endsWith("/fasta") && p.acc[0] === "A2.1",
      ),
    ).toHaveLength(1);
    expect(result.zip).toBe(true);
    expect(result.names).toContain(`${result.root}/A11.1/A11.1.fasta`);
    expect(result.names).toContain(`${result.root}/A11.1/A11.1.gbf`);
    expect(result.names).not.toContain(`${result.root}/A2.1/A2.1.fasta`);
  });

  it("stops on a failed query page and archives previously downloaded files", () => {
    const result = run("query_failure");
    expect(result.pages).toBe("2");
    expect(
      result.requests.filter(([url]) => url.endsWith("/query")),
    ).toHaveLength(2);
    expect(result.zip).toBe(true);
    expect(result.names).toContain(`${result.root}/A9.1/A9.1.gbf`);
  });

  it("generates Bash syntax with escaped search text and enforces the download limits", () => {
    const source = buildGenBaseScript(content, "curl");
    const bash =
      process.platform === "win32"
        ? "C:/Program Files/Git/bin/bash.exe"
        : "/bin/bash";
    expect(existsSync(bash)).toBe(true);
    const checked = spawnSync(bash, ["-n"], {
      input: source,
      encoding: "utf8",
    });
    expect(checked.stderr).toBe("");
    expect(checked.status).toBe(0);
    expect(source).toContain("page<=10000");
    expect(source).toContain("total < 100000 ? total : 100000");
    expect(source).not.toContain("--retry");
    expect(source).not.toContain("__QUERY__");
    expect(buildGenBaseScript(content, "python")).toContain("LIMIT = 100000");
  });
});
