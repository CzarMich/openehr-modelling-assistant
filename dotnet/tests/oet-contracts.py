#!/usr/bin/env python3
"""Check real OET generation and schema diagnostics through an isolated MCP process."""
import argparse,hashlib,json,os,select,subprocess,tempfile,time,uuid
from pathlib import Path
ROOT=Path(__file__).resolve().parents[2]
def main():
 p=argparse.ArgumentParser();p.add_argument('--dll',default=str(ROOT/'dotnet/Modeller.Mcp/bin/Release/net10.0/Modeller.Mcp.dll'));p.add_argument('--sdk-image');p.add_argument('--engine-image');a=p.parse_args()
 with tempfile.TemporaryDirectory(prefix='oet-contracts-') as tmp:
  env={**os.environ,'MODELLER_APPLICATION_ENABLED':'true','MODELLER_RESOURCE_ROOT':str(ROOT/'resources'),'MODEL_REPOSITORY_PATH':tmp,'MODEL_REPOSITORY_WRITE_ENABLED':'false','AUTH_MODE':'none','APP_ENV':'testing','GOVERNANCE_ENABLED':'false','CDR_ENABLED':'false','OPENEHR_ENGINE_URL':''}
  name='oet-contract-'+uuid.uuid4().hex[:12];command=['dotnet',str(Path(a.dll).resolve()),'--transport=stdio']
  if a.sdk_image:
   command=['docker','run','--rm','-i','--name',name,'--user',f'{os.getuid()}:{os.getgid()}','-v',f'{ROOT}:{ROOT}:ro','-v',f'{tmp}:{tmp}']+sum((['-e',k+'='+v] for k,v in env.items() if k not in os.environ or os.environ[k]!=v),[])+[a.sdk_image]+command
  process=subprocess.Popen(command,env=env,stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True)
  sequence=0
  def rpc(method,params=None,notify=False):
   nonlocal sequence
   sequence+=1;payload={'jsonrpc':'2.0','method':method}
   if params is not None:payload['params']=params
   if not notify:payload['id']=sequence
   process.stdin.write(json.dumps(payload)+'\n');process.stdin.flush()
   if notify:return
   until=time.monotonic()+40
   while time.monotonic()<until:
    if not select.select([process.stdout],[],[],1)[0]:continue
    line=process.stdout.readline()
    if not line:raise AssertionError('MCP process ended: '+process.stderr.read()[-1500:])
    result=json.loads(line)
    if result.get('id')!=sequence:continue
    assert 'error' not in result,result
    return result['result']
   raise AssertionError('MCP response timed out')
  def tool(name,args):
   value=rpc('tools/call',{'name':name,'arguments':args});assert not value.get('isError'),value
   data=value.get('structuredContent') or json.loads(next(c['text'] for c in value['content'] if c['type']=='text'))
   if 'success' in data:assert data['success'],data;data=data['result']
   return data
  try:
   rpc('initialize',{'protocolVersion':'2025-11-25','capabilities':{},'clientInfo':{'name':'oet-contracts','version':'1'}});rpc('notifications/initialized',notify=True)
   checks=0
   for source in sorted((ROOT/'engine/src/test/resources/interoperability').glob('*.invalid.oet')):
    report=tool('model_validate',{'format':'oet','content':source.read_bytes().decode()})
    assert report['valid'] is False and report['structurally_valid'] is False
    assert any(f['code']=='OET_SCHEMA_INVALID' and f['location'].endswith('/description/details') for f in report['findings']),report
    assert 'oet_xml_schema' in report['executed_checks'];checks+=1
   local=tool('archetype_draft', {
    'name':'Original local assessment fixture','conceptId':'original_local_fixture','rmType':'EVALUATION',
    'purpose':'Original synthetic assessment proposal; not a standard instrument.',
    'definition':'EVALUATION[at0000] matches { data matches { ITEM_TREE[at0001] matches { items cardinality matches {0..*; unordered} matches { ELEMENT[at0002] occurrences matches {0..1} matches { value matches { DV_TEXT matches {*} } } } } } }',
    'terms':[{'code':'at0001','text':'Assessment details','description':'Original proposed details.'},{'code':'at0002','text':'Finding','description':'Original qualitative finding.'}],
    'reuseEvidence':'Synthetic CKM miss; original concept required.',
    'assumptions':['First local draft edition; qualitative field proposed.'],
    'openFindings':['External instrument edition, scoring and equivalence unverified.'],
    'sources':[{'reference':'Synthetic clinical need','status':'clinical-need'}]
   })
   assert local['identifier']=='openEHR-EHR-EVALUATION.original_local_fixture.v0'
   assert local['sha256']==hashlib.sha256(local['content'].encode()).hexdigest()
   assert local['clinical_approval'] is False and local['repository_write_performed'] is False
   assert local['validation']['status']=='NOT_EXECUTED' and local['valid'] is False
   assert local['provenance']['standardInstrumentEquivalence']=='NOT_ESTABLISHED'
   assert 'modivara_original_draft' in local['content'] and 'External instrument edition' in local['content']
   checks+=1
   revision=tool('model_draft_revise',{'content':local['content'].replace('Original qualitative finding.','Original qualitative finding revised.'),'previousContent':local['content'],'reason':'Synthetic one-field change'})
   assert revision['uid']!=local['uid'] and revision['logicalId']==local['identifier']
   assert revision['previousSha256']==local['sha256']
   assert tool('model_draft_revise',{'action':'check','content':revision['content']})['identityChecked'] is True
   reused=rpc('tools/call',{'name':'model_draft_revise','arguments':{'action':'check','content':local['content'].replace('Original qualitative finding.','Changed under an old UUID.'),'previousContent':local['content']}})
   assert reused.get('isError') or reused.get('structuredContent',{}).get('success') is False
   assert 'DRAFT_UUID_REUSED' in json.dumps(reused)
   checks+=3
   sources=[{'identifier':'openEHR-EHR-COMPOSITION.engine_fixture.v1','content':(ROOT/'engine/src/test/resources/legacy/composition.adl').read_text()},{'identifier':'openEHR-EHR-EVALUATION.engine_fixture.v1','content':(ROOT/'engine/src/test/resources/legacy/evaluation.adl').read_text()}]
   for args in [
    {'entries':[sources[1]['identifier']]},
    {'placements':[{'id':'entry','parent':'root','identifier':sources[1]['identifier'],'path':'/content','min':'0','max':'*'}]}
   ]:
    draft=tool('template_build_oet',{'name':'Synthetic schema contract','composition':sources[0]['identifier'],'archetypes':sources,**args})
    import xml.etree.ElementTree as ET
    tree=ET.fromstring(draft['content']);ns={'t':'openEHR/v1/Template'}
    assert tree.find('t:description/t:details/t:use',ns) is not None
    assert tree.find('t:description/t:details/t:misuse',ns) is not None
    assert draft['validation']['format']=='oet' and draft['validation']['structurally_valid'] is True,draft['validation']
    assert 'oet_xml_schema' in draft['validation']['executed_checks']
    assert draft['clinical_approval'] is False and draft['native_compile_check']['status']=='NOT_EXECUTED'
    assert 'xmlns:xsi=' not in draft['content'].split('<template',1)[1].split('>',1)[0]
    assert 'xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"' in draft['content'].split('<definition',1)[1].split('>',1)[0]
    if 'placements' in args:assert tree.find('t:definition/t:Content',ns).get('max') is None
    assert tool('model_validate',{'format':'oet','content':draft['content']})['structurally_valid'] is True
    broken=draft['content'].replace('<misuse />','').replace('<misuse></misuse>','')
    assert tool('model_validate',{'format':'oet','content':broken})['valid'] is False
    checks+=1
   if a.engine_image:
    def native(operation, content, dependencies=[], expected_error=None):
     command=['docker','run','--rm','-i','--network','none','--read-only','--cap-drop','ALL','--memory','512m','--tmpfs','/tmp:rw,noexec,nosuid,size=64m','--entrypoint','java',a.engine_image,'-Xmx128m','-cp','/app/engine.jar:/app/lib/*','org.openehr.modelling.engine.Worker']
     value=json.loads(subprocess.check_output(command,input=json.dumps({'operation':operation,'content':content,'dependencies':dependencies}),text=True,timeout=60))
     if expected_error:
      assert value.get('ok') is False and value.get('error',{}).get('code')==expected_error,value
      return value
     assert value['ok'],value
     return value['data']
    inspected=native('inspect/archetype',local['content'])
    assert inspected['valid'] is True,inspected.get('findings')
    assert inspected['content_sha256']==local['sha256']
    compiled=tool('template_build_oet',{'name':'Original local template fixture','composition':sources[0]['identifier'],'archetypes':[sources[0],{'identifier':local['identifier'],'content':local['content']}],'entries':[local['identifier']]})
    report=native('compile/template',compiled['content'],compiled['dependencies'])
    assert report['valid'] is True,report.get('findings')
    assert any(p.get('rm_type')=='ELEMENT' and 'at0002' in p['path'] for p in report['inspection']['paths'])
    assert report['output']['sha256']==hashlib.sha256(report['output']['content'].encode()).hexdigest()
    assert report['clinical_approval'] is False
    invalid=native('inspect/archetype',local['content'].replace('EVALUATION[at0000] matches { data matches','EVALUATION[at0000] matches { non_rm_attribute matches'), expected_error='ENGINE_RM_ATTRIBUTE_INVALID')
    assert invalid['ok'] is False
    checks+=3
   print(json.dumps({'suite':'oet-schema-contracts','status':'PASS','checks':checks,'archetypeDesignerImport':'NOT_EXECUTED','clinicalApproval':False}))
  finally:
   process.terminate()
   try:process.wait(timeout=10)
   except subprocess.TimeoutExpired:process.kill();process.wait(timeout=10)
   if a.sdk_image:subprocess.run(['docker','rm','-f',name],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
if __name__=='__main__':main()
