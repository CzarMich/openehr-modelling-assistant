import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { validationDiagnostics } from "../src/validation-diagnostics.mjs";
import { Checkpoints } from "../src/checkpoints.mjs";
import { executionContext } from "../src/tool-context.mjs";
import { estimateTokens } from "../src/context-budget.mjs";

const languages = ["ar-sy", "es-ar", "fi", "it", "ko", "nl", "pt-br", "zh", "zh-cn"];
function response(valid = false) {
    const result = {
        content: "<private-source>" + "x".repeat(35000) + "</private-source>",
        native_compile_check: {
            valid,
            status: valid ? "PASS" : "FAIL",
            profile: "OET14_COMPILATION_RM_STRUCTURE",
            design_compliance: "OPEN_FINDINGS",
            language_validation: { primary_language: "en" },
            findings: languages.map((language) => ({
                severity: valid ? "warning" : "error",
                code: valid ? "ENGINE_TEMPLATE_TRANSLATION_INCOMPLETE" : "ENGINE_TEMPLATE_TERM_MISSING",
                evidence: { source: "openEHR-EHR-EVALUATION.problem_diagnosis.v1", language, code: "at0080" },
                missing_fields: ["description"],
                content: "must-not-enter-summary",
            })),
        },
    };
    return {
        structuredContent: { success: true, result },
        content: [{ type: "text", text: JSON.stringify({ success: true, result }) }],
    };
}
test("large draft results expose exact grouped diagnostics on the first page without losing source bytes", async () => {
    const full = response();
    const run = executionContext(
        { contextBudget: { session: 180000 } },
        {
            messages: [{ role: "user", content: "Fix the reported compilation error" }],
            tools: [{ name: "template_build_oet", inputSchema: { type: "object" } }],
            callTool: async () => full,
        },
    );
    let page = await run.callTool("template_build_oet", {});
    assert.equal(page.paged, true);
    assert.equal(page.diagnostics.valid, false);
    assert.equal(page.diagnostics.findingCount, 9);
    assert.equal(page.diagnostics.primaryLanguage, "en");
    assert.deepEqual(page.diagnostics.findings[0].languages, languages);
    assert.equal(page.diagnostics.findings[0].termCode, "at0080");
    assert.deepEqual(page.diagnostics.findings[0].missingFields, ["description"]);
    let source = page.content;
    while (page.nextOffset !== null) {
        assert(estimateTokens(page) <= 4000);
        page = await run.callTool("workspace_result_read", { id: page.id, offset: page.nextOffset });
        source += page.content;
    }
    assert.deepEqual(JSON.parse(source), { structuredContent: full.structuredContent });
});
test("existing private checkpoints recover validation evidence after restart without exposing the source", (t) => {
    const dataDir = mkdtempSync(join(tmpdir(), "validation-recovery-"));
    t.after(() => rmSync(dataDir, { recursive: true, force: true }));
    const config = { dataDir, providerEncryptionKey: "ab".repeat(32) };
    new Checkpoints(config, "alice", "chat").capture("template_build_oet", {}, response());
    const resumed = new Checkpoints(config, "alice", "chat");
    const step = resumed.summary().steps[0];
    assert.equal(step.validation.valid, false);
    assert.deepEqual(step.validation.findings[0].languages, languages);
    assert.doesNotMatch(JSON.stringify(resumed.summary()), /private-source|must-not-enter-summary/);
    let page = resumed.read({ id: step.id }),
        text = page.content;
    while (page.nextOffset !== null) {
        page = resumed.read({ id: step.id, offset: page.nextOffset });
        text += page.content;
    }
    assert.equal(JSON.parse(text).structuredContent.result.native_compile_check.findings.length, 9);
});
test("successful primary-language compilation keeps secondary gaps open and bounded", () => {
    const full = response(true);
    const summary = validationDiagnostics(full);
    assert.equal(summary.valid, true);
    assert.equal(summary.designCompliance, "OPEN_FINDINGS");
    assert.equal(summary.findingCount, 9);
    assert.equal(summary.clinicalApproval, false);
    assert.equal(summary.findings[0].severity, "warning");
    assert.equal(validationDiagnostics({ structuredContent: { result: { content: "not a validation" } } }), null);
});

test("specific incomplete definitions remain visible ahead of broad secondary-language coverage gaps", () => {
    const full = response(true);
    const report = full.structuredContent.result.native_compile_check;
    report.findings.unshift(
        ...Array.from({ length: 60 }, (_, i) => ({
            severity: "warning",
            code: "ENGINE_TEMPLATE_TRANSLATION_INCOMPLETE",
            evidence: { source: "other-source", language: "de", code: "at" + i },
            missing_fields: ["text", "description"],
        })),
    );
    const summary = validationDiagnostics(full);
    assert.equal(summary.findingCount, 69);
    assert.equal(summary.findings[0].termCode, "at0080");
    assert.deepEqual(summary.findings[0].languages, languages);
    assert(summary.omittedGroups > 0);
});
test("small result budgets keep explicit omitted-group counts and a full-report reader", async () => {
    const run = executionContext(
        { contextBudget: { result: 500 } },
        {
            messages: [{ role: "user", content: "Check the draft" }],
            tools: [{ name: "template_build_oet", inputSchema: { type: "object" } }],
            callTool: async () => response(),
        },
    );
    const page = await run.callTool("template_build_oet", {});
    assert(page.paged);
    assert(estimateTokens(page) <= 500);
    assert.equal(page.diagnostics.findingCount, 9);
    assert(page.nextOffset > 0);
});
