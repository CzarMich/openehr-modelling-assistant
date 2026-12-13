#!/usr/bin/env python3
"""Synthetic local repository CLI migration checks; no source/CDR/network access."""
import argparse, json, os, subprocess, tempfile
from pathlib import Path
ROOT=Path(__file__).resolve().parents[1]

def main():
    p=argparse.ArgumentParser();target=p.add_mutually_exclusive_group(required=True);target.add_argument('--dll',type=Path);target.add_argument('--image');target.add_argument('--sdk-image');p.add_argument('--legacy-image',help='Optional locally cached PHP reference image for isolated reverse-read compatibility.');args=p.parse_args()
    checks=[]
    with tempfile.TemporaryDirectory(prefix='assistant-model-cli-') as tmp:
        fixture=Path(tmp);source=fixture/'input.txt';source.write_text('First synthetic café value.\n');models=fixture/'models'
        environment=dict(os.environ,AUTH_MODE='api_key',MODEL_REPOSITORY_PROVIDER='filesystem',MODEL_REPOSITORY_PATH=str(models),MODEL_REPOSITORY_WRITE_ENABLED='true',MODELLER_RESOURCE_ROOT=str(ROOT/'resources'),GOVERNANCE_ENABLED='false',CDR_ENABLED='false',OPENEHR_ENGINE_URL='',FHIR_ENGINE_URL='',DOTNET_NOLOGO='1')
        def cli(*arguments,expected=None,**overrides):
            env=dict(environment,**overrides)
            if args.dll:command=['dotnet',str(args.dll.resolve())]
            else:
                command=['docker','run','--rm','--network','none','--read-only','--user',f'{os.getuid()}:{os.getgid()}','--cap-drop','ALL','--security-opt','no-new-privileges:true','--memory','512m','--pids-limit','128','--tmpfs','/tmp:mode=1777,size=64m','-v',f'{fixture}:{fixture}']
                if args.sdk_image:command+=['-v',f'{ROOT}:{ROOT}:ro']
                else:env['MODELLER_RESOURCE_ROOT']='/app/resources'
                for name in ['AUTH_MODE','MODEL_REPOSITORY_PROVIDER','MODEL_REPOSITORY_PATH','MODEL_REPOSITORY_WRITE_ENABLED','MODELLER_RESOURCE_ROOT','GOVERNANCE_ENABLED','CDR_ENABLED','OPENEHR_ENGINE_URL','FHIR_ENGINE_URL','DOTNET_NOLOGO']:command+=['-e',name+'='+env[name]]
                command+=([args.image] if args.image else [args.sdk_image,'dotnet',str(ROOT/'dotnet/Modeller.Mcp/bin/Release/net10.0/Modeller.Mcp.dll')])
            result=subprocess.run(command+['model',*arguments],env=env,capture_output=True,text=True,timeout=45)
            if expected:
                assert result.returncode==1,(arguments,result.stdout,result.stderr)
                data=json.loads(result.stderr);assert data['error']['code']==expected,(arguments,data);return data
            assert result.returncode==0,(arguments,result.stdout,result.stderr)
            return json.loads(result.stdout)
        assert cli('projects')['projects']==[]
        cli('create','blocked','Blocked synthetic project',expected='WRITES_DISABLED',MODEL_REPOSITORY_WRITE_ENABLED='false')
        assert not (models/'blocked.json').exists();checks.append('disabled writes leave no project')
        assert cli('create','cli-fixture','Synthetic CLI project')['id']=='cli-fixture'
        first=cli('save','cli-fixture','requirements/example.md',str(source));revision=first['revision']
        assert cli('artifact','cli-fixture','requirements/example.md')['content']==source.read_text();checks.append('C# CLI creates and retrieves UTF-8 artefacts')
        source.write_text('Second synthetic value.\n')
        cli('save','cli-fixture','requirements/example.md',str(source),expected='REVISION_CONFLICT')
        assert cli('artifact','cli-fixture','requirements/example.md')['revision']==revision
        second=cli('save','cli-fixture','requirements/example.md',str(source),revision)
        assert second['revision']!=revision
        assert cli('artifact','cli-fixture','requirements/example.md',revision)['content']=='First synthetic café value.\n'
        assert len(cli('history','cli-fixture','requirements/example.md')['versions'])==2
        assert len(cli('project','cli-fixture')['artifacts'])==1
        checks.append('optimistic concurrency and immutable history survive separate CLI processes')
        source.write_bytes(b'x'*(2097152+1))
        cli('save','cli-fixture','requirements/oversize.md',str(source),expected='INPUT_FILE_UNAVAILABLE_OR_TOO_LARGE')
        cli('projects',expected='OIDC_REQUIRES_HTTP',AUTH_MODE='oidc')
        cli('unknown',expected='MODEL_COMMAND_INVALID')
        assert len(cli('project','cli-fixture')['artifacts'])==1
        checks.append('oversized input and unsupported administration do not write artefacts')
        legacy=(ROOT/'tests/fixtures/migration/php-project.json').read_bytes()
        original=json.loads(legacy);legacy_path=models/'legacy-fixture.json';legacy_path.write_bytes(legacy)
        assert cli('artifact','legacy-fixture','requirements/example.md')['content']=='Synthetic legacy café value.\n'
        assert legacy_path.read_bytes()==legacy
        old_revision=original['artifacts']['requirements/example.md']['revision']
        source.write_text('C# replacement retains the original history.\n')
        cli('save','legacy-fixture','requirements/example.md',str(source),old_revision)
        assert cli('artifact','legacy-fixture','requirements/example.md',old_revision)['content']=='Synthetic legacy café value.\n'
        assert len(cli('history','legacy-fixture','requirements/example.md')['versions'])==2
        checks.append('actual PHP-produced snapshot reads unchanged and retains its original revision after C# amendment')
        if args.legacy_image:
            command=['docker','run','--rm','--network','none','--read-only','--user',f'{os.getuid()}:{os.getgid()}','--entrypoint','php','-v',f'{fixture}:{fixture}','-v',f'{ROOT}/legacy/php/scripts/model.php:/app/scripts/model.php:ro']
            for name,value in {'APP_ENV':'testing','AUTH_MODE':'none','MODEL_REPOSITORY_PROVIDER':'filesystem','MODEL_REPOSITORY_PATH':str(models),'MODEL_REPOSITORY_WRITE_ENABLED':'false','MODEL_CACHE_DRIVER':'none','GOVERNANCE_ENABLED':'false','CDR_ENABLED':'false'}.items():command+=['-e',name+'='+value]
            result=subprocess.run(command+[args.legacy_image,'/app/scripts/model.php','artifact','legacy-fixture','requirements/example.md'],capture_output=True,text=True,check=True)
            assert json.loads(result.stdout)['content']==source.read_text()
            checks.append('isolated PHP reference reader can read the C# amendment for rollback compatibility')
    print(json.dumps({'status':'PASS_MODEL_CLI_MIGRATION','synthetic_only':True,'checks':checks,'clinical_approval':False}))
if __name__=='__main__':main()
