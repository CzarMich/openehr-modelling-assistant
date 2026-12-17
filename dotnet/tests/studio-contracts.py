#!/usr/bin/env python3
"""Actual C# browser proof and native-worker contracts using only synthetic form values."""
import argparse,runpy,uuid,base64,hashlib,hmac,http.server,json,os,socket,subprocess,tempfile,threading,time,urllib.request,urllib.error
from pathlib import Path
ROOT=Path(__file__).resolve().parents[2]
p=argparse.ArgumentParser();p.add_argument("--sdk-image",required=True);p.add_argument("--classpath",required=True);p.add_argument("--export-fixture",type=Path);args=p.parse_args()
def compact(value):return json.dumps(value,ensure_ascii=False,separators=(",",":"))
def digest(value):return hashlib.sha256(value.encode()).hexdigest()
def encode(value):return base64.urlsafe_b64encode(value if isinstance(value,bytes) else compact(value).encode()).decode().rstrip("=")
def freeport():
    with socket.socket() as sock:sock.bind(("127.0.0.1",0));return sock.getsockname()[1]
fixture=json.loads((ROOT/"chat/test/fixtures/model-viewer/native.json").read_text())
with tempfile.TemporaryDirectory(prefix="studio-native-contracts-") as directory:
    temporary=Path(directory);key=os.urandom(32).hex();signing=os.urandom(32).hex();keyfile=temporary/"engine-key";keyfile.write_text(key)
    counts={"native":0};checks=0
    class Native(http.server.BaseHTTPRequestHandler):
        def do_GET(self):
            self.send_response(200);self.send_header("Content-Type","application/json");self.end_headers();self.wfile.write(b'{"status":"alive"}')
        def do_POST(self):
            assert self.path in ["/v1/validate/form","/v1/inspect/archetype","/v1/compile/template","/v1/validate/archetype"]
            assert self.headers.get("X-Engine-Key")==key
            length=int(self.headers["Content-Length"]);assert length<=6291456
            request=json.loads(self.rfile.read(length));request["operation"]=self.path[len("/v1/"):]
            run=subprocess.run(["java","-Xmx768m","-cp",args.classpath,"org.openehr.modelling.engine.Worker"],input=compact(request),text=True,capture_output=True,timeout=90,check=True)
            data=run.stdout.encode();counts["native"]+=1
            self.send_response(200);self.send_header("Content-Type","application/json");self.send_header("Content-Length",str(len(data)));self.end_headers();self.wfile.write(data)
        def log_message(self,*args):pass
    native=http.server.ThreadingHTTPServer(("127.0.0.1",0),Native);threading.Thread(target=native.serve_forever,daemon=True).start()
    port=freeport();origin="https://synthetic-browser.example.invalid";issuer="https://synthetic-identity.example.invalid";base=f"http://127.0.0.1:{port}"
    env={"MODELLER_APPLICATION_ENABLED":"true","MODELLER_RESOURCE_ROOT":str(ROOT/"resources"),"AUTH_MODE":"api_key","AUTH_API_KEY":key,"APP_ENV":"testing",
        "MODELLER_DRAFT_UID_PATH":str(temporary/"draft-uids"),"MODEL_REPOSITORY_PATH":str(temporary/"models"),"FHIR_REPOSITORY_PATH":str(temporary/"fhir"),"MODEL_REPOSITORY_WRITE_ENABLED":"false","PROJECT_RBAC_ENABLED":"true",
        "GOVERNANCE_DATABASE_DRIVER":"sqlite","GOVERNANCE_DATABASE_PATH":str(temporary/"audit.sqlite"),"GOVERNANCE_ENABLED":"true",
        "GOVERNANCE_BROWSER_KEYS":compact({"fixture":signing}),"GOVERNANCE_BROWSER_ORIGIN":origin,"GOVERNANCE_LOCAL_IDENTITY_ISSUER":issuer,
        "CDR_ENABLED":"false","SOURCE_DATABASE_ENABLED":"false","ASPNETCORE_URLS":base,"OPENEHR_ENGINE_URL":f"http://127.0.0.1:{native.server_port}","OPENEHR_ENGINE_KEY_FILE":str(keyfile)}
    command=["docker","run","--rm","--network","host","--user",f"{os.getuid()}:{os.getgid()}","-v",f"{ROOT}:{ROOT}:ro","-v",f"{temporary}:{temporary}"]
    for name,value in env.items():command+=["-e",name+"="+value]
    command+=[args.sdk_image,"dotnet",str(ROOT/"dotnet/Modeller.Mcp/bin/Release/net10.0/Modeller.Mcp.dll")]
    target="/api/v1/studio/form-test"
    def proof(body,purpose="studio",target=target,**changes):
        now=int(time.time());claims={"iss":origin,"aud":"openehr-modelling-"+purpose,"identity_issuer":issuer,"identity_method":"interactive_local","sub":"synthetic-human","tenant":issuer,"roles":[],"project_scopes":[],"session_started":now,"iat":now,"exp":now+60,"jti":os.urandom(32).hex(),"method":"POST","target":target,"body_sha256":digest(compact(body))}
        claims.update(changes);unsigned=encode({"alg":"HS256","typ":"openehr-"+purpose+"+jwt","kid":"fixture"})+"."+encode(claims)
        return unsigned+"."+encode(hmac.new(signing.encode(),unsigned.encode(),hashlib.sha256).digest())
    def post(body,token,expected,path=target):
        data=compact(body).encode();request=urllib.request.Request(base+path,data=data,headers={"Content-Type":"application/json","Authorization":"Bearer "+token},method="POST")
        try:
            with urllib.request.urlopen(request,timeout=100)as response:status=response.status;result=json.load(response)
        except urllib.error.HTTPError as error:status=error.code;result=json.load(error)
        assert status==expected,(status,result)
        return result
    with (temporary/"service.log").open("w")as log:
        process=subprocess.Popen(command,stdout=log,stderr=log)
        try:
            for _ in range(150):
                if process.poll()is not None:raise AssertionError((temporary/"service.log").read_text())
                try:
                    with urllib.request.urlopen(base+"/health",timeout=1)as response:
                        if response.status==200:break
                except(urllib.error.URLError,TimeoutError):time.sleep(.1)
            else:raise AssertionError("C# studio service did not start")
            payload={"templateId":fixture["compilation"]["identifier"],"opt":fixture["compilation"]["output"]["content"],"optSha256":fixture["compilation"]["output"]["sha256"],"values":fixture["form_tests"]["valid"]["values"],"synthetic":True}
            for token in [key,proof(payload,purpose="review"),proof(payload,body_sha256="0"*64)]:
                post(payload,token,401);checks+=1
            unconfirmed={**payload,"synthetic":False};post(unconfirmed,proof(unconfirmed),400);checks+=1
            changed={**payload,"optSha256":"0"*64};post(changed,proof(changed),409);checks+=1
            assert counts["native"]==0
            token=proof(payload);report=post(payload,token,200);checks+=1
            assert report["valid"] is True and report["values_persisted"] is False and report["sent_to_cdr"] is False and report["clinical_approval"] is False
            assert report["template_sha256"]==payload["optSha256"]
            assert digest(report["composition"]["content"])==report["composition"]["sha256"]
            post(payload,token,401);checks+=1
            for case in ["missing","unexpected"]:
                body={**payload,"values":fixture["form_tests"][case]["values"]}
                report=post(body,proof(body),200);checks+=1
                assert report["valid"]is False and report["findings"]
            node_script="import {StudioClient} from "+json.dumps((ROOT/"chat/src/studio.mjs").as_uri())+";let raw='';for await(const chunk of process.stdin)raw+=chunk;const {config,session,input}=JSON.parse(raw);process.stdout.write(JSON.stringify(await new StudioClient(config).request(session,'form-test',input)));"
            node_input={"config":{"reviewEnabled":True,"sessionSeconds":3600,"origin":origin,"reviewKeyId":"fixture","reviewSigningKey":signing,"reviewApiOrigin":base},"session":{"reviewIdentity":{"issuer":issuer,"method":"interactive_local","subject":"synthetic-node-browser","tenant":issuer,"roles":[],"projectScopes":[],"started":int(time.time())}},"input":payload}
            response=json.loads(subprocess.check_output(["node","--input-type=module","-e",node_script],input=compact(node_input),text=True,timeout=100))
            assert response["valid"] is True and response["template_sha256"]==payload["optSha256"]
            checks+=1
            assert counts["native"]==4
            generated={}
            draft_target="/api/v1/studio/archetype-draft"
            for rm in ["COMPOSITION","SECTION","OBSERVATION","EVALUATION","INSTRUCTION","ACTION","ADMIN_ENTRY","CLUSTER","ELEMENT"]:
                draft={"name":"Synthetic draft "+rm,"conceptId":"studio_"+rm.lower(),"rmType":rm,"description":"Synthetic authoring shell; no clinical meaning or approval.","author":"Synthetic studio author","language":"en","knownIdentifiers":[]}
                response=post(draft,proof(draft,target=draft_target),200,path=draft_target)
                assert response["report"]["valid"] is True,response
                assert response["identifier"]=="openEHR-EHR-"+rm+"."+draft["conceptId"]+".v0"
                assert digest(response["content"])==response["sha256"]
                assert response["clinical_approval"] is False
                generated[rm]=response;checks+=1
            duplicate={**draft,"knownIdentifiers":[generated["ELEMENT"]["identifier"]]}
            post(duplicate,proof(duplicate,target=draft_target),400,path=draft_target);checks+=1
            template_target="/api/v1/studio/template-draft"
            creation={"name":"Synthetic Studio Template","composition":generated["COMPOSITION"]["identifier"],"entries":[generated["EVALUATION"]["identifier"]],"archetypes":[{"identifier":generated[rm]["identifier"],"content":generated[rm]["content"]} for rm in ["COMPOSITION","EVALUATION"]]}
            response=post(creation,proof(creation,target=template_target),200,path=template_target)
            template_result=response
            assert response["native_compile_check"]["valid"] is True,response
            assert digest(response["content"])==response["sha256"] and response["clinical_approval"] is False
            checks+=1
            assert not(temporary/"models").exists(),"Form tests must not save model artifacts"
            # Source writes run only in a second isolated fixture service with explicit authoring rights.
            process.terminate();process.wait(timeout=15)
            command=[value.replace("MODEL_REPOSITORY_WRITE_ENABLED=false","MODEL_REPOSITORY_WRITE_ENABLED=true") for value in command]
            process=subprocess.Popen(command,stdout=log,stderr=log)
            for _ in range(150):
                try:
                    with urllib.request.urlopen(base+"/health",timeout=1)as response:
                        if response.status==200:break
                except(urllib.error.URLError,TimeoutError):time.sleep(.1)
            else:raise AssertionError("Authoring fixture did not restart")
            project_data={"id":"studio","name":"Synthetic studio","description":"Isolated source-save contract"}
            project_request=urllib.request.Request(base+"/api/v1/projects",data=compact(project_data).encode(),headers={"Content-Type":"application/json","X-API-Key":key},method="POST")
            with urllib.request.urlopen(project_request,timeout=10)as response:assert response.status==201
            save_target="/api/v1/studio/save-source";writes={"roles":["modelling-modeller"],"project_scopes":["project:studio:write"]}
            def source_body(draft,revision=None,base_hash=None,path=None):
                return {"project":"studio","path":path or "archetypes/"+draft["filename"],"expectedRevision":revision,"baseSha256":base_hash or draft["sha256"],"content":draft["content"],"format":draft["format"],"dependencies":[],"confirmed":True,"sourceSha256":draft["sha256"]}
            body=source_body(generated["CLUSTER"])
            post(body,proof(body,target=save_target),403,path=save_target);checks+=1
            post(body,proof(body,target=save_target,roles=["modelling-modeller"],project_scopes=["project:studio:read"]),403,path=save_target);checks+=1
            saved=post(body,proof(body,target=save_target,**writes),200,path=save_target);checks+=1
            assert saved["saved"] is True and saved["clinical_approval"] is False
            first=saved["artifact"];assert first["sha256"]==body["sourceSha256"]
            changed={**generated["CLUSTER"],"content":generated["CLUSTER"]["content"].replace("Synthetic authoring shell; no clinical meaning or approval.","Edited synthetic source; no clinical approval.")}
            changed["sha256"]=digest(changed["content"])
            reused=source_body(changed,first["revision"],first["sha256"])
            refused=post(reused,proof(reused,target=save_target,**writes),400,path=save_target)
            assert "DRAFT_UUID_REUSED" in compact(refused);checks+=1
            changed["uid"]=str(uuid.uuid4())
            changed["content"]=changed["content"].replace(generated["CLUSTER"]["uid"],changed["uid"])
            changed["sha256"]=digest(changed["content"])
            update=source_body(changed,first["revision"],first["sha256"])
            second=post(update,proof(update,target=save_target,**writes),200,path=save_target)["artifact"];checks+=1
            assert second["revision"]!=first["revision"] and second["sha256"]==changed["sha256"]
            assert generated["CLUSTER"]["uid"] not in second["content"] and changed["uid"] in second["content"]
            post(update,proof(update,target=save_target,**writes),409,path=save_target);checks+=1
            duplicate_source=source_body(changed,path="archetypes/duplicate.adl")
            post(duplicate_source,proof(duplicate_source,target=save_target,**writes),400,path=save_target);checks+=1
            unconfirmed={**source_body(changed,second["revision"],second["sha256"]),"confirmed":False}
            post(unconfirmed,proof(unconfirmed,target=save_target,**writes),400,path=save_target);checks+=1
            patch_target="/api/v1/studio/binding-patch"
            legacy=(ROOT/"engine/src/test/resources/legacy/cluster.adl").read_text()
            patch={"content":legacy,"format":"adl2","dependencies":[],"sourceSha256":digest(legacy),"bindings":[{"group":"fixture","system":"fixture","version":"2026","localCode":"at0001","code":"REVIEWED"}]}
            patched=post(patch,proof(patch,target=patch_target),200,path=patch_target);checks+=1
            assert patched["report"]["valid"] is True
            assert "fixture(2026)::REVIEWED" in patched["content"]
            assert "Synthetische Gruppe" in patched["content"] and "Synthetic cluster" in patched["content"]
            assert digest(patched["content"])==patched["sha256"]
            assert patched["report"]["original_ontology"]["termBindings"]["fixture"]["items"]["at0001"]["terminologyVersion"]=="2026"
            smoke=runpy.run_path(str(ROOT/"scripts/mcp-smoke.py"))
            mcp=smoke["Client"](base+"/mcp")
            mcp.headers={"Accept":"application/json, text/event-stream","Content-Type":"application/json","X-API-Key":key}
            mcp.rpc("initialize",{"protocolVersion":"2025-11-25","capabilities":{},"clientInfo":{"name":"original-draft-release-contract","version":"1"}})
            mcp.rpc("notifications/initialized",notify=True)
            assert smoke["verify_original_draft"](mcp)["reused_uuid_rejection"]=="PASS";checks+=1
            if args.export_fixture:
                data={"schema":"modeller-studio-native-browser-fixture/1","generated_archetypes":generated,"generated_template":response,"binding_patch":{"input":patch,"result":patched}}
                # response was the actual template-draft response before source-write checks.
                data["generated_template"]=template_result
                args.export_fixture.parent.mkdir(parents=True,exist_ok=True)
                args.export_fixture.write_text(json.dumps(data,ensure_ascii=False,indent=2)+"\n")

            print(f"{checks} signed studio HTTP/native contracts passed; synthetic only; patient/CDR operations absent; source writes isolated and revision-fenced.")
        finally:
            process.terminate()
            try:process.wait(timeout=15)
            except subprocess.TimeoutExpired:process.kill();process.wait()
            native.shutdown()
