#!/usr/bin/env python3
"""Read-only verification on hygeoniq-prod; never print runtime credentials."""
import base64,hashlib,json,os,re,subprocess,sys,time,urllib.request
from pathlib import Path
def matches_image(status,image,allowed):
    # containerd reports a config ID in `image`; imageID is the actual manifest.
    # An OCI index resolves to a platform manifest pinned by that exact index.
    digest=status.get('imageID','').split('@')[-1]
    return bool(status.get('ready') and re.fullmatch(r'sha256:[0-9a-f]{64}',digest) and digest in [image.split('@')[-1],*allowed])

def main():
    if subprocess.check_output(['hostname','-s'],text=True).strip()!='hygeoniq-prod':raise SystemExit('Wrong production host')
    images=json.loads(Path(sys.argv[1]).read_text())
    runtime_file=Path(sys.argv[1]).with_name('production-runtime-digests.json')
    runtime=json.loads(runtime_file.read_text()) if runtime_file.exists() else {}
    namespace='openehr-modeller'
    expected={'app':{'app':images['app'],'engine':images['engine']},'chat':{'chat':images['chat']},'ingress':{'ingress':images['ingress']}}
    for attempt in range(120):
        workloads=json.loads(subprocess.check_output(['kubectl','-n',namespace,'get','deploy','-o','json']))
        actual={d['metadata']['name']:{c['name']:c['image'] for c in d['spec']['template']['spec']['containers']} for d in workloads['items']}
        if all(actual.get(name)==containers for name,containers in expected.items()):break
        time.sleep(5)
    else:raise SystemExit('Argo CD did not reconcile expected image digests')
    for deployment in expected:subprocess.run(['kubectl','-n',namespace,'rollout','status','deployment/'+deployment,'--timeout=300s'],check=True)
    # Check running images as well as desired Deployment templates.
    pods=json.loads(subprocess.check_output(['kubectl','-n',namespace,'get','pods','-o','json']))
    for name,containers in expected.items():
        candidates=[p for p in pods['items'] if p['metadata'].get('labels',{}).get('app.kubernetes.io/name')=='openehr-modeller-'+name and not p['metadata'].get('deletionTimestamp')]
        if len(candidates)!=1:raise SystemExit('Expected one current '+name+' pod')
        status={c['name']:c for c in candidates[0]['status'].get('containerStatuses',[])}
        requested={c['name']:c['image'] for c in candidates[0]['spec']['containers']}
        if requested!=containers or not all(matches_image(status.get(c,{}),image,runtime.get(c,[])) for c,image in containers.items()):raise SystemExit('Running image/readiness mismatch')
    url='https://openehr-modelling.sandbox.hygeoniq.com'
    with urllib.request.urlopen(url+'/ready',timeout=30) as response:readiness=json.load(response)
    if readiness.get('status')!='ready':raise SystemExit('Public readiness failed')
    expected_asset=Path(sys.argv[1]).with_name('expected-app-js.sha256').read_text().strip()
    with urllib.request.urlopen(url+'/chat/app.js',timeout=30) as response:asset=hashlib.sha256(response.read()).hexdigest()
    if asset!=expected_asset:raise SystemExit('Public chat assets differ from the delivered revision')
    primary=next(d for d in workloads['items'] if d['metadata']['name']=='app')
    container=next(c for c in primary['spec']['template']['spec']['containers'] if c['name']=='app')
    if container.get('command') or container.get('args'):raise SystemExit('Application entrypoint was overridden')
    subprocess.run(['kubectl','-n',namespace,'exec','deploy/app','-c','app','--','sh','-ec','test ! -x /usr/local/bin/php && test ! -x /usr/bin/php && test ! -e /app/public/index.php'],check=True)
    secret=json.loads(subprocess.check_output(['kubectl','-n',namespace,'get','secret','app-runtime','-o','json']))['data']
    for key in ('AUTH_API_KEY','AUTH_API_KEY_HEADER','MCP_SERVER_NAME'):
        if key in secret:os.environ[key]=base64.b64decode(secret[key]).decode()
    subprocess.run(['python3',str(Path(__file__).with_name('mcp-smoke.py')),'--openehr-engine','--url',url+'/mcp','--evidence',str(Path(sys.argv[1]).with_name('mcp-smoke.json'))],check=True)
    print(json.dumps({'host':'hygeoniq-prod','publicUrl':url,'images':images,'readiness':readiness,'status':'verified'}))

if __name__=='__main__':main()
