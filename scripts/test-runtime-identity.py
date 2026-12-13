#!/usr/bin/env python3
"""Verify default runtime ownership against a disposable legacy-UID private Git volume."""
import argparse,json,subprocess,uuid

def run(command,**kwargs):
    result=subprocess.run(command,capture_output=True,text=True,timeout=60,**kwargs)
    assert result.returncode==0,(command[:4],result.stdout,result.stderr)
    return result.stdout.strip()

def main():
    parser=argparse.ArgumentParser();parser.add_argument('--image',required=True);args=parser.parse_args()
    assert run(['docker','run','--rm','--entrypoint','id',args.image,'-u'])=='82'
    assert run(['docker','run','--rm','--entrypoint','id',args.image,'-g'])=='82'
    assert run(['docker','run','--rm','--entrypoint','getent',args.image,'passwd','82'])
    volume='assistant-runtime-identity-'+uuid.uuid4().hex[:12]
    run(['docker','volume','create',volume])
    try:
        setup='''mkdir -p /fixture/models/git
printf 'Synthetic UID compatibility input.\\n' > /fixture/source.txt
chown -R 82:82 /fixture
chmod 0700 /fixture/models/git
'''
        run(['docker','run','--rm','-i','--network','none','--user','0:0','--entrypoint','sh','-v',volume+':/fixture',args.image,'-eu'],input=setup)
        base=['docker','run','--rm','--network','none','--read-only','--cap-drop','ALL','--security-opt','no-new-privileges:true','--tmpfs','/tmp:mode=1777,size=64m','-v',volume+':/fixture']
        for name,value in {'AUTH_MODE':'none','APP_ENV':'testing','MODEL_REPOSITORY_PROVIDER':'git','MODEL_REPOSITORY_PATH':'/fixture/models','MODEL_REPOSITORY_WRITE_ENABLED':'true','MODEL_GIT_REMOTE_URL':''}.items():base+=['-e',name+'='+value]
        def cli(*arguments):return json.loads(run(base+[args.image,'model',*arguments]))
        assert cli('create','identity-fixture','Synthetic legacy UID project')['id']=='identity-fixture'
        cli('save','identity-fixture','requirements/example.md','/fixture/source.txt')
        assert cli('artifact','identity-fixture','requirements/example.md')['content']=='Synthetic UID compatibility input.\n'
        assert cli('projects')['projects'][0]['id']=='identity-fixture'
        print(json.dumps({'status':'PASS_RUNTIME_IDENTITY','uid':82,'gid':82,'private_git_directory_mode':'0700','synthetic_only':True,'checks':['default application user matches the legacy service','system account exists for Git/SSH','default runtime creates, writes and reads private legacy-owned Git storage'],'production_permissions_changed':False}))
    finally:subprocess.run(['docker','volume','rm',volume],capture_output=True,check=True)
if __name__=='__main__':main()
