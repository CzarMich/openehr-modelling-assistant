import test from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { mkdtempSync, rmSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { WorkspaceTools } from "../src/workspace-tools.mjs";
const hash = (value) => createHash("sha256").update(value).digest("hex");
const envelope = (result) => ({ structuredContent: { success: true, result } });
const identifier = "openEHR-EHR-EVALUATION.original_fixture.v0";
const content =
    "archetype (adl_version=1.4)\n    " +
    identifier +
    "\nconcept\n    [at0000]\ndefinition\n    EVALUATION[at0000] matches {*}\n";
function fixture(t) {
    const dataDir = mkdtempSync(join(tmpdir(), "local-archetype-workflow-"));
    t.after(() => rmSync(dataDir, { recursive: true, force: true }));
    const config = { dataDir, providerEncryptionKey: "ab".repeat(32), retentionDays: 30 };
    const catalogue = JSON.parse(
        readFileSync(new URL("../../dotnet/contracts/modelling-baseline.json", import.meta.url)),
    ).tools.filter((item) => ["archetype_draft", "template_build_oet"].includes(item.name));
    const calls = [];
    const mcp = {
        tools: async () => catalogue,
        call: async (name, args) => {
            calls.push({ name, args });
            if (name === "archetype_draft")
                return envelope({
                    identifier,
                    content,
                    filename: identifier + ".adl",
                    sha256: hash(content),
                    valid: true,
                    edition: "1 (local draft)",
                    clinical_approval: false,
                });
            if (name === "model_draft_revise") {
                const uid = randomUUID();
                return envelope({
                    uid,
                    logicalId: identifier,
                    previousSha256: hash(args.previousContent || args.content),
                    content: args.content.replace("archetype (", "archetype (uid=" + uid + "; "),
                    validationRequired: true,
                });
            }
            assert.equal(name, "template_build_oet");
            assert.equal(args.archetypeDraftIds, undefined);
            const source = args.archetypes.find((item) => item.identifier === identifier);
            assert.equal(source.content, content);
            return envelope({
                content: "<template>synthetic original model</template>",
                dependencies: [{ ...source, sha256: hash(source.content) }],
                native_compile_check: {
                    valid: true,
                    status: "PASS",
                    inspection: { paths: [{ path: "/content[" + identifier + "]" }] },
                },
                clinical_approval: false,
            });
        },
    };
    const conversation = { id: "original-local-conversation" };
    const open = () =>
        new WorkspaceTools(mcp, { config }, null, "alice", conversation, null, false, null, {
            task: { mode: "generator" },
        });
    return { open, calls };
}
test("a private original archetype survives reopening and hydrates exact template dependency bytes", async (t) => {
    const f = fixture(t);
    const workspace = f.open();
    await workspace.tools();
    const response = await workspace.call("archetype_draft", {});
    const result = response.structuredContent.result;
    assert(result.draftId);
    assert.equal(workspace.checkpoints.getDraft(result.draftId).content, content);
    const reopened = f.open();
    const tools = await reopened.tools();
    assert(tools.find((item) => item.name === "template_build_oet").inputSchema.properties.archetypeDraftIds);
    const build = await reopened.call("template_build_oet", {
        name: "Original assessment",
        composition: "openEHR-EHR-COMPOSITION.encounter.v1",
        entries: [identifier],
        archetypeDraftIds: [result.draftId],
    });
    const output = build.structuredContent.result;
    assert.equal(output.localArchetypes[0].sha256, hash(content));
    assert.equal(output.provenance[identifier].kind, "original_local_draft");
    assert.equal(
        reopened.packages.entry("<template>synthetic original model</template>").dependencies[0].content,
        content,
    );
    assert.deepEqual(
        f.calls.map((call) => call.name),
        ["archetype_draft", "template_build_oet"],
    );
});
test("local dependency hydration rejects wrong artifact kinds, conflicts and independent-review reuse", async (t) => {
    const f = fixture(t),
        workspace = f.open();
    await workspace.tools();
    const wrong = workspace.checkpoints.draft("<template/>", "template.oet");
    await assert.rejects(
        () => workspace.call("template_build_oet", { archetypeDraftIds: [wrong] }),
        /exact ADL archetype/,
    );
    const draftId = workspace.checkpoints.draft(content, identifier + ".adl");
    await assert.rejects(
        () =>
            workspace.call("template_build_oet", {
                archetypeDraftIds: [draftId],
                archetypes: [{ identifier, content: "different bytes" }],
            }),
        /different local sources/,
    );
    workspace.execution = { task: { mode: "independent" } };
    await assert.rejects(
        () => workspace.call("template_build_oet", { archetypeDraftIds: [draftId] }),
        /independent review/,
    );
    await assert.rejects(() => workspace.call("archetype_draft", {}), /independent review/);
    assert.equal(f.calls.length, 0);
});

test("an edited private ADL draft uses the backend-issued UUID and keeps its previous revision immutable", async (t) => {
    const f = fixture(t),
        workspace = f.open();
    await workspace.tools();
    const before = workspace.checkpoints.draft(content, identifier + ".adl");
    const first = await workspace.call("workspace_draft_save", {
        name: identifier + ".adl",
        content: content + "-- proposed edit\\n",
        baseDraftId: before,
    });
    const second = await workspace.call("workspace_draft_save", {
        name: identifier + ".adl",
        content: content + "-- another edit\\n",
        baseDraftId: before,
    });
    const a = first.structuredContent.result || first.structuredContent,
        b = second.structuredContent.result || second.structuredContent;
    assert(a.uid && b.uid && a.uid !== b.uid);
    assert.notEqual(a.draftId, b.draftId);
    assert.equal(a.previousSha256, hash(content));
    assert.equal(a.validationRequired, true);
    assert(workspace.checkpoints.getDraft(a.draftId).content.includes(a.uid));
    assert.equal(workspace.checkpoints.getDraft(before).content, content);
    assert.equal(f.calls[0].name, "model_draft_revise");
    assert.equal(f.calls[0].args.previousContent, content);
});

test("an explicitly retained local archetype revision is packaged with current-source conflict checks", async (t) => {
    const f = fixture(t),
        workspace = f.open();
    const old = content + "-- modivara_original_draft old\n",
        revised = content + "-- modivara_original_draft revised\n";
    const current = new Map([
        [
            identifier,
            {
                identifier,
                content: old,
                sha256: hash(old),
                path: "bank/archetypes/" + identifier + ".adl",
                revision: "base-revision",
            },
        ],
    ]);
    const source = "<template>revised original model</template>";
    workspace.packages.capture(
        "template_build_oet",
        {},
        envelope({
            content: source,
            dependencies: [{ identifier, content: revised }],
            localRevisions: [{ identifier, previousSha256: hash(old) }],
            provenance: { [identifier]: { kind: "original_local_draft", sha256: hash(revised) } },
        }),
    );
    const mcp = {
        call: async (name, args) => {
            assert.equal(name, "template_compile");
            assert.equal(args.dependencies[0].content, revised);
            const opt = "<template>compiled synthetic source</template>";
            return envelope({
                valid: true,
                profile: "SYNTHETIC",
                dependencies: [{ identifier, sha256: hash(revised) }],
                output: { content: opt, sha256: hash(opt) },
                clinical_approval: false,
            });
        },
    };
    const files = await workspace.packages.files(
        { content: source, path: "bank/templates/oet/original.oet", expectedRevision: null },
        "bank",
        mcp,
        async () => current,
    );
    assert.equal(files.find((file) => file.dependency).content, revised);
    assert.equal(files.find((file) => file.dependency).expectedRevision, "base-revision");
    current.get(identifier).sha256 = hash("concurrent change");
    await assert.rejects(
        () =>
            workspace.packages.files(
                { content: source, path: "bank/templates/oet/original.oet", expectedRevision: null },
                "bank",
                mcp,
                async () => current,
            ),
        /changed after/,
    );
});
