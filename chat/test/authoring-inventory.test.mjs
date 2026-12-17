import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AuthoringInventory, authoringIntent } from "../src/authoring-inventory.mjs";
import { TaskLedger, TaskOrchestrator } from "../src/task-execution.mjs";
import { BuildRecovery } from "../src/tool-failures.mjs";
import { Store } from "../src/store.mjs";
import { Attachments } from "../src/attachments.mjs";
import { extractDocx, DOCX_EXTRACTION_VERSION } from "../src/docx-structure.mjs";
import JSZip from "jszip";
import { execFileSync } from "node:child_process";
import { WorkspaceTools } from "../src/workspace-tools.mjs";
import { executionContext } from "../src/tool-context.mjs";
const sha = (s) => createHash("sha256").update(s).digest("hex");
const messages = [
    {
        role: "user",
        content: "Now Proceed withe the rest of the artefacts. none stop. do not stop till all are on the repository",
    },
];
const result = (data) => ({ structuredContent: data });
function fixture(t) {
    const dataDir = mkdtempSync(join(tmpdir(), "authoring-inventory-"));
    t.after(() => rmSync(dataDir, { recursive: true, force: true }));
    const config = { dataDir, providerEncryptionKey: "ab".repeat(32), model: "fixture", retentionDays: 30 };
    const store = new Store(join(dataDir, "conversations"));
    const conversation = store.create("alice", "codex");
    conversation.repository = "repo";
    conversation.folder = "bank";
    conversation.attachments = [{ id: "source", sha256: sha("source") }];
    const ledger = () => new TaskLedger(config, "alice", conversation.id);
    const open = () => {
        const inv = new AuthoringInventory(ledger(), conversation);
        inv.begin(messages);
        return inv;
    };
    return { config, store, conversation, open, dataDir };
}
const families = ["assessment", "treatment", "physical-health", "safety", "shared-decisions"];
function define(inv) {
    inv.call({
        action: "define",
        sources: [{ attachment: "source", sha256: sha("source") }],
        items: families.map((id) => ({
            id,
            name: id,
            path: "bank/templates/oet/" + id + ".oet",
            requirements: [{ id: "concept", text: "Synthetic source requirement for " + id, locator: "P0001" }],
        })),
    });
}
function finish(inv, id) {
    inv.call({ action: "select", id });
    inv.assertBuild("template_build_oet", { name: id });
    const content = "<template>" + id + "</template>",
        hash = sha(content);
    inv.observe(
        "template_build_oet",
        { name: id },
        result({
            content,
            draftId: id,
            native_compile_check: {
                valid: true,
                status: "PASS",
                findings: [{ code: "SECONDARY_TRANSLATION_GAP" }],
                inspection: { paths: [{ path: "/content[" + id + "]" }] },
            },
        }),
    );
    // Failed older content must not poison the selected validated draft.
    inv.observe("template_validate", { content: "<older-invalid/>" }, result({ valid: false }));
    assert.throws(
        () => inv.assertSave({ repository: "repo", path: "bank/templates/oet/" + id + ".oet", content }),
        /Map every/,
    );
    assert.throws(
        () => inv.call({ action: "cover", coverage: [{ requirement: "concept", paths: ["/invented"] }] }),
        /inspection/,
    );
    inv.call({
        action: "cover",
        coverage: [{ requirement: "concept", paths: ["/content[" + id + "]"] }],
        terminology: { status: "not-required", reason: "Synthetic uncoded fixture" },
    });
    inv.assertSave({ repository: "repo", path: "bank/templates/oet/" + id + ".oet", content });
    inv.observe("workspace_task_handoff", {}, result({ saved: true }));
    assert.equal(inv.status().items.find((i) => i.id === id).saved, undefined);
    inv.observe(
        "personal_repository_save",
        { repository: "repo", path: "bank/templates/oet/" + id + ".oet" },
        result({ saved: true, sha256: hash, commit: "rev-" + id }),
    );
    inv.observe(
        "personal_repository_get",
        { repository: "repo", path: "bank/templates/oet/" + id + ".oet" },
        result({ sha256: hash, ref: "wrong-revision" }),
    );
    assert.equal(inv.status().items.find((i) => i.id === id).complete, false);
    inv.observe(
        "personal_repository_get",
        { repository: "repo", path: "bank/templates/oet/" + id + ".oet" },
        result({ sha256: hash, ref: "rev-" + id }),
    );
}
test("recorded bulk delivery wording is recognised, diagnostics do not resume authoring", () => {
    assert.deepEqual(Object.fromEntries(["author", "deliver", "bulk"].map((k) => [k, authoringIntent(messages)[k]])), {
        author: true,
        deliver: true,
        bulk: true,
    });
    assert.equal(authoringIntent([...messages, { role: "user", content: "Why did this fail?" }]).author, false);
    assert.equal(authoringIntent([{ role: "user", content: "Build all templates without saving" }]).deliver, false);
});
test("five families remain unfinished after one build; durable evidence requires every exact save and readback", (t) => {
    const f = fixture(t);
    let inv = f.open();
    define(inv);
    finish(inv, families[0]);
    assert.equal(inv.status().complete, false);
    assert.equal(inv.status().completed, 1);
    inv = f.open();
    assert.equal(inv.status().completed, 1);
    assert.throws(() => inv.call({ action: "select", id: families[0] }), /already verified/);
    for (const id of families.slice(1)) finish(inv, id);
    assert.equal(inv.status().complete, true);
    assert.equal(inv.status().completed, 5);
    assert.equal(inv.status().clinicalApproval, false);
    assert.equal(inv.status().items[0].openFindingCount, 1);
    assert.deepEqual(inv.issues(), []);
    // Actual encrypted storage, not a process-local success flag.
    assert.equal(f.open().status().complete, true);
});
test("bulk provider recovery continues beyond one family and does not replay verified saves", async (t) => {
    const f = fixture(t),
        inv = f.open();
    define(inv);
    let pass = 0,
        unfinished;
    const recovery = new BuildRecovery({
        messages,
        callTool: async () => result({}),
        workflowIssues: () => inv.issues(),
        onIncomplete: (v) => {
            unfinished = v;
        },
    });
    await recovery.run(recovery.wrap(), async () => {
        finish(inv, families[pass++]);
        return "one artifact done";
    });
    assert.equal(pass, 5);
    assert.equal(unfinished, undefined);
    assert.equal(inv.status().complete, true);
});
test("unchanged inventory or genuine blocker stops with a specific incomplete result", async (t) => {
    const f = fixture(t),
        inv = f.open();
    define(inv);
    let pass = 0,
        issues;
    const recovery = new BuildRecovery({
        messages,
        callTool: async () => result({}),
        workflowIssues: () => inv.issues(),
        onIncomplete: (v) => {
            issues = v;
        },
    });
    await recovery.run(recovery.wrap(), async () => {
        pass++;
        return "unfinished";
    });
    assert.equal(pass, 2);
    assert.equal(issues[0].code, "AUTHORING_ITEMS_REMAIN");
    inv.call({ action: "select", id: families[0] });
    inv.call({ action: "block", code: "ACCESS_REQUIRED", reason: "Repository write access is unavailable" });
    assert.equal(inv.issues()[0].code, "AUTHORING_BLOCKED");
});
test("handoff metadata is not a repository save and an unfinished authored task needs attention", (t) => {
    const f = fixture(t),
        task = new TaskOrchestrator(f.config, f.store, "alice", f.conversation);
    task.prepare(
        messages,
        {
            personalRepositorySave: { selectedRepository: "repo", ready: true },
            attachments: f.conversation.attachments,
            savedArtifacts: [],
            recovery: { drafts: [], steps: [] },
        },
        {},
        { identity: "alice" },
    );
    task.handoff({ result: "one draft built", unresolvedIssues: ["Other model families remain"] });
    task.capture("workspace_task_handoff", {}, result({ saved: true }));
    task.finish("completed");
    assert.equal(task.task.status, "needs_attention");
    assert.deepEqual(task.task.handoff.filesChanged, []);
});
const docx = async (body, extra = {}) => {
    const zip = new JSZip();
    zip.file(
        "word/document.xml",
        '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>' +
            body +
            "</w:body></w:document>",
    );
    for (const [name, value] of Object.entries(extra)) zip.file(name, value);
    return zip.generateAsync({ type: "nodebuffer" });
};
const p = (text) => "<w:p><w:r><w:t>" + text + "</w:t></w:r></w:p>";
test("DOCX extraction preserves document order, merged cells and precise source locators", async () => {
    const bytes = await docx(
        p("Before") +
            '<w:tbl><w:tr><w:tc><w:tcPr><w:gridSpan w:val="2"/><w:vMerge w:val="restart"/></w:tcPr>' +
            p("Treatment") +
            "</w:tc><w:tc>" +
            p("Response") +
            "</w:tc></w:tr><w:tr><w:tc><w:tcPr><w:vMerge/></w:tcPr>" +
            p("Continued") +
            "</w:tc></w:tr></w:tbl>" +
            p("After"),
    );
    const out = await extractDocx(bytes);
    assert.equal(out.structure.tables, 1);
    assert.equal(out.structure.cells, 3);
    assert.equal(out.status, "ready");
    assert.match(out.text, /\[T0001:R0001:C0001 colspan=2 vmerge=restart\]/);
    assert.match(out.text, /\[T0001:R0001:C0003 colspan=1\]/);
    assert.match(out.text, /vmerge=continue/);
    assert.ok(
        out.text.indexOf("Before") < out.text.indexOf("Treatment") &&
            out.text.indexOf("Treatment") < out.text.indexOf("After"),
    );
    assert.equal(out.textSha256, sha(out.text));
    assert.equal((await extractDocx(bytes, 50)).status, "partial");
});
test("DOCX limitations report actual omitted parts rather than a blanket table warning", async () => {
    const plain = await extractDocx(await docx(p("Only paragraphs")));
    assert.equal(plain.structure.tables, 0);
    assert.equal(plain.status, "ready");
    const notes = await extractDocx(
        await docx(p("Body"), {
            "word/footnotes.xml":
                '<w:footnotes xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:footnote w:id="1">' +
                p("Important note") +
                "</w:footnote></w:footnotes>",
        }),
    );
    assert.equal(notes.status, "ready");
    assert.match(notes.text, /Important note/);
    assert.equal(notes.structure.parts.length, 1);
});
test("legacy DOCX refresh preserves original bytes and SHA, is scoped and restarts changed text pages", async (t) => {
    const f = fixture(t);
    f.conversation.attachments = [];
    const bytes = await docx(p("First") + p("Second"));
    const attachments = new Attachments(f.store, async () => ({
        text: "old flat text",
        status: "ready",
        note: "legacy",
    }));
    const item = await attachments.add("alice", f.conversation, "fixture.docx", bytes);
    attachments.extractor = async () => extractDocx(bytes);
    assert.equal(await attachments.prepare("alice", f.conversation, item.id), true);
    assert.equal(item.extractionVersion, DOCX_EXTRACTION_VERSION);
    assert.equal(item.sha256, sha(bytes));
    assert.deepEqual(attachments.bytes("alice", f.conversation, item.id), bytes);
    assert.match(attachments.read("alice", f.conversation, { attachment: item.id }).text, /\[P0001\] First/);
    assert.equal(await attachments.prepare("alice", f.conversation, item.id), false);
    assert.throws(() => attachments.get({ ...f.conversation, attachments: [] }, item.id), /not found/);
});

test("inventory is available through lazy tool discovery, and upload refresh resets stale page offsets", async (t) => {
    const f = fixture(t),
        execution = new TaskOrchestrator(f.config, f.store, "alice", f.conversation);
    execution.prepare(
        messages,
        {
            personalRepositorySave: { selectedRepository: "repo", ready: true },
            attachments: f.conversation.attachments,
            savedArtifacts: [],
            recovery: { drafts: [], steps: [] },
        },
        {},
        { identity: "alice" },
    );
    const attachments = {
        prepare: async () => true,
        read: (_identity, _conversation, args) => ({
            offset: args.offset,
            text: "structured source",
            nextOffset: null,
        }),
    };
    const connections = { config: f.config, list: () => [] };
    const workspace = new WorkspaceTools(
        { tools: async () => [], call: async () => result({}) },
        connections,
        attachments,
        "alice",
        f.conversation,
        new AbortController().signal,
        true,
        null,
        execution,
    );
    const tools = await workspace.tools();
    const provider = executionContext(f.config, {
        messages,
        tools,
        callTool: (name, args) => workspace.call(name, args),
    });
    assert.equal(new Set(tools.map((t) => t.name)).size, tools.length, "Tool names must be unique");
    assert.ok(tools.find((t) => t.name === "workspace_authoring_plan").inputSchema.properties.action);
    assert.ok(tools.find((t) => t.name === "workspace_task_history").inputSchema.properties.offset);
    assert.ok(provider.tools.some((t) => t.name === "workspace_call"));
    const planned = await provider.callTool("workspace_call", {
        name: "workspace_authoring_plan",
        argumentsJson: JSON.stringify({ action: "status" }),
    });
    assert.match(JSON.stringify(planned), /defined/);
    const refreshed = await workspace.call("attachment_read", { attachment: "source", offset: 12000 });
    assert.equal(refreshed.structuredContent.offset, 0);
    assert.equal(refreshed.structuredContent.extractionChanged, true);
});
test(
    "five exact templates compile with the hosted-built native engine before inventory completion",
    { skip: !process.env.NATIVE_AUTHORING_ENGINE, timeout: 180000 },
    (t) => {
        const f = fixture(t),
            inv = f.open();
        define(inv);
        const nativeFixture = JSON.parse(
            readFileSync(new URL("./fixtures/model-viewer/native.json", import.meta.url), "utf8"),
        );
        for (const id of families) {
            inv.call({ action: "select", id });
            const source = nativeFixture.source.replaceAll("Synthetic Legacy Compiler Test", id);
            const request = {
                operation: "compile/template",
                content: source,
                dependencies: nativeFixture.dependencies.map((d) => {
                    const type = d.identifier.split("-")[2].split(".")[0].toLowerCase();
                    const content = readFileSync(
                        new URL("../../engine/src/test/resources/legacy/" + type + ".adl", import.meta.url),
                        "utf8",
                    );
                    assert.equal(sha(content), d.sha256);
                    return { ...d, content };
                }),
            };
            const raw = execFileSync(
                "docker",
                [
                    "run",
                    "--rm",
                    "-i",
                    "--network",
                    "none",
                    "--read-only",
                    "--cap-drop",
                    "ALL",
                    "--memory",
                    "512m",
                    "--tmpfs",
                    "/tmp:rw,noexec,nosuid,size=64m",
                    "--entrypoint",
                    "java",
                    process.env.NATIVE_AUTHORING_ENGINE,
                    "-Xmx128m",
                    "-cp",
                    "/app/engine.jar:/app/lib/*",
                    "org.openehr.modelling.engine.Worker",
                ],
                { input: JSON.stringify(request), timeout: 45000, maxBuffer: 12 * 1024 * 1024 },
            );
            const response = JSON.parse(raw);
            assert.equal(response.ok, true, JSON.stringify(response.error));
            assert.equal(response.data.valid, true, JSON.stringify(response.data.findings));
            assert.equal(response.data.content_sha256, sha(source));
            const path = response.data.inspection.paths.find((p) => p.rm_type === "ELEMENT")?.path;
            assert.ok(path, "Native inspection must provide a real element path");
            inv.observe(
                "template_build_oet",
                { name: id },
                result({ content: source, draftId: id, native_compile_check: response.data }),
            );
            inv.call({
                action: "cover",
                coverage: [{ requirement: "concept", paths: [path] }],
                terminology: {
                    status: "not-required",
                    reason: "Synthetic workflow fixture; not clinical qualification",
                },
            });
            inv.assertSave({ repository: "repo", path: "bank/templates/oet/" + id + ".oet", content: source });
            // Synthetic repository receipts; no GitHub credentials or real user approvals.
            inv.observe(
                "personal_repository_save",
                { repository: "repo", path: "bank/templates/oet/" + id + ".oet" },
                result({ saved: true, sha256: sha(source), commit: "native-" + id }),
            );
            inv.observe(
                "personal_repository_get",
                { repository: "repo", path: "bank/templates/oet/" + id + ".oet" },
                result({ sha256: sha(source), ref: "native-" + id }),
            );
        }
        assert.equal(inv.status().completed, 5);
        assert.equal(inv.status().complete, true);
        assert.equal(inv.status().clinicalApproval, false);
    },
);

test("draft-only bulk requests do not require or imply repository writes; later delivery still needs receipts", (t) => {
    const f = fixture(t),
        inv = f.open();
    inv.begin([{ role: "user", content: "Build all templates without saving" }]);
    define(inv);
    inv.call({ action: "select", id: families[0] });
    inv.observe(
        "template_build_oet",
        { name: families[0] },
        result({ content: "draft", native_compile_check: { valid: true, inspection: { paths: [{ path: "/data" }] } } }),
    );
    inv.call({ action: "cover", coverage: [{ requirement: "concept", paths: ["/data"] }] });
    assert.equal(inv.status().items[0].complete, true);
    assert.equal(inv.status().items[0].saved, undefined);
    inv.begin(messages);
    assert.equal(inv.status().items[0].complete, false);
});
test("an inventory cannot report delivery at a changed repository or an absent revision", (t) => {
    const f = fixture(t),
        inv = f.open();
    define(inv);
    finish(inv, families[0]);
    f.conversation.repository = "different";
    assert.equal(inv.issues()[0].code, "AUTHORING_DESTINATION_CHANGED");
});

test("an explicit unresolved blocker prevents completion even after technical receipts exist", (t) => {
    const f = fixture(t),
        inv = f.open();
    define(inv);
    finish(inv, families[0]);
    assert.equal(inv.status().items[0].complete, true);
    inv.call({
        action: "block",
        code: "CLINICAL_DECISION_REQUIRED",
        reason: "The reviewer found unresolved source meaning",
    });
    assert.equal(inv.status().items[0].complete, false);
    assert.equal(inv.issues()[0].code, "AUTHORING_ITEMS_REMAIN");
    assert.equal(inv.status().next, families[1]);
    assert.equal(inv.status().items[0].stage, "draft-review");
});

test("routine internal IDs and relative output layout are canonicalised with explicit evidence", (t) => {
    const f = fixture(t),
        inv = f.open();
    const plan = inv.call({
        action: "define",
        sources: f.conversation.attachments.map(({ id, sha256 }) => ({ attachment: id, sha256 })),
        items: [
            {
                id: "Medication_Prescription",
                name: "Medication prescription",
                path: "templates/Medication_prescription.oet",
                requirements: [{ id: "medication", text: "Medication evidence", locator: "table T0062 row 2" }],
            },
        ],
    });
    assert.equal(plan.items[0].id, "medication-prescription");
    assert.equal(plan.items[0].path, "bank/templates/oet/Medication_prescription.oet");
    assert.ok(plan.normalizations.some((n) => n.field === "id"));
    assert.ok(plan.normalizations.some((n) => n.field === "path"));
});
test("a follow-up ordering instruction preserves existing authoring permission", () => {
    const intent = authoringIntent([
        { role: "user", content: "Create all remaining templates" },
        { role: "assistant", content: "Which first?" },
        { role: "user", content: "Start with treatment, then assessment." },
    ]);
    assert.equal(intent.author, true);
    assert.equal(intent.bulk, true);
    assert.equal(
        authoringIntent([
            { role: "user", content: "Create all templates" },
            { role: "user", content: "Why did that fail?" },
        ]).author,
        false,
    );
});
test("invalid output paths produce field-specific planner diagnostics rather than an unconfirmed tool result", (t) => {
    const f = fixture(t),
        inv = f.open();
    assert.throws(
        () =>
            inv.call({
                action: "define",
                sources: f.conversation.attachments.map(({ id, sha256 }) => ({ attachment: id, sha256 })),
                items: [{ id: "medication", name: "Medication", path: "source.docx#T0062", requirements: [] }],
            }),
        (error) => error.code === "AUTHORING_PLAN_INVALID" && /OUTPUT artifact/.test(error.message),
    );
});

test("source headings and table locators can be read directly without replaying earlier pages", async (t) => {
    const f = fixture(t),
        attachments = new Attachments(f.store);
    const text = "earlier section ".repeat(1200) + "\nTABLE T0062\nMedication and treatment inventory\n";
    f.conversation.attachments = [];
    const item = await attachments.add("alice", f.conversation, "synthetic.txt", Buffer.from(text));
    const page = attachments.read("alice", f.conversation, { attachment: item.id, find: "T0062" });
    assert.ok(page.offset > 12000);
    assert.match(page.text, /Medication and treatment/);
    assert.doesNotMatch(page.text, /earlier section/);
    assert.equal(page.search.scope, "matching source-text window, not complete document review");
    assert.equal(page.sha256, sha(text));
});

test("the critical continuation checkpoint retains selected family, exact draft and verified saves", (t) => {
    const f = fixture(t),
        inv = f.open();
    define(inv);
    finish(inv, families[0]);
    inv.call({ action: "select", id: families[1] });
    inv.observe(
        "template_build_oet",
        {},
        result({ content: "<template>treatment</template>", draftId: "retained-treatment" }),
    );
    const restarted = f.open(),
        focus = restarted.continuation();
    assert.equal(focus.selected.id, families[1]);
    assert.equal(focus.selected.draft.id, "retained-treatment");
    assert.equal(focus.selected.stage, "validation");
    assert.match(focus.nextAction, /Validate the retained draftId/);
    assert.ok(focus.completed.some((i) => i.id === families[0] && i.saved && i.readback));
    assert.ok(!focus.remainingOrder.includes(families[0]));
    assert.match(focus.noReplay, /must not be replayed/);
});

test("a source gap exposes options and does not halt independent model families", async (t) => {
    const f = fixture(t),
        inv = f.open();
    define(inv);
    inv.call({ action: "select", id: families[0] });
    inv.call({
        action: "block",
        id: families[0],
        code: "SOURCE_INCOMPLETE",
        reason: "Synthetic scale definitions are absent.",
    });
    assert.equal(inv.status().next, families[1]);
    assert.equal(inv.continuation().selected.id, families[1]);
    assert.equal(inv.issues()[0].code, "AUTHORING_ITEMS_REMAIN");
    const finding = inv.status().unresolved[0];
    assert.equal(finding.scope, "artifact");
    assert.equal(finding.resolutionOptions.length, 3);
    assert.match(finding.recommendation, /draft/);
    let pass = 0,
        incomplete;
    const recovery = new BuildRecovery({
        messages,
        callTool: async () => result({}),
        workflowIssues: () => inv.issues(),
        onIncomplete: (issues) => {
            incomplete = issues;
        },
    });
    await recovery.run(recovery.wrap(), async () => {
        pass++;
        const next = inv.status().next;
        if (next !== families[0]) finish(inv, next);
        else {
            inv.call({ action: "select", id: next });
            inv.observe(
                "template_build_oet",
                { name: next },
                result({
                    content: "<template>verified portions only</template>",
                    draftId: "private-partial-draft",
                    native_compile_check: { valid: true, status: "PASS", findings: [], inspection: { paths: [] } },
                }),
            );
        }
        return "retained progress";
    });
    assert.equal(pass, 5);
    assert.equal(inv.status().completed, 4);
    assert.equal(inv.status().complete, false);
    assert.equal(inv.status().items[0].stage, "draft-review");
    assert.equal(incomplete[0].code, "AUTHORING_OPEN_FINDINGS");
    assert.equal(incomplete[0].unresolved[0].draftId, "private-partial-draft");
    assert.throws(
        () =>
            inv.assertSave({
                repository: "repo",
                path: "bank/templates/oet/assessment.oet",
                content: "<template>verified portions only</template>",
            }),
        /Map every/,
    );
    const reopened = f.open();
    assert.equal(reopened.status().items[0].block.code, "SOURCE_INCOMPLETE");
    assert.match(reopened.continuation().nextAction, /options/);
});
test("selection preserves a finding and resolution keeps its justification without granting approval", (t) => {
    const inv = fixture(t).open();
    define(inv);
    inv.call({ action: "select", id: families[0] });
    inv.call({ action: "block", code: "CLINICAL_DECISION_REQUIRED", reason: "Synthetic source ambiguity." });
    inv.call({ action: "select", id: families[0] });
    assert.equal(inv.status().items[0].block.code, "CLINICAL_DECISION_REQUIRED");
    assert.throws(() => inv.call({ action: "resolve", id: families[0], reason: "" }), /justification/);
    inv.call({
        action: "resolve",
        id: families[0],
        reason: "Synthetic source review identifies this concern as belonging to another requirement.",
    });
    assert.equal(inv.status().items[0].block, undefined);
    assert.equal(inv.status().items[0].resolvedFindings.length, 1);
    assert.equal(inv.status().items[0].complete, false);
    assert.equal(inv.status().clinicalApproval, false);
    inv.call({ action: "block", code: "ACCESS_REQUIRED", reason: "Repository access unavailable." });
    assert.equal(inv.status().next, null);
    assert.equal(inv.issues()[0].code, "AUTHORING_BLOCKED");
});

test("a short authoring follow-up retains the existing multi-family completion scope", async (t) => {
    const inv = fixture(t).open();
    define(inv);
    let pass = 0;
    const recovery = new BuildRecovery({
        messages: [{ role: "user", content: "Complete modelling and upload" }],
        callTool: async () => result({}),
        workflowIssues: () => inv.issues(),
    });
    await recovery.run(recovery.wrap(), async () => {
        finish(inv, families[pass++]);
        return "one draft";
    });
    assert.equal(pass, families.length);
    assert.equal(inv.status().complete, true);
});
test("remaining open findings always include concrete options in the user-facing result", async (t) => {
    const inv = fixture(t).open();
    define(inv);
    for (const id of families) finish(inv, id);
    inv.call({
        action: "block",
        id: families[0],
        code: "SOURCE_INCOMPLETE",
        reason: "Synthetic definition is not supplied.",
    });
    const deltas = [];
    const recovery = new BuildRecovery({
        messages,
        callTool: async () => result({}),
        workflowIssues: () => inv.issues(),
        onEvent: (event) => {
            if (event.type === "delta") deltas.push(event.text);
        },
    });
    const answer = await recovery.run(recovery.wrap(), async () => "Draft is retained.");
    assert.match(answer, /Recommended next step/);
    assert.match(answer, /Continue an editable draft/);
    assert.match(answer, /Supply or choose the intended definition/);
    assert.match(deltas.join(""), /drafts remain unapproved/);
    assert.equal(inv.status().complete, false);
});

test("expiry is scoped to the exact save and retained across context rotation", (t) => {
    const f = fixture(t),
        inv = f.open();
    define(inv);
    inv.call({ action: "select", id: families[0] });
    inv.observeFailure(
        "personal_repository_save",
        { repository: "repo", path: "bank/templates/oet/" + families[0] + ".oet" },
        { code: "APPROVAL_EXPIRED", message: "No write attempted" },
    );
    const state = inv.status();
    assert.equal(state.next, families[1]);
    assert.equal(state.pendingSaves[0].writeAttempted, false);
    assert.equal(inv.continuation().selected.id, families[1]);
    assert.equal(inv.status().items[0].reviewDeferred, true);
    const reopened = f.open();
    assert.equal(reopened.status().items[0].pendingSave.code, "APPROVAL_EXPIRED");
    assert.equal(
        reopened.status().items[0].reviewDeferred,
        false,
        "fresh user turn may request a new review, never automatic approval",
    );
});
test("technical resource findings keep other families runnable", (t) => {
    const f = fixture(t),
        inv = f.open();
    define(inv);
    inv.call({ action: "select", id: families[0] });
    inv.observeFailure("template_build_oet", {}, { code: "ENGINE_REPORT_TOO_LARGE", message: "Report unavailable" });
    assert.equal(inv.status().next, families[1]);
    assert.equal(inv.status().unresolved[0].resolutionOptions.length, 3);
    assert.equal(inv.status().items[0].complete, false);
    assert.equal(inv.status().items[0].technicalIssue.failureCode, "ENGINE_REPORT_TOO_LARGE");
});

test("recovery choices retain authoring context without authorising a write", () => {
    for (const text of ["Review this save", "Edit first", "Retry this template"]) {
        const intent = authoringIntent([...messages, { role: "user", content: text }]);
        assert.equal(intent.author, true, text);
    }
    assert.equal(authoringIntent([...messages, { role: "user", content: "Why did this save expire?" }]).author, false);
});

test("actual delivery wording activates progress tracking rather than inspection", (t) => {
    const f = fixture(t),
        inv = f.open();
    define(inv);
    for (const text of [
        "PLease upload all the created templates now.",
        "Please save all existing drafts",
        "Can you upload the created templates?",
        "Push the templates to my repository",
        "Please now publish the created templates",
    ]) {
        inv.begin([...messages, { role: "user", content: text }]);
        assert.equal(inv.intent.author, true, text);
        assert.equal(inv.intent.deliver, true, text);
        inv.call({ action: "select", id: families[0] });
        assert.throws(
            () =>
                inv.assertSave({
                    repository: "repo",
                    path: "bank/templates/oet/" + families[0] + ".oet",
                    content: "unvalidated",
                }),
            /must pass validation/,
            "delivery wording must not bypass validation",
        );
    }
    finish(inv, families[0]);
    assert.equal(inv.status().completed, 1, "save and exact readback remain recorded for upload requests");
    const reopened = f.open();
    assert.equal(reopened.status().completed, 1);
});
test("inspection and negated delivery do not become authoring because a plan exists", (t) => {
    const f = fixture(t),
        inv = f.open();
    define(inv);
    for (const text of [
        "Why did the upload fail?",
        "Where should I save the templates?",
        "Only inspect the existing models",
        "Inspect the saved templates",
        "Do not create or upload; just inspect",
        "Do not upload anything",
    ]) {
        inv.begin([...messages, { role: "user", content: text }]);
        assert.equal(inv.intent.author, false, text);
        assert.equal(inv.intent.deliver, false, text);
        assert.equal(inv.call({ action: "status" }).defined, true);
        assert.throws(() => inv.call({ action: "select", id: families[0] }), { code: "AUTHORING_NOT_REQUESTED" });
    }
});
test("quoted inspection diagnostics do not override an explicit authoring continuation", () => {
    const intent = authoringIntent([
        ...messages,
        {
            role: "user",
            content: "Fix this warning: This request is inspection only. Continue authoring where it stopped.",
        },
    ]);
    assert.equal(intent.author, true);
    assert.equal(intent.inspectionOnly, false);
});
test("live continuation refreshes intent while a status question preserves active progress", (t) => {
    const f = fixture(t),
        inv = f.open();
    define(inv);
    inv.begin([...messages, { role: "user", content: "Inspect the current models" }]);
    assert.equal(inv.intent.author, false);
    const active = [
        ...messages,
        { role: "user", content: "Inspect the current models" },
        { role: "user", content: "Continue authoring where it stopped and upload the remaining templates" },
    ];
    inv.updateIntent(active);
    assert.equal(inv.intent.author, true);
    assert.equal(inv.intent.deliver, true);
    inv.call({ action: "select", id: families[1] });
    inv.updateIntent([...active, { role: "user", content: "How far are you?" }]);
    assert.equal(inv.intent.author, true);
    assert.equal(inv.status().selected, families[1]);
    inv.updateIntent([...active, { role: "user", content: "Do not save" }]);
    assert.equal(inv.intent.author, true);
    assert.equal(inv.intent.deliver, false);
    assert.equal(inv.deliveryRequired, false);
    inv.updateIntent([...active, { role: "user", content: "Only inspect now" }]);
    assert.equal(inv.intent.author, false);
    inv.updateIntent(active);
    inv.updateIntent([...active, { role: "user", content: "Stop for now" }]);
    assert.equal(inv.intent.author, false);
});

test("bulk builds align an exact unique runnable family without changing requirements", (t) => {
    const f = fixture(t),
        inv = f.open();
    define(inv);
    inv.call({ action: "select", id: families[0] });
    const before = structuredClone(inv.get().items);
    inv.assertBuild("template_build_oet", { name: families[1] });
    assert.equal(inv.status().selected, families[1]);
    assert.deepEqual(inv.get().items, before);
    assert.deepEqual(inv.get().normalizations.at(-1), {
        field: "selected",
        from: families[0],
        to: families[1],
        reason: "Exact build name uniquely identifies an unfinished runnable inventory item.",
    });
});
test("automatic family alignment cannot rebuild completion, guess names or override a single-family request", (t) => {
    const f = fixture(t),
        inv = f.open();
    define(inv);
    finish(inv, families[1]);
    inv.call({ action: "select", id: families[0] });
    assert.throws(() => inv.assertBuild("template_build_oet", { name: families[1] }), {
        code: "AUTHORING_FAMILY_MISMATCH",
    });
    assert.throws(() => inv.assertBuild("template_build_oet", { name: "unlisted clinical model" }), {
        code: "AUTHORING_FAMILY_MISMATCH",
    });
    inv.begin([{ role: "user", content: "Build the selected assessment draft" }]);
    assert.throws(() => inv.assertBuild("template_build_oet", { name: families[2] }), {
        code: "AUTHORING_FAMILY_MISMATCH",
    });
    assert.equal(inv.status().selected, families[0]);
});

test("a retained technical report finding permits exact family alignment for a repair", (t) => {
    const f = fixture(t),
        inv = f.open();
    define(inv);
    inv.call({ action: "select", id: families[1] });
    inv.observeFailure(
        "template_build_oet",
        { name: families[1] },
        { code: "UPSTREAM_RESPONSE_LIMIT", message: "Retain complete input" },
    );
    inv.call({ action: "select", id: families[0] });
    inv.assertBuild("template_build_oet", { name: families[1] });
    assert.equal(inv.status().selected, families[1]);
    assert.equal(
        inv.get().items.find((i) => i.id === families[1]).technicalIssue.failureCode,
        "UPSTREAM_RESPONSE_LIMIT",
    );
});

test("automatic repair alignment preserves artifact and workspace access restrictions", (t) => {
    const f = fixture(t),
        inv = f.open();
    define(inv);
    inv.call({ action: "select", id: families[0] });
    for (const scope of ["artifact", "workspace"]) {
        const plan = inv.get();
        plan.items[scope === "artifact" ? 1 : 2].block = {
            code: "ACCESS_REQUIRED",
            scope,
            reason: "Access is required",
        };
        inv.put(plan);
        assert.throws(() => inv.assertBuild("template_build_oet", { name: families[1] }), {
            code: "AUTHORING_FAMILY_MISMATCH",
        });
        const reset = inv.get();
        for (const item of reset.items) delete item.block;
        inv.put(reset);
    }
});

test("technical draft-status labels preserve the selected identity and unresolved source findings", (t) => {
    const f = fixture(t),
        inv = f.open();
    define(inv);
    inv.call({ action: "select", id: families[0] });
    const plan = inv.get();
    plan.items[0].block = { code: "SOURCE_INCOMPLETE", scope: "artifact", reason: "Edition is unresolved" };
    inv.put(plan);
    const before = structuredClone(inv.get().items);
    for (const label of ["draft", "private draft", "incomplete private draft", "unapproved draft"]) {
        const args = { name: families[0] + " — " + label, entries: ["exact-source"] };
        inv.assertBuild("template_build_oet", args);
        assert.equal(args.name, families[0]);
        assert.deepEqual(args.entries, ["exact-source"]);
        assert.deepEqual(inv.get().items, before);
        assert.equal(inv.get().normalizations.at(-1).field, "name");
    }
    assert.throws(() => inv.assertBuild("template_build_oet", { name: families[0] + " — adult assessment" }), {
        code: "AUTHORING_FAMILY_MISMATCH",
    });
    assert.throws(() => inv.assertBuild("template_build_oet", { name: families[1] + " — private draft" }), {
        code: "AUTHORING_FAMILY_MISMATCH",
    });
});

test("a verified existing current package establishes delivery without inventing a write", (t) => {
    const f = fixture(t),
        inv = f.open();
    define(inv);
    finish(inv, families[0]);
    inv.observe(
        "template_compile",
        { content: "<template>" + families[0] + "</template>" },
        result({ valid: true, output: { content: "current compiled OPT" } }),
    );
    const plan = inv.get(),
        item = plan.items[0];
    delete item.saved;
    delete item.readback;
    inv.put(plan);
    const args = { repository: "repo", path: item.path };
    const data = {
        verified: true,
        exists: true,
        currentBranchVerified: true,
        repository: "repo",
        path: item.path,
        ref: "a".repeat(40),
        sha256: item.draft.sha256,
        generatedOutputsVerified: true,
        manifest: { schema: "openehr-template-package/2" },
        fileCount: 6,
        files: [{ kind: "opt", sha256: sha("current compiled OPT") }],
    };
    inv.observe("personal_repository_get", args, result(data));
    assert.equal(inv.status().items[0].saved, undefined, "ordinary reads cannot fabricate delivery evidence");
    inv.observe("personal_repository_verify", args, result(data));
    const verified = inv.status().items[0];
    assert.equal(verified.complete, true);
    assert.equal(verified.saved.origin, "verified_existing_package");
    assert.equal(verified.saved.writePerformed, false);
    assert.equal(verified.readback.packageVerified, true);
});
test("existing-package reuse preserves validation, coverage, history and declined-review boundaries", (t) => {
    for (const mode of [
        "historical",
        "hash",
        "validation",
        "coverage",
        "declined",
        "outputs",
        "native-output",
        "missing-native-output",
        "clinical",
    ]) {
        const f = fixture(t),
            inv = f.open();
        define(inv);
        finish(inv, families[0]);
        inv.observe(
            "template_compile",
            { content: "<template>" + families[0] + "</template>" },
            result({ valid: true, output: { content: "current compiled OPT" } }),
        );
        const plan = inv.get(),
            item = plan.items[0];
        delete item.saved;
        delete item.readback;
        if (mode === "validation") item.validation.valid = false;
        if (mode === "missing-native-output") delete item.validation.outputSha256;
        if (mode === "coverage") item.coverage = {};
        if (mode === "declined") item.pendingSave = { code: "APPROVAL_DECLINED" };
        if (mode === "clinical")
            item.block = { code: "SOURCE_INCOMPLETE", scope: "artifact", reason: "Edition is unresolved" };
        inv.put(plan);
        inv.observe(
            "personal_repository_verify",
            { repository: "repo", path: item.path },
            result({
                verified: true,
                exists: true,
                currentBranchVerified: mode !== "historical",
                repository: "repo",
                path: item.path,
                ref: "a".repeat(40),
                sha256: mode === "hash" ? "f".repeat(64) : item.draft.sha256,
                manifest: { schema: "openehr-template-package/2" },
                generatedOutputsVerified: mode !== "outputs",
                fileCount: 6,
                files: [
                    { kind: "opt", sha256: mode === "native-output" ? "e".repeat(64) : sha("current compiled OPT") },
                ],
            }),
        );
        const current = inv.status().items[0];
        assert.equal(current.complete, false, mode);
        if (mode === "clinical") assert.equal(current.block.code, "SOURCE_INCOMPLETE");
        else assert.equal(current.saved, undefined, mode);
    }
});

test("explicit planning correction during review resolves only the requested finding", (t) => {
    const inv = fixture(t).open();
    define(inv);
    inv.call({
        action: "block",
        id: families[0],
        code: "SOURCE_INCOMPLETE",
        reason: "Concern assigned to the wrong requirement.",
    });
    inv.call({ action: "block", id: families[1], code: "SOURCE_INCOMPLETE", reason: "Separate source gap." });
    const request = "Review the source and coverage, then resolve the wrongly scoped planning finding.";
    inv.begin([{ role: "user", content: request }]);
    const intent = authoringIntent([{ role: "user", content: request }]);
    assert.equal(intent.planningRepair, true);
    assert.equal(intent.author, false);
    assert.equal(intent.deliver, false);
    assert.throws(() => inv.call({ action: "select", id: families[0] }), { code: "AUTHORING_NOT_REQUESTED" });
    assert.throws(() => inv.call({ action: "resolve", id: families[0], reason: "" }), /justification/);
    inv.call({
        action: "resolve",
        id: families[0],
        reason: "The inspected source and existing coverage place the finding under the other requirement.",
    });
    const rows = inv.status().items;
    assert.equal(rows[0].block, undefined);
    assert.equal(rows[0].resolvedFindings.length, 1);
    assert.equal(rows[1].block.code, "SOURCE_INCOMPLETE");
    assert.equal(rows[0].complete, false);
    assert.equal(inv.status().clinicalApproval, false);
});
test("planning correction preserves explicit inspection, pause and negative instructions", () => {
    for (const content of [
        "Only review the finding, then resolve the planning blocker.",
        "Keep this turn read-only. Then resolve the finding.",
        "Pause. Then resolve the finding.",
        "Review the finding and do not resolve the blocker.",
        "Explain how to resolve the finding.",
        "Why can you not resolve the finding?",
        "Review the findings.",
    ])
        assert.equal(authoringIntent([{ role: "user", content }]).planningRepair, false, content);
    for (const content of [
        "Resolve the wrongly scoped inventory finding.",
        "Review the source. If the finding belongs elsewhere, use workspace_authoring_plan resolve with the exact ID and a source-backed reason.",
    ])
        assert.equal(authoringIntent([{ role: "user", content }]).planningRepair, true, content);
});

test("an original local proposal can be delivered while its source-compliance finding stays open", (t) => {
    const inv = fixture(t).open();
    define(inv);
    inv.call({ action: "select", id: families[0] });
    inv.call({ action: "block", code: "SOURCE_INCOMPLETE", reason: "External instrument edition is unspecified." });
    const localContent = "archetype (adl_version=1.4) local original proposal";
    const local = {
        identifier: "openEHR-EHR-EVALUATION.original_proposal.v0",
        draftId: "local",
        sha256: sha(localContent),
        content: localContent,
        valid: true,
        edition: "1 (local draft)",
    };
    inv.observe("archetype_draft", {}, result(local));
    assert.equal(inv.status().next, families[0]);
    assert.equal(inv.status().items[0].stage, "draft");
    assert.equal(inv.status().items[0].block.code, "SOURCE_INCOMPLETE");
    const template = "<template>original proposal</template>";
    inv.observe(
        "template_build_oet",
        { name: families[0] },
        result({
            draftId: "original-template",
            content: template,
            localArchetypes: [{ identifier: local.identifier, sha256: local.sha256 }],
            native_compile_check: {
                valid: true,
                status: "PASS",
                inspection: { paths: [{ path: "/content[original]" }] },
            },
        }),
    );
    assert.equal(inv.status().items[0].stage, "coverage");
    inv.call({ action: "cover", coverage: [{ requirement: "concept", paths: ["/content[original]"] }] });
    assert.equal(inv.status().items[0].stage, "save");
    inv.assertSave({ repository: "repo", path: "bank/templates/oet/" + families[0] + ".oet", content: template });
    inv.observe(
        "personal_repository_save",
        { repository: "repo", path: "bank/templates/oet/" + families[0] + ".oet" },
        result({ saved: true, sha256: sha(template), commit: "a".repeat(40) }),
    );
    assert.equal(inv.status().items[0].stage, "readback");
    inv.observe(
        "personal_repository_verify",
        { repository: "repo", path: "bank/templates/oet/" + families[0] + ".oet" },
        result({ verified: true, sha256: sha(template), ref: "a".repeat(40), fileCount: 6 }),
    );
    const row = inv.status().items[0];
    assert.equal(row.delivered, true);
    assert.equal(row.complete, false);
    assert.equal(row.stage, "draft-review");
    assert.equal(row.block.code, "SOURCE_INCOMPLETE");
    assert.equal(inv.status().clinicalApproval, false);
    assert.equal(inv.status().delivered, 1);
    // A changed original archetype requires a fresh template, even after an earlier delivery.
    inv.observe(
        "archetype_draft",
        {},
        result({ ...local, content: localContent + " revised", sha256: sha(localContent + " revised") }),
    );
    assert.equal(inv.status().items[0].delivered, false);
    assert.equal(inv.status().items[0].stage, "draft");
});
test("original drafting never converts a workspace access restriction into runnable work", (t) => {
    const inv = fixture(t).open();
    define(inv);
    inv.call({ action: "block", id: families[0], code: "ACCESS_REQUIRED", reason: "Access must be restored." });
    const content = "local";
    inv.observe(
        "archetype_draft",
        {},
        result({
            identifier: "openEHR-EHR-EVALUATION.local.v0",
            draftId: "local",
            sha256: sha(content),
            content,
            valid: true,
        }),
    );
    assert.equal(inv.status().next, null);
    assert.equal(inv.status().items[0].stage, "blocked");
});
