// @vitest-environment node
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { buildGwhScript } from "./gwh-script";

const python =
  process.platform === "win32"
    ? path.resolve("../.venv/Scripts/python.exe")
    : "python3";
const harness = String.raw`
import contextlib, io, json, pathlib, subprocess, sys, threading, time, urllib.parse, urllib.request, zipfile
from types import SimpleNamespace
payload=json.load(sys.stdin)
calls=[]
active=peak=completed=0
lock=threading.Lock()
def respond(url, output=None):
    global active,peak,completed
    parsed=urllib.parse.urlsplit(url)
    calls.append(url)
    if parsed.path.endswith('/api'):
        query=urllib.parse.parse_qs(parsed.query)
        assert query['query_box']==["human O'Brien $() 中文"]
        assert query['exclude_unreleased']==['false']
        assert query['length']==['10']
        page=int(query['page'][0])
        assert active==0
        assert page==1 or completed==10
        if page==2 and payload['failure']:
            raise OSError('No failure reasons should be logged')
        items=[]
        for index in range(0 if page==1 else 10, 10 if page==1 else 12):
            links=' | '.join('<a href="https://download.cncb.ac.cn/assembly/a/{}-{}.gz">{}</a>'.format(index,kind,kind) for kind in ['DNA','GFF','Feature','CDS','Protein'])
            items.append({'title':'ASM'+str(index),'attrs':{'accession':'GCA_'+str(index),'download':links}})
        return json.dumps({'totalHits':12,'data':items}).encode()
    with lock:
        active+=1
        peak=max(peak,active)
    time.sleep(.005)
    try:
        if parsed.path.endswith('/2-GFF.gz'):
            raise OSError('No failure reasons should be logged')
        if parsed.path.endswith('Protein.gz'):
            with lock: completed+=1
        return b'file-content'
    finally:
        with lock: active-=1
def urlopen(request, **kwargs):
    return contextlib.closing(io.BytesIO(respond(request.full_url)))
def curl(args, **kwargs):
    assert args[0]=='curl'
    assert '--retry' not in args
    try:
        content=respond(args[args.index('--url')+1])
        if '--output' in args:
            pathlib.Path(args[args.index('--output')+1]).write_bytes(content)
            content=b''
        return SimpleNamespace(returncode=0, stdout=content)
    except OSError:
        return SimpleNamespace(returncode=22, stdout=b'')
urllib.request.urlopen=urlopen
subprocess.run=curl
source=payload['source']
if source.startswith('#!'):
    source=source.split("python3 - <<'GWH_DOWNLOAD_WORKER'\n",1)[1].rsplit('\nGWH_DOWNLOAD_WORKER',1)[0]
exec(compile(source,'<script>','exec'))
assert peak==4,peak
assert len(failed)==1 and failed[0]=='GCA_2'
assert success==(9 if payload['failure'] else 11)
assert processed==(10 if payload['failure'] else 12)
assert len([url for url in calls if url.endswith('/2-GFF.gz')])==1
assert len([url for url in calls if '/gwhSearch/api?' in url])==2
assert len(failed_pages)==(1 if payload['failure'] else 0)
with zipfile.ZipFile(archive) as zipped:
    assert root.name+'/ASM0/0-DNA.gz' in zipped.namelist()
    assert root.name+'/ASM0/0-Protein.gz' in zipped.namelist()
    assert zipped.read(root.name+'/ASM0/0-DNA.gz')==b'file-content'
`;
describe("GWH scripts", () => {
  for (const language of ["python", "curl"] as const) {
    for (const failure of [false, true]) {
      it(`executes ${language} with all file types, four workers and page failure=${failure}`, () => {
        const cwd = mkdtempSync(path.join(tmpdir(), "gwh-script-test-"));
        try {
          const source = buildGwhScript(
            {
              query_box: "human O'Brien $() 中文",
              page: 9,
              length: 100,
              exclude_unreleased: false,
            },
            language,
          );
          if (language === "curl") {
            const bash =
              process.platform === "win32"
                ? "C:/Program Files/Git/bin/bash.exe"
                : "/bin/bash";
            expect(
              spawnSync(bash, ["-n"], { input: source, encoding: "utf8" })
                .status,
            ).toBe(0);
          }
          const result = spawnSync(python, ["-c", harness], {
            cwd,
            input: JSON.stringify({ source, failure }),
            encoding: "utf8",
          });
          expect(result.stderr).toBe("");
          expect(result.status).toBe(0);
          expect(result.stdout).not.toContain("No failure reasons");
          expect(result.stdout).toContain("ZIP:");
          expect(result.stdout).toContain("Elapsed:");
          expect(source).toContain("LIMIT = 100000");
          expect(source).toContain("range(1, 10001)");
        } finally {
          rmSync(cwd, { recursive: true, force: true });
        }
      });
    }
  }
});
