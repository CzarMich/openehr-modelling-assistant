#!/usr/bin/env python3
"""Compile exact synthetic OET inputs and retain untouched OPTs and engine evidence."""
import argparse, hashlib, json, pathlib, re, subprocess


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--evidence-dir", required=True, type=pathlib.Path)
    parser.add_argument("--authored-json", type=pathlib.Path, help="Exact result from the PHP or C# OET authoring acceptance.")
    args = parser.parse_args()
    root = pathlib.Path(__file__).resolve().parents[1]
    target = root / "engine/target"
    jars = list(target.glob("engine-*.jar"))
    if len(jars) != 1 or not (target / "lib").is_dir():
        parser.error("Run mvn -B -ntp -f engine/pom.xml verify first.")
    evidence = args.evidence_dir.resolve()
    evidence.mkdir(parents=True, exist_ok=True)
    fixture = root / "engine/src/test/resources/legacy"
    deps = []
    for name in ("composition", "section", "evaluation", "cluster"):
        content = (fixture / (name + ".adl")).read_text()
        deps.append(dict(identifier=re.search(r"openEHR-\S+", content)[0], content=content,
                         sha256=hashlib.sha256(content.encode()).hexdigest()))
    oet = (fixture / "nested.oet").read_text()
    marker = '<Rule path="/items[at0001]" annotation="Synthetic annotation; not clinical advice."/>'
    variants = {
        "baseline": oet,
        "excluded": oet.replace(marker, '<Rule path="/items[at0001]" min="0" max="0"/>'),
        "constrained": oet.replace(marker, '<Rule path="/items[at0001]"><constraint xsi:type="textConstraint"><includedValues>Allowed synthetic value</includedValues></constraint></Rule>'),
        "unbounded": oet.replace(' max="1"', ' max="*"'),
    }
    authored = None
    if args.authored_json:
        authored = json.loads(args.authored_json.read_text())
        variants["authored"] = authored["content"]
    manifest = dict(schema_version=1, synthetic_only=True, clinical_approval=False, normalizations=[],
                    repository_commit=subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=root, text=True).strip(),
                    java=subprocess.run(["java", "-version"], capture_output=True, text=True).stderr.strip(), cases=[])
    for name, source in variants.items():
        source = source.replace("Synthetic Legacy Compiler Test", "Synthetic OPT conformance " + name)
        case_deps = [dict(d) for d in (authored["dependencies"] if name == "authored" else deps)]
        if name == "excluded":
            # This synthetic design allows an empty cluster; a 1..* container with its only child excluded is unsatisfiable.
            case_deps[-1]["content"] = case_deps[-1]["content"].replace("items cardinality matches {1..*", "items cardinality matches {0..*")
            case_deps[-1]["sha256"] = hashlib.sha256(case_deps[-1]["content"].encode()).hexdigest()
        request = dict(operation="compile/template", content=source, dependencies=case_deps)
        (evidence / (name + ".request.json")).write_text(json.dumps(request, indent=2))
        result = json.loads(subprocess.check_output(["java", "-Xmx256m", "-cp", str(jars[0]) + ":" + str(target / "lib/*"),
                            "org.openehr.modelling.engine.Worker"], input=json.dumps(request).encode(), cwd=root))
        (evidence / (name + ".report.json")).write_text(json.dumps(result, indent=2))
        assert result.get("ok") and result["data"].get("valid"), result
        data = result["data"]; output = data["output"]
        raw = output["content"].encode()
        assert hashlib.sha256(raw).hexdigest() == output["sha256"]
        (evidence / (name + ".opt")).write_bytes(raw)
        manifest["cases"].append(dict(name=name, input_sha256=hashlib.sha256(source.encode()).hexdigest(),
            output_sha256=output["sha256"], dependencies=data["dependencies"], engine=data["engine"],
            technical_status=data["status"], design_compliance=data.get("design_compliance", "NOT_ASSESSED")))
    (evidence / "build-manifest.json").write_text(json.dumps(manifest, indent=2))
    print(json.dumps(dict(generated=len(variants), raw_opt_directory=str(evidence), normalizations=[])))

if __name__ == "__main__":
    main()
