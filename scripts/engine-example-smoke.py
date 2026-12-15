#!/usr/bin/env python3
"""Compile the repository's existing openEHR model examples over real MCP; no clinical data or writes."""
import argparse
import hashlib
import importlib.util
import json
import os
import time
from pathlib import Path

spec = importlib.util.spec_from_file_location('mcp_smoke', Path(__file__).with_name('mcp-smoke.py'))
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)
parser = argparse.ArgumentParser()
parser.add_argument('--url', required=True)
parser.add_argument('--evidence', type=Path, required=True)
args = parser.parse_args()
os.environ.setdefault('AUTH_API_KEY', 'a' * 64)
client = module.Client(args.url)
client.rpc('initialize', {'protocolVersion': '2025-11-25', 'capabilities': {}, 'clientInfo': {'name': 'native-model-examples', 'version': '1'}})
client.rpc('notifications/initialized', notify=True)
root = Path(__file__).resolve().parent.parent / 'resources/examples/archetypes'
checks = []
expected_findings = json.loads((Path(__file__).resolve().parents[1] / 'tests/fixtures/engine/original-example-compliance.json').read_text())['cases']

def check_incomplete_example(result, key, content, fixture):
    expected = expected_findings.get(key)
    if expected is None:
        return False
    assert hashlib.sha256(content.encode()).hexdigest() == expected['source_sha256'], 'Original example changed; review its compliance findings explicitly'
    assert result.get('valid') is True and result.get('output'), result
    assert result.get('design_compliance') == 'OPEN_FINDINGS', result
    assert client.tool('opt_validate', {'content': result['output']['content']})['valid']
    findings = result.get('findings') or []
    assert findings and all(item.get('severity') == 'warning' for item in findings), findings
    translation_findings = [item for item in findings if item.get('code') == 'ENGINE_TEMPLATE_TRANSLATION_INCOMPLETE']
    assert translation_findings, findings
    actual = sorted([item['evidence'] for item in translation_findings], key=lambda x: (x['source'], x['language'], x['code']))
    assert actual == expected['missing_terms'], actual
    checks.append({'fixture': fixture, 'source_sha256': expected['source_sha256'], 'status': 'OPEN_COMPLIANCE_FINDING', 'primary_language_compilation_verified': True, 'opt_sha256': result['output']['sha256'], 'findings': findings})
    print(f'VERIFIED primary-language compilation of original {key}; {len(findings)} language/code gaps remain OPEN_COMPLIANCE_FINDING', flush=True)
    return True

sources = {}
for path in sorted(root.glob('*.adl')):
    # This example has required unfilled slots. It is a negative dependency case below.
    if 'translation_requirements' in path.name:
        continue
    content = path.read_bytes().decode('utf-8')
    identifier = path.stem
    sources[identifier] = content
    kind = identifier.split('-')[2].split('.')[0]
    oet = f'<template xmlns="openEHR/v1/Template" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><id>synthetic-{kind.lower()}-probe</id><name>Synthetic {kind} compiler probe</name><definition xsi:type="{kind}" archetype_id="{identifier}"/></template>'
    result = client.tool('template_compile', {'content': oet, 'dependencies': [{'identifier': identifier, 'content': content}]})
    if check_incomplete_example(result, identifier, content, str(path.relative_to(root.parent.parent.parent))):
        continue
    assert result['valid'] and result['output']['format'] == 'opt14_xml'
    assert result['checks']['full_aom_semantics'] == 'NOT_EXECUTED' and not result['clinical_approval']
    assert result['dependencies'][0]['sha256'] == hashlib.sha256(content.encode()).hexdigest()
    output = result['output']
    assert output['sha256'] == hashlib.sha256(output['content'].encode()).hexdigest()
    assert client.tool('opt_validate', {'content': output['content']})['valid']
    checks.append({'fixture': str(path.relative_to(root.parent.parent.parent)), 'source_sha256': hashlib.sha256(content.encode()).hexdigest(), 'opt_sha256': output['sha256'], 'status': 'PASS'})
    sources[identifier] = content
    print(f'PASS original {kind} example compiled and independently revalidated', flush=True)

encounter = 'openEHR-EHR-COMPOSITION.encounter.v1'
pressure = 'openEHR-EHR-OBSERVATION.blood_pressure.v2'
template = f'<template xmlns="openEHR/v1/Template" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><id>synthetic-composed-probe</id><name>Synthetic encounter with observation</name><definition xsi:type="COMPOSITION" archetype_id="{encounter}"><Content xsi:type="OBSERVATION" archetype_id="{pressure}" path="/content" min="1" max="1"/></definition></template>'
dependencies = [{'identifier': identifier, 'content': sources[identifier]} for identifier in [encounter, pressure]]
result = client.tool('template_compile', {'content': template, 'dependencies': dependencies})
assert {item['identifier']: hashlib.sha256(item['content'].encode()).hexdigest() for item in dependencies} == expected_findings['composed']['dependency_sha256']
assert check_incomplete_example(result, 'composed', template, 'Synthetic OET composing original Encounter and Blood Pressure archetypes')
reversed_result = client.tool('template_compile', {'content': template, 'dependencies': list(reversed(dependencies))})
assert sorted([item['evidence'] for item in reversed_result['findings'] if item.get('code') == 'ENGINE_TEMPLATE_TRANSLATION_INCOMPLETE'], key=lambda x: (x['source'], x['language'], x['code'])) == expected_findings['composed']['missing_terms']
assert reversed_result['valid'] is True and reversed_result['output'] == result['output']

required = root / 'openEHR-EHR-ADMIN_ENTRY.translation_requirements.v1.adl'
template = f'<template xmlns="openEHR/v1/Template" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><id>synthetic-missing-dependency</id><name>Synthetic negative dependency test</name><definition xsi:type="ADMIN_ENTRY" archetype_id="{required.stem}"/></template>'
result = client.tool('template_compile', {'content': template, 'dependencies': [{'identifier': required.stem, 'content': required.read_bytes().decode('utf-8')}]}, error=True)
code = result['structuredContent']['error']['code']
assert code == 'ENGINE_REQUIRED_SLOT_UNFILLED'
checks.append({'fixture': str(required.relative_to(root.parent.parent.parent)), 'status': 'EXPECTED_REJECTION', 'code': code})
print('PASS required unfilled slot remains a compilation error', flush=True)
args.evidence.write_text(json.dumps({'status': 'PASS_TECHNICAL_CHECKS', 'design_compliance': 'OPEN_FINDINGS', 'recorded_at': time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime()), 'checks': checks,
    'scope': 'Existing repository examples and synthetic OET assembly; OPT XML schema/RM profile, not full AOM semantics, Designer interoperability or clinical qualification.',
    'clinical_approval': False, 'repository_writes': False}, indent=2) + '\n')
