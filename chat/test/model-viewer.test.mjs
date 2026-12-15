import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { inspectModel } from "../src/model-viewer.mjs";
import { buildModelTree, summarizeModel, typeInfo } from "../../public/chat/model-map.mjs";
const hash = (content) => createHash("sha256").update(content).digest("hex");
const nodes = [
    {
        index: 0,
        parent_index: null,
        path: "/",
        rm_type: "COMPOSITION",
        occurrences: "1..1",
        label: "Synthetic encounter",
        archetype: "openEHR-EHR-COMPOSITION.encounter.v1",
        constraint_kind: "C_ARCHETYPE_ROOT",
    },
    {
        index: 1,
        parent_index: 0,
        path: "/content[a]",
        rm_type: "EVALUATION",
        occurrences: "0..*",
        archetype: "openEHR-EHR-EVALUATION.review.v1",
        constraint_kind: "C_ARCHETYPE_ROOT",
    },
    {
        index: 2,
        parent_index: 1,
        path: "/content[a]/protocol/items[b]",
        rm_type: "CLUSTER",
        occurrences: "1..1",
        locally_required: true,
        effective_required: false,
        optional_ancestors: ["/content[a]/protocol"],
    },
    {
        index: 3,
        parent_index: 0,
        path: "/content[b]",
        rm_type: "EVALUATION",
        occurrences: "0..0",
        archetype: "openEHR-EHR-EVALUATION.review.v1",
        constraint_kind: "C_ARCHETYPE_ROOT",
    },
];
function fixture(input = {}) {
    const calls = [];
    const report = {
        content_sha256: hash("source"),
        valid: true,
        status: "PASS",
        profile: "fixture",
        clinical_approval: false,
        inspection: { paths: nodes },
        findings: [
            {
                severity: "warning",
                code: "MANDATORY_NODE_OPTIONAL_ANCESTOR",
                location: nodes[2].path,
                message: "Optional ancestor.",
            },
        ],
        ...input,
    };
    return {
        calls,
        report,
        client: {
            tools: async () => [{ name: "model_inspect" }, { name: "template_compile" }],
            call: async (name, args) => {
                calls.push({ name, args });
                return { structuredContent: { success: true, result: report } };
            },
        },
    };
}
test("native viewer uses read-only native inspection and keeps open design findings", async () => {
    const f = fixture();
    const view = await inspectModel(f.client, { content: "source", format: "opt14" });
    assert.equal(f.calls[0].name, "model_inspect");
    assert.equal(view.nodes.length, 4);
    assert.equal(view.validation.findings.length, 1);
    assert.equal(view.clinical_approval, false);
    assert.equal(view.requirements_coverage, "NOT_ASSESSED");
    assert.equal(view.source_sha256, hash("source"));
});
test("OET inspection compiles exact supplied sources and verifies generated output hashes", async () => {
    const compiled = { content: "compiled OPT", sha256: hash("compiled OPT"), format: "opt14_xml" };
    const f = fixture({ output: compiled });
    const dependencies = [{ identifier: "openEHR-EHR-COMPOSITION.encounter.v1", content: "original archetype bytes" }];
    f.report.dependencies = dependencies.map((dep) => ({ identifier: dep.identifier, sha256: hash(dep.content) }));
    const view = await inspectModel(f.client, { content: "source", format: "oet", dependencies });
    assert.deepEqual(f.calls, [{ name: "template_compile", args: { content: "source", dependencies } }]);
    assert.deepEqual(view.compiled, compiled);
    f.report.output.sha256 = "0".repeat(64);
    await assert.rejects(inspectModel(f.client, { content: "source", format: "oet", dependencies }), /integrity/);
    f.report.output.sha256 = hash(f.report.output.content);
    f.report.dependencies[0].sha256 = "0".repeat(64);
    await assert.rejects(
        inspectModel(f.client, { content: "source", format: "oet", dependencies }),
        /dependency revisions/,
    );
});
test("invalid models retain findings without invented nodes; stale or ambiguous hierarchy is refused", async () => {
    const invalid = fixture({
        valid: false,
        findings: [{ severity: "error", code: "MISSING_TERM", location: "/items", message: "Missing term." }],
    });
    const view = await inspectModel(invalid.client, { content: "source", format: "adl2" });
    assert.deepEqual(view.nodes, []);
    assert.equal(view.validation.findings[0].code, "MISSING_TERM");
    for (const bad of [
        fixture({ content_sha256: hash("other") }),
        fixture({ inspection: { paths: nodes.map((n) => ({ ...n, parent_index: 999 })) } }),
    ])
        await assert.rejects(inspectModel(bad.client, { content: "source" }), /source bytes|hierarchy/);
});
test("model map preserves repeated placements, RM types, exclusions and conditional requiredness", async () => {
    const f = fixture();
    const view = await inspectModel(f.client, { content: "source", format: "opt14" });
    const tree = buildModelTree(view.nodes);
    assert.equal(tree.root.children.length, 2);
    assert.equal(tree.root.children[0].children[0].rm_type, "CLUSTER");
    assert.equal(tree.root.children[1].path, "/content[b]");
    const report = summarizeModel(view);
    assert.equal(report.conditionalRequired, 1);
    assert.equal(report.excluded, 1);
    assert.equal(report.warnings, 1);
    assert.equal(report.byType.EVALUATION, 2);
    assert.equal(report.archetypes.find((a) => a.identifier.includes("review")).placements, 2);
    assert.notEqual(typeInfo("OBSERVATION").icon, typeInfo("EVALUATION").icon);
    assert.throws(() => buildModelTree(nodes.map((n) => ({ ...n, parent_index: null }))), /incomplete/);
});
