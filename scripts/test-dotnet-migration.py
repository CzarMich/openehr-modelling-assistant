#!/usr/bin/env python3
"""Basic migration smoke only; no external integrations or conformance qualification."""
import argparse, importlib.util, json, os, select, socket, subprocess, tempfile, time, urllib.request, urllib.error, uuid
from pathlib import Path
ROOT=Path(__file__).resolve().parents[1]
spec=importlib.util.spec_from_file_location('smoke',ROOT/'scripts/mcp-smoke.py');smoke=importlib.util.module_from_spec(spec);spec.loader.exec_module(smoke)
KEY='synthetic-migration-smoke-key-'+('x'*32)

def catalogue(client):
    initialized=client.rpc('initialize',{'protocolVersion':'2025-03-26','capabilities':{},'clientInfo':{'name':'assistant-csharp-smoke','version':'1'}})
    assert 'completions' in initialized['capabilities']
    client.rpc('notifications/initialized',notify=True)
    baseline=json.loads((ROOT/'dotnet/contracts/modelling-baseline.json').read_text())
    for key,method,identity in [('tools','tools/list','name'),('prompts','prompts/list','name'),('resources','resources/list','uri'),('resourceTemplates','resources/templates/list','uriTemplate')]:
        actual=client.listing(method,key)
        assert [x[identity] for x in actual]==[x[identity] for x in baseline[key]],key+' catalogue changed'
        if key=='tools':
            for old,new in zip(baseline[key],actual):
                assert old['inputSchema']==new['inputSchema'],old['name']+' input schema changed'
                assert old.get('outputSchema')==new.get('outputSchema'),old['name']+' output schema changed'
    assert client.tool('guide_search',{'query':'blood pressure','maxResults':3})['total']>0
    guide=client.tool('guide_get',{'category':'templates','name':'cgem-framework'})
    assert guide
    for descriptor in baseline['resources']:
        item=client.rpc('resources/read',{'uri':descriptor['uri']})['contents'][0]
        assert item['uri']==descriptor['uri'] and item.get('text'),descriptor['uri']
    upper=client.rpc('resources/read',{'uri':'openehr://spec/type/RM/DV_QUANTITY'})['contents'][0]
    lower=client.rpc('resources/read',{'uri':'openehr://spec/type/rm/dv_quantity'})['contents'][0]
    assert upper['text']==lower['text']
    def complete(template,name,value):
        return client.rpc('completion/complete',{'ref':{'type':'ref/resource','uri':template},'argument':{'name':name,'value':value}})['completion']
    guides='openehr://guides/{category}/{name}'
    assert complete(guides,'category','temp')['values']==['templates']
    assert 'cgem-framework' in complete(guides,'name','cgem')['values']
    assert complete(guides,'name','../')['values']==[]
    examples=complete('openehr://examples/{kind}/{name}','name','openEHR-EHR-')['values']
    assert examples and all(name.startswith('openEHR-EHR-') for name in examples)
    assert 'RM' in complete('openehr://spec/type/{component}/{name}','component','R')['values']
    assert complete(guides,'unknown','')['values']==[]
    for params in [
        {'ref':{'type':'ref/resource','uri':'file:///unregistered/{name}'},'argument':{'name':'name','value':''}},
        {'ref':{'type':'ref/resource','uri':guides},'argument':{'name':'name','value':'x'*256}},
        {'ref':{'type':'ref/prompt','name':'unregistered'},'argument':{'name':'name','value':''}}]:
        try:client.rpc('completion/complete',params);raise AssertionError('Invalid completion accepted')
        except smoke.RpcError as error:assert error.code==-32602
    values={'task_type':'design','adl_version':'1.4','format_variant':'flat','translation_intent':'add-new-language','source_language_code':'en','target_language_code':'fr'}
    for prompt in baseline['prompts']:
        args={a['name']:values.get(a['name'],'Synthetic modelling fixture') for a in prompt.get('arguments',[]) if a.get('required')}
        assert client.rpc('prompts/get',{'name':prompt['name'],'arguments':args})['messages']
    return {k:len(v) for k,v in baseline.items()}

class Stdio:
    def __init__(self,command,env):self.p=subprocess.Popen(command,stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.DEVNULL,text=True,env=env);self.sequence=0
    def rpc(self,method,params=None,notify=False):
        self.sequence+=1;message={'jsonrpc':'2.0','method':method}
        if params is not None:message['params']=params
        if not notify:message['id']=self.sequence
        self.p.stdin.write(json.dumps(message)+'\n');self.p.stdin.flush()
        if notify:return {}
        deadline=time.monotonic()+30
        while time.monotonic()<deadline:
            if not select.select([self.p.stdout],[],[],max(0,deadline-time.monotonic()))[0]:break
            line=self.p.stdout.readline();assert line,'stdio process exited'
            response=json.loads(line)
            if response.get('id')!=self.sequence:continue
            if 'error' in response:raise smoke.RpcError(method,response['error'].get('code'))
            return response['result']
        raise AssertionError('stdio response timed out')
    def listing(self,method,key):return self.rpc(method,{})[key]
    def tool(self,*args,**kwargs):return smoke.Client.tool(self,*args,**kwargs)
    def close(self):
        self.p.terminate()
        try:self.p.wait(timeout=10)
        except subprocess.TimeoutExpired:self.p.kill();self.p.wait()

def main():
    parser=argparse.ArgumentParser();target=parser.add_mutually_exclusive_group(required=True);target.add_argument('--dll',type=Path);target.add_argument('--image');target.add_argument('--url');parser.add_argument('--service',action='store_true',help='Exercise synthetic project writes and governance in the selected isolated runtime.');args=parser.parse_args()
    env=dict(os.environ,AUTH_MODE='api_key',AUTH_API_KEY=KEY,AUTH_API_KEY_HEADER='X-API-Key',MCP_ALLOWED_HOSTS='localhost,127.0.0.1',APP_ENV='production',MODELLER_RESOURCE_ROOT=str(ROOT/'resources'),GOVERNANCE_ENABLED='false',CDR_ENABLED='false',MODEL_REPOSITORY_WRITE_ENABLED='false',MAX_REQUEST_BYTES='2097152',OPENEHR_ENGINE_URL='',FHIR_ENGINE_URL='',MCP_SERVER_NAME='openehr-modelling-assistant',DOTNET_NOLOGO='1')
    if args.service:env.update(GOVERNANCE_ENABLED='true',MODEL_REPOSITORY_WRITE_ENABLED='true')
    process=None;container=None;stdio=None
    with tempfile.TemporaryDirectory(prefix='assistant-csharp-') as tmp:
        env.update(MODEL_REPOSITORY_PATH=tmp+'/models',GOVERNANCE_DATABASE_PATH=tmp+'/audit.sqlite')
        with socket.socket() as sock:sock.bind(('127.0.0.1',0));port=sock.getsockname()[1]
        try:
            if args.image:
                container='assistant-csharp-smoke-'+uuid.uuid4().hex[:8]
                command=['docker','run','--rm','-d','--name',container,'-p',f'127.0.0.1:{port}:9000']
                for name in ['AUTH_MODE','AUTH_API_KEY','AUTH_API_KEY_HEADER','MCP_ALLOWED_HOSTS','APP_ENV','GOVERNANCE_ENABLED','CDR_ENABLED','MODEL_REPOSITORY_WRITE_ENABLED','MCP_SERVER_NAME']:command+=['-e',name+'='+env[name]]
                subprocess.run(command+[args.image],check=True,stdout=subprocess.DEVNULL)
                stdio_command=['docker','exec','-i',container,'dotnet','Modeller.Mcp.dll','--stdio']
            elif args.dll:
                command=['dotnet',str(args.dll.resolve())];env['ASPNETCORE_URLS']=f'http://127.0.0.1:{port}'
                process=subprocess.Popen(command,env=env,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL);stdio_command=command+['--stdio']
            url=args.url or f'http://127.0.0.1:{port}/mcp'
            for attempt in range(150):
                try:
                    with urllib.request.urlopen(url.removesuffix('/mcp')+'/ready',timeout=2) as response:assert response.status==200
                    break
                except (OSError,AssertionError):
                    if attempt==149:raise
                    time.sleep(.2)
            try:urllib.request.urlopen(urllib.request.Request(url,data=b'{}',headers={'Content-Type':'application/json'}),timeout=5);raise AssertionError('Unauthenticated MCP request accepted')
            except urllib.error.HTTPError as error:assert error.code==401
            os.environ['AUTH_API_KEY']=KEY
            oversized=urllib.request.Request(url,data=b' '*(2097152+1),headers={'Content-Type':'application/json','X-API-Key':KEY})
            try:urllib.request.urlopen(oversized,timeout=10);raise AssertionError('Oversized MCP body accepted')
            except urllib.error.HTTPError as error:
                assert error.code==413
                assert json.loads(error.read())['error']['code']=='REQUEST_TOO_LARGE'
            counts=catalogue(smoke.Client(url))
            if not args.url:
                stdio=Stdio(stdio_command,env);assert catalogue(stdio)==counts
            if args.service:
                subprocess.run(['python3',str(ROOT/'scripts/mcp-smoke.py'),'--url',url,'--writes','--governance','--without-terminology'],env=env,check=True)
            print(json.dumps({'status':'PASS_BASIC_MIGRATION_SMOKE','catalogue':counts,'service_smoke':args.service,'http':True,'stdio':not bool(args.url),'broader_validation':'DEFERRED','clinical_approval':False}))
        finally:
            if stdio:stdio.close()
            if process:
                process.terminate();process.wait(timeout=10)
            if container:subprocess.run(['docker','rm','-f',container],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
if __name__=='__main__':main()
