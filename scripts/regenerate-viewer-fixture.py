#!/usr/bin/env python3
"""Regenerate the synthetic viewer fixture through the actual native worker."""
import argparse, hashlib, json, pathlib, re, subprocess
parser=argparse.ArgumentParser()
parser.add_argument("--classpath", required=True)
args=parser.parse_args()
root=pathlib.Path(__file__).resolve().parents[1]
fixtures=root/"engine/src/test/resources/legacy"
def sha(content): return hashlib.sha256(content.encode()).hexdigest()
def native(operation, content, dependencies, valid=True):
    request={"operation":operation,"content":content,"dependencies":dependencies}
    run=subprocess.run(["java","-Xmx768m","-cp",args.classpath,"org.openehr.modelling.engine.Worker"],
        input=json.dumps(request),text=True,capture_output=True,check=True,timeout=90)
    report=json.loads(run.stdout)
    assert report.get("ok"), report.get("error")
    assert report["data"]["valid"] is valid, report["data"].get("findings")
    return report["data"]
source=(fixtures/"nested.oet").read_bytes().decode()
dependencies=[]
for name in ["composition","section","evaluation","cluster"]:
    content=(fixtures/(name+".adl")).read_bytes().decode()
    identifier=re.search(r"openEHR-[A-Za-z0-9_.-]+",content)[0]
    dependencies.append({"identifier":identifier,"content":content,"sha256":sha(content)})
compiled=native("compile/template",source,dependencies)
inspection=native("inspect/opt",compiled["output"]["content"],[])
payload={"source":source,"dependencies":[{"identifier":d["identifier"],"sha256":d["sha256"]} for d in dependencies],
    "compilation":compiled,"inspection":inspection,
    "provenance":{"kind":"Synthetic native-worker fixture; not clinical acceptance",
        "source_sha256":sha(source),"output_sha256":compiled["output"]["sha256"],
        "engine_sources":{name:hashlib.sha256((root/"engine/src/main/java/org/openehr/modelling/engine"/name).read_bytes()).hexdigest()
            for name in sorted(p.name for p in (root/"engine/src/main/java/org/openehr/modelling/engine").glob("*.java"))}}}
edited_source=source.replace("Synthetic annotation; not clinical advice.","Reviewed annotation; not clinical advice.")
edited_compilation=native("compile/template",edited_source,dependencies)
payload["edited"]={"source":edited_source,"compilation":edited_compilation,"inspection":native("inspect/opt",edited_compilation["output"]["content"],[])}
cluster_source=(fixtures/"cluster.adl").read_text()
payload["archetype"]={"source":cluster_source,"inspection":native("inspect/archetype",cluster_source,[])}
form_values={
    "ctx/language":"en",
    "fixture/synthetic_section/fixture/fixture/text_element":"Synthetic value",
    "ctx/territory":"UG",
    "fixture/composer|name":"Synthetic studio tester",
    "fixture/category|code":"431",
    "fixture/category|value":"persistent",
    "fixture/category|terminology":"openehr",
}
form_dependency=[{"identifier":compiled["identifier"],"content":compiled["output"]["content"],"sha256":compiled["output"]["sha256"]}]
form_missing={key:value for key,value in form_values.items() if not key.endswith("/text_element")}
form_unexpected={**form_values,"fixture/unexpected_field":"Synthetic rejected input"}
payload["form_tests"]={}
for key,values,valid in [("valid",form_values,True),("missing",form_missing,False),("unexpected",form_unexpected,False)]:
    content=json.dumps(values,ensure_ascii=False,separators=(",",":"))
    payload["form_tests"][key]={"values":values,"input_sha256":sha(content),"report":native("validate/form",content,form_dependency,valid)}
target=root/"chat/test/fixtures/model-viewer/native.json"
target.parent.mkdir(parents=True,exist_ok=True)
target.write_text(json.dumps(payload,ensure_ascii=False,indent=2)+"\n")
formatter=root/"chat/node_modules/.bin/prettier"
if not formatter.is_file(): raise SystemExit("Install locked chat dependencies before formatting the fixture.")
subprocess.run([str(formatter),"--write",str(target)],check=True)
print("Recorded native hierarchy for",len(inspection["inspection"]["paths"]),"synthetic model nodes.")
