#!/usr/bin/env python3
"""AMCDR installed-image acceptance, exclusively against the disposable synthetic database."""
import argparse, copy, hashlib, json, os, re, sys
from pathlib import Path
from urllib.parse import quote


def version_uid(etag):
    return re.sub(r'^W/', '', etag, flags=re.I).strip('"')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--evidence-dir", type=Path, required=True)
    parser.add_argument("--template-prefix", required=True)
    args = parser.parse_args()
    if os.environ.get("AMCDR_ENV") != "test" or "@modeller-opt-db/opt_conformance" not in os.environ.get("AMCDR_DATABASE_URL", ""):
        parser.error("This fixture refuses execution outside the isolated synthetic test database.")
    from fastapi.testclient import TestClient
    from sqlalchemy import select
    from app.main import app
    from app.db.session import SessionLocal
    from app.models.governance import Tenant
    from app.models.demographics import Person, Patient
    from app.models.templates import OptSource, Template, TemplateVersion
    from app.core.tenant_context import TenantContext, tenant_context_scope
    report = dict(profile="AMCDR installed image / in-process HTTP / disposable PostgreSQL", synthetic_only=True,
                  clinical_approval=False, normalizations=[],
                  media_types=dict(template="application/xml", composition="application/openehr.wt.flat+json"),
                  template_header="openEHR-TEMPLATE-ID", ehr_subject="explicit synthetic patient_id", checks=[])
    evidence = args.evidence_dir
    with SessionLocal() as db:
        tenant = db.scalar(select(Tenant).where(Tenant.key == "synthetic-opt"))
        if tenant is None:
            tenant = Tenant(key="synthetic-opt", name="Synthetic OPT verification"); db.add(tenant); db.commit(); db.refresh(tenant)
        tid = tenant.id
    client = TestClient(app, raise_server_exceptions=False)
    def call(label, method, path, **kwargs):
        response = client.request(method, path, **kwargs)
        raw = response.content
        (evidence / ("cdr-" + label + ".response")).write_bytes(raw)
        item = dict(label=label, http_status=response.status_code, headers=dict(response.headers), response_sha256=hashlib.sha256(raw).hexdigest())
        report["checks"].append(item)
        return response, item
    def verdict(item, ok, reason):
        item["status"] = "PASS" if ok else "OPEN_FINDING"
        item["reason"] = reason
    try:
      with tenant_context_scope(TenantContext(tenant_id=tid, is_system=True, source="isolated-synthetic-fixture")):
        # Exercise the actual authentication/tenant/record-access middleware using a disposable identity.
        from app.models.security import LocalUser
        from app.models.governance import UserMembership, RoleAssignment
        from app.services.auth_service import sign_token
        from app.core.config import get_settings
        import secrets, time
        settings = get_settings()
        settings.auth_global_required = True
        if not settings.token_signing_key:
            settings.token_signing_key = secrets.token_hex(32)
        with SessionLocal() as db:
            user=LocalUser(username="synthetic-opt-"+secrets.token_hex(8),display_name="Synthetic conformance tester",password_hash="disabled",password_salt="disabled")
            db.add(user);db.flush()
            membership=UserMembership(user_ref=str(user.id));db.add(membership);db.flush()
            db.add(RoleAssignment(membership_id=membership.id,role_key="super_admin"));db.commit()
            user_id=str(user.id)
        token=sign_token({"sub":user_id,"tenant_id":str(tid),"exp":int(time.time())+3600})
        client.headers["Authorization"]="Bearer "+token
        report["authentication"]="Actual signed token, synthetic tenant membership and role; no external credentials."
        for path in sorted(evidence.glob("*.opt")):
            name = path.stem; key = args.template_prefix + "-" + name; raw = path.read_bytes()
            with SessionLocal() as db:
                stored = db.scalar(select(OptSource).join(TemplateVersion, OptSource.template_version_id == TemplateVersion.id).join(Template, TemplateVersion.template_id == Template.id).where(Template.key == key).order_by(TemplateVersion.version.desc()))
                if stored is not None:
                    assert stored.source_text.encode() == raw, "Registered template differs from exact raw build: " + key
                    report["checks"].append(dict(label="reuse-"+name,status="PASS",sha256=hashlib.sha256(raw).hexdigest(),reason="Exact registered source checked before reuse."))
                    continue
            response,item = call("register-"+name,"POST","/openehr/v1/definition/template/adl1.4?templateId="+quote(key),content=raw,headers={"Content-Type":"application/xml","Accept":"application/json","Prefer":"return=representation"})
            verdict(item,response.status_code==201,"Raw, unadapted generated OPT registration.")
            assert response.status_code==201, response.text
            with SessionLocal() as db:
                stored = db.scalar(select(OptSource).join(TemplateVersion, OptSource.template_version_id == TemplateVersion.id).join(Template, TemplateVersion.template_id == Template.id).where(Template.key == key))
                assert stored.source_text.encode()==raw, "Stored raw OPT differs from generated output."
        with SessionLocal() as db:
            person=Person(given_name="Synthetic",family_name="Wound advice test");db.add(person);db.flush()
            patient=Patient(person_id=person.id);db.add(patient);db.commit();pid=patient.id
        response,item=call("create-ehr","POST","/openehr/v1/ehr",json={"patient_id":str(pid)},headers={"Prefer":"return=representation"})
        verdict(item,response.status_code==201,"Explicit synthetic EHR subject.");assert response.status_code==201,response.text
        eid=response.json()["ehr_id"];eid=eid["value"] if isinstance(eid,dict) else eid
        sample=client.get("/openehr/v1/definition/template/adl1.4/"+args.template_prefix+"-baseline/example?format=flat_json",headers={"Accept":"application/json"})
        assert sample.status_code==200,sample.text
        candidates=[key for key in sample.json() if not key.startswith("ctx/")]
        assert len(candidates)==1,candidates
        field=candidates[0]
        flat={"ctx/language":"en","ctx/territory":"DE","ctx/composer_name":"Synthetic tester","ctx/time":"2026-12-13T12:00:00Z","ctx/category|code":"433",field:"Synthetic first wound advice"}
        def headers(template):
            return {"Content-Type":"application/openehr.wt.flat+json","Accept":"application/json","Prefer":"return=representation","OpEnEhR-TeMpLaTe-Id":args.template_prefix+"-"+template}
        response,item=call("create-valid","POST",f"/openehr/v1/ehr/{eid}/composition",json=flat,headers=headers("baseline"))
        verdict(item,response.status_code==201,"Valid synthetic composition accepted.");assert response.status_code==201,response.text
        cid=response.json()["composition_id"];etag=response.headers.get("etag","")
        assert version_uid(etag)==response.json()["version_uid"], "Case-insensitive/weak ETag handling mismatch."
        response,item=call("read-valid","GET",f"/openehr/v1/ehr/{eid}/composition/{cid}",headers={"Accept":"application/openehr.wt.flat+json"})
        verdict(item,response.status_code==200 and response.json().get(field)==flat[field],"Persisted clinical field value, excluding feeder-audit-only copies.")
        negatives=[("required-missing","baseline",{k:v for k,v in flat.items() if k!=field},r"required|minimum|min_occurs|missing"),
                   ("value-outside-list","constrained",flat,r"allowed|list|constraint|value|domain"),
                   ("excluded-present","excluded",flat,r"excluded|maximum|max_occurs|unknown|unmapped|not allowed")]
        for label,template,payload,reason_pattern in negatives:
            response,item=call(label,"POST",f"/openehr/v1/ehr/{eid}/composition",json=payload,headers=headers(template))
            rejected=response.status_code in (400,422) and bool(re.search(reason_pattern,response.text,re.I))
            verdict(item,rejected,"Requires a constraint-related rejection reason; acceptance stays an open compliance finding.")
            if response.status_code in (200,201):
                nid=response.json().get("composition_id")
                persisted,detail=call(label+"-persisted","GET",f"/openehr/v1/ehr/{eid}/composition/{nid}",headers={"Accept":"application/openehr.wt.flat+json"})
                detail["status"]="OPEN_FINDING";detail["persisted_test_value"]=persisted.json().get(field)
                detail["reason"]="Read-back evidence of accepted negative-case content; never counted as conformance success."
        amended=dict(flat);amended[field]="Updated synthetic wound advice"
        update_headers=headers("baseline");update_headers["If-Match"]=etag
        response,item=call("amend-valid","PUT",f"/openehr/v1/ehr/{eid}/composition/{cid}",json=amended,headers=update_headers)
        verdict(item,response.status_code==200,"Version-conditional amendment with the returned weak ETag.")
        assert response.status_code==200,response.text
        new_etag=response.headers.get("etag","")
        response,item=call("read-amended","GET",f"/openehr/v1/ehr/{eid}/composition/{cid}",headers={"Accept":"application/openehr.wt.flat+json"})
        verdict(item,response.status_code==200 and response.json().get(field)==amended[field],"Amended content checked, not just revision counts.")
        response,item=call("amend-invalid","PUT",f"/openehr/v1/ehr/{eid}/composition/{cid}",json={k:v for k,v in flat.items() if k!=field},headers={**headers("baseline"),"If-Match":new_etag})
        verdict(item,response.status_code in (400,422) and bool(re.search(r"required|minimum|min_occurs|missing",response.text,re.I)),"Amendment must enforce the same requiredness as creation.")
        path="content[openEHR-EHR-SECTION.engine_fixture.v1]/items[openEHR-EHR-EVALUATION.engine_fixture.v1]/data[at0001]/items[openEHR-EHR-CLUSTER.engine_fixture.v1]/items[at0001]/value/value"
        q=f"SELECT c/{path} AS test_value FROM EHR e[ehr_id/value = '{eid}'] CONTAINS COMPOSITION c WHERE c/uid/value = '{version_uid(new_etag)}'"
        response,item=call("query-value","POST","/openehr/v1/query/aql",json={"q":q})
        rows=response.json().get("rows",[]) if response.status_code==200 else []
        verdict(item,response.status_code==200 and amended[field] in json.dumps(rows),"AQL must return the actual amended field value.")
        # A wrong template is independently tested on canonical input; no ambient template substitution is allowed.
        response,item=call("unknown-template","POST",f"/openehr/v1/ehr/{eid}/composition",json=flat,headers={**headers("baseline"),"OpEnEhR-TeMpLaTe-Id":args.template_prefix+"-does-not-exist"})
        verdict(item,response.status_code in (400,404,422) and "template" in response.text.lower(),"Unknown template must be rejected explicitly.")
    except Exception as error:
        report["harness_error"]=str(error)
    report["open_findings"]=[x["label"] for x in report["checks"] if x.get("status")=="OPEN_FINDING"]
    report["status"]="FAIL" if report.get("harness_error") else "OPEN_FINDINGS" if report["open_findings"] else "PASS_TESTED_PROFILE"
    (evidence/"cdr-acceptance.json").write_text(json.dumps(report,indent=2))
    print(json.dumps({k:report[k] for k in ("status","open_findings")}|({"harness_error":report["harness_error"]} if report.get("harness_error") else {})))
    return 0 if report["status"]=="PASS_TESTED_PROFILE" else 1

if __name__=="__main__":
    sys.exit(main())
