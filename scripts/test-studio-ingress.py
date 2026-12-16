#!/usr/bin/env python3
"""Exercise the actual pinned gateway with synthetic HTTP upstreams; no service auth or clinical claim."""
import argparse,hashlib,http.server,json,os,socket,subprocess,tempfile,threading,time,urllib.request,urllib.error,uuid
from pathlib import Path
p=argparse.ArgumentParser();p.add_argument("--image",required=True);args=p.parse_args()
root=Path(__file__).resolve().parents[1]
def port():
    with socket.socket()as sock:sock.bind(("127.0.0.1",0));return sock.getsockname()[1]
servers=[]
def upstream(label):
    class Handler(http.server.BaseHTTPRequestHandler):
        def do_POST(self):
            data=self.rfile.read(int(self.headers["Content-Length"]))
            body=json.dumps({"upstream":label,"path":self.path,"sha256":hashlib.sha256(data).hexdigest(),"size":len(data)}).encode()
            if self.path.endswith("?delay=31"):time.sleep(31)
            try:
                self.send_response(200);self.send_header("Content-Type","application/json");self.send_header("Content-Length",str(len(body)));self.end_headers();self.wfile.write(body)
            except (BrokenPipeError,ConnectionResetError):pass
        def log_message(self,*args):pass
    server=http.server.ThreadingHTTPServer(("127.0.0.1",0),Handler)
    threading.Thread(target=server.serve_forever,daemon=True).start();servers.append(server);return server.server_port
application=upstream("application");chat=upstream("chat");gateway=port();name="studio-gateway-"+uuid.uuid4().hex[:12]
with tempfile.TemporaryDirectory(prefix="studio-gateway-")as directory:
    temporary=Path(directory);temporary.chmod(0o755)
    config=temporary/"Caddyfile";config.write_text((root/".docker/Caddyfile").read_text().replace(":8343 {",":"+str(gateway)+" {"));config.chmod(0o644)
    command=["docker","run","--rm","--name",name,"--network","host","-v",str(config)+":/etc/caddy/Caddyfile:ro","-e","MODELLING_APP_UPSTREAM=127.0.0.1:"+str(application),"-e","MODELLING_CHAT_UPSTREAM=127.0.0.1:"+str(chat),args.image,"caddy","run","--config","/etc/caddy/Caddyfile","--adapter","caddyfile"]
    with (temporary/"gateway.log").open("w")as log:
        process=subprocess.Popen(command,stdout=log,stderr=log)
        try:
            for _ in range(600):
                if process.poll()is not None:raise AssertionError((temporary/"gateway.log").read_text())
                try:
                    with socket.create_connection(("127.0.0.1",gateway),timeout=.2):break
                except OSError:time.sleep(.1)
            else:raise AssertionError("The pinned gateway did not start")
            checks=0
            def post(path,size,expected,label=None,timeout=30):
                data=b"x"*size
                request=urllib.request.Request("http://127.0.0.1:"+str(gateway)+path,data=data,headers={"Content-Type":"application/json"},method="POST")
                try:
                    with urllib.request.urlopen(request,timeout=timeout)as response:status=response.status;result=json.load(response)
                except urllib.error.HTTPError as error:status=error.code;result=None
                assert status==expected,(path,status,expected)
                if label:assert result=={"upstream":label,"path":path,"sha256":hashlib.sha256(data).hexdigest(),"size":size},result
            for operation in ["form-test","code-check","archetype-draft","template-draft","binding-patch","save-source"]:
                post("/api/v1/studio/"+operation,3*1024*1024,200,"application");checks+=1
                post("/chat/api/studio/"+operation,3*1024*1024,200,"chat");checks+=1
            for path in ["/chat/api/model-viewer","/chat/api/model-export"]:
                post(path,7*1024*1024,200,"chat");post(path,8388609,413);checks+=2
            for path in ["/api/v1/studio/form-test","/chat/api/studio/form-test"]:
                post(path,6291457,413);checks+=1
            post("/chat/api/unrelated",3*1024*1024,413);checks+=1
            post("/api/v1/unrelated",0,404);checks+=1
            post("/chat/api/studio/form-test?delay=31",0,200,"chat",timeout=90);checks+=1
            print(str(checks)+" packaged gateway routing/body-limit contracts passed; synthetic echo upstreams only.")
        finally:
            subprocess.run(["docker","stop","-t","2",name],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
            process.wait(timeout=15)
            for server in servers:server.shutdown()
