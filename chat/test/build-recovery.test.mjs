import { authoringIntent } from "../src/authoring-inventory.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { BuildRecovery, toolFailure, modellingError } from "../src/tool-failures.mjs";
const options = (callTool, onEvent = () => {}) => ({
    messages: [{ role: "user", content: "Build and save the requested template." }],
    tools: [],
    callTool,
    onEvent,
});
test("failed draft building re-enters modelling, validates and saves without replaying a write", async () => {
    const seen = [],
        visible = [];
    let calls = 0;
    const recovery = new BuildRecovery(
        options(
            async (name, args) => {
                seen.push([name, args]);
                if (name === "template_build_oet" && ++calls === 1)
                    throw modellingError("MCP_INVALID_ARGUMENTS", "Read the exact tool schema.", {
                        status: 400,
                        stage: "protocol",
                    });
                return name === "personal_repository_save"
                    ? { structuredContent: { saved: true, sha256: "source-hash", commit: "source-revision" } }
                    : name === "personal_repository_get"
                      ? { structuredContent: { sha256: "source-hash", ref: "source-revision" } }
                      : { structuredContent: { success: true, result: { native_compile_check: { valid: true } } } };
            },
            (e) => {
                if (e.type === "delta") visible.push(e.text);
            },
        ),
    );
    const wrapped = recovery.wrap();
    let pass = 0;
    const answer = await recovery.run(wrapped, async (o) => {
        pass++;
        if (pass === 1) {
            try {
                await o.callTool("template_build_oet", { composition: "Encounter" });
            } catch {}
            o.onEvent({ type: "delta", text: "The draft tool failed; stopping." });
            return "Build unfinished";
        }
        assert.match(o.messages.at(-1).content, /Inspect the exact tool schema/);
        await o.callTool("template_build_oet", { composition: "openEHR-EHR-COMPOSITION.encounter.v1" });
        await o.callTool("template_validate", { draftId: "retained" });
        await o.callTool("personal_repository_save", { draftId: "retained", path: "templates/example.oet" });
        await o.callTool("personal_repository_get", { path: "templates/example.oet" });
        o.onEvent({ type: "delta", text: "Built, checked and saved; clinical review remains pending." });
        return "Saved";
    });
    assert.equal(pass, 2);
    assert.equal(answer, "Saved");
    assert.equal(seen.filter(([name]) => name === "personal_repository_save").length, 1);
    assert.deepEqual(visible, ["Built, checked and saved; clinical review remains pending."]);
});
test("repeated build failure is bounded and remains unresolved", async () => {
    const recovery = new BuildRecovery(
        options(async () => {
            throw new Error("private upstream secret=do-not-show");
        }),
    );
    let passes = 0;
    await recovery.run(recovery.wrap(), async (o) => {
        passes++;
        try {
            await o.callTool("template_build_oet", {});
        } catch {}
        return "Blocked";
    });
    assert.equal(passes, 2);
    assert.equal(recovery.failures.size, 1);
    assert.ok(!JSON.stringify([...recovery.failures.values()]).includes("do-not-show"));
});
test("cancelled choices, expired access and uncertain saves prevent autonomous continuation", async () => {
    for (const mode of ["choice", "access", "save"]) {
        const recovery = new BuildRecovery(
            options(async (name) => {
                if (name === "request_user_choice") return { structuredContent: { cancelled: true } };
                throw modellingError("ACCESS_OR_RESULT_UNCONFIRMED", "A blocked operation.", {
                    status: mode === "access" ? 403 : 503,
                });
            }),
        );
        let passes = 0;
        await recovery.run(recovery.wrap(), async (o) => {
            passes++;
            try {
                await o.callTool("template_build_oet", {});
            } catch {}
            if (mode === "choice") await o.callTool("request_user_choice", {});
            if (mode === "save")
                try {
                    await o.callTool("personal_repository_save", {});
                } catch {}
            return "Blocked";
        });
        assert.equal(passes, 1, mode);
    }
});
test("ordinary answers and compiler success envelopes containing invalid output do not become false success", async () => {
    const ordinary = new BuildRecovery(options(async () => ({})));
    let passes = 0;
    await ordinary.run(ordinary.wrap(), async () => {
        passes++;
        return "Explanation";
    });
    assert.equal(passes, 1);
    const invalid = new BuildRecovery(
        options(async () => ({
            structuredContent: { success: true, result: { native_compile_check: { valid: false } } },
        })),
    );
    await invalid.run(invalid.wrap(), async (o) => {
        await o.callTool("template_build_oet", {});
        return "Invalid";
    });
    assert.equal(invalid.failures.get("template_build_oet").code, "BUILD_NOT_VALID");
    assert.equal(toolFailure(new Error("a private URL")).code, "TOOL_RESULT_UNCONFIRMED");
    assert.equal(toolFailure(Object.assign(new Error(), { name: "TimeoutError" })).outcome, "unconfirmed");
});

test("a successful second template does not erase the first template's failed build", async () => {
    const recovery = new BuildRecovery(
        options(async (name, args) => {
            if (args.name === "First") throw modellingError("BUILD_FIRST_FAILED", "The first model needs repair.");
            return { structuredContent: { success: true } };
        }),
    );
    const wrapped = recovery.wrap();
    try {
        await wrapped.callTool("template_build_oet", { name: "First" });
    } catch {}
    await wrapped.callTool("template_build_oet", { name: "Second" });
    assert.equal(recovery.failures.has("template_build_oet:First"), true);
});

test("an explicitly requested save continues through confirmation and exact source readback", async () => {
    let passes = 0,
        saves = 0;
    const recovery = new BuildRecovery(
        options(async (name) => {
            if (name === "personal_repository_save") {
                saves++;
                return { structuredContent: { saved: true, sha256: "hash", commit: "revision" } };
            }
            if (name === "personal_repository_get") return { structuredContent: { sha256: "hash", ref: "revision" } };
            return { structuredContent: { success: true, result: { native_compile_check: { valid: true } } } };
        }),
    );
    await recovery.run(recovery.wrap(), async (o) => {
        passes++;
        if (passes === 1) await o.callTool("template_build_oet", { name: "Example" });
        else {
            await o.callTool("personal_repository_save", { path: "example.oet" });
            await o.callTool("personal_repository_get", { path: "example.oet" });
        }
        return "Done";
    });
    assert.equal(passes, 2);
    assert.equal(saves, 1);
    assert.equal(recovery.readback, true);
    assert.equal(recovery.failures.size, 0);
});

test("a mismatched saved-source readback stays incomplete without repeating its write", async () => {
    let pass = 0,
        saves = 0,
        incomplete;
    const o = options(async (name) => {
        if (name === "personal_repository_save") {
            saves++;
            return { structuredContent: { saved: true, sha256: "expected", commit: "revision" } };
        }
        if (name === "personal_repository_get") return { structuredContent: { sha256: "different", ref: "revision" } };
        return { structuredContent: { success: true } };
    });
    o.onIncomplete = (issues) => (incomplete = issues);
    const recovery = new BuildRecovery(o);
    await recovery.run(recovery.wrap(), async (args) => {
        pass++;
        if (pass === 1) await args.callTool("template_build_oet", { name: "Example" });
        else {
            if (pass === 2) await args.callTool("personal_repository_save", { path: "example.oet" });
            await args.callTool("personal_repository_get", { path: "example.oet" });
        }
        return "Cannot verify saved content";
    });
    assert.equal(saves, 1);
    assert.equal(recovery.readback, false);
    assert.ok(incomplete.some((i) => i.code === "SAVE_READBACK_PENDING"));
});

test("every saved model needs its own readback", async () => {
    const recovery = new BuildRecovery(
        options(async (name, args) => ({
            structuredContent:
                name === "personal_repository_save"
                    ? { saved: true, sha256: args.path, commit: "revision" }
                    : { sha256: args.path, ref: "revision" },
        })),
    );
    const wrapped = recovery.wrap();
    await wrapped.callTool("personal_repository_save", { path: "first.oet" });
    await wrapped.callTool("personal_repository_save", { path: "second.oet" });
    await wrapped.callTool("personal_repository_get", { path: "second.oet" });
    assert.equal(recovery.readback, false);
    await wrapped.callTool("personal_repository_get", { path: "first.oet" });
    assert.equal(recovery.readback, true);
});

test("readback evidence stays bound to its repository", async () => {
    const recovery = new BuildRecovery(
        options(async (name) => ({
            structuredContent:
                name === "personal_repository_save"
                    ? { saved: true, sha256: "hash", commit: "revision" }
                    : { sha256: "hash", ref: "revision" },
        })),
    );
    const wrapped = recovery.wrap();
    await wrapped.callTool("personal_repository_save", { repository: "first", path: "example.oet" });
    await wrapped.callTool("personal_repository_save", { repository: "second", path: "example.oet" });
    await wrapped.callTool("personal_repository_get", { repository: "second", path: "example.oet" });
    assert.equal(recovery.readback, false);
    await wrapped.callTool("personal_repository_get", { repository: "first", path: "example.oet" });
    assert.equal(recovery.readback, true);
});

test("an older save instruction does not turn a new diagnostic question into a save request", async () => {
    const o = options(async () => ({ structuredContent: { success: true } }));
    o.messages = [
        { role: "user", content: "Build and save the first template." },
        { role: "assistant", content: "Saved." },
        { role: "user", content: "Why did this other draft fail?" },
    ];
    const recovery = new BuildRecovery(o);
    let passes = 0;
    await recovery.run(recovery.wrap(), async (args) => {
        passes++;
        await args.callTool("template_build_oet", { name: "DiagnosticDraft" });
        return "Diagnostic explanation";
    });
    assert.equal(recovery.saveRequested, false);
    assert.equal(passes, 1);
});

test("an explicit continuation retains the save goal, while a new no-save instruction overrides it", () => {
    const o = options(async () => ({}));
    o.messages = [
        { role: "user", content: "Build and save the template." },
        { role: "assistant", content: "The build needs repair." },
        { role: "user", content: "Continue from saved progress." },
    ];
    assert.equal(new BuildRecovery(o).saveRequested, true);
    o.messages.push({ role: "user", content: "Build without saving." });
    assert.equal(new BuildRecovery(o).saveRequested, false);
});

test("invalid authoring-plan arguments are repaired internally without another user authorization", async () => {
    let calls = 0,
        passes = 0;
    const recovery = new BuildRecovery({
        ...options(async (name, args) => {
            if (name === "workspace_authoring_plan" && ++calls === 1)
                throw modellingError(
                    "AUTHORING_PLAN_INVALID",
                    "Artifact 1 requires an OUTPUT artifact path, such as templates/oet/Medication.oet.",
                    { status: 400, stage: "protocol" },
                );
            return { structuredContent: { success: true } };
        }),
        messages: [
            {
                role: "user",
                content:
                    "Create drafts in the agreed order: treatment and medication, symptoms and assessments, investigations and adverse effects.",
            },
        ],
    });
    const answer = await recovery.run(recovery.wrap(), async (o) => {
        passes++;
        if (passes === 1) {
            try {
                await o.callTool("workspace_authoring_plan", {
                    action: "define",
                    items: [{ id: "Medication_Prescription", path: "T0062" }],
                });
            } catch {}
            return "The plan is blocked.";
        }
        assert.match(o.messages.at(-1).content, /AUTHORING_PLAN_INVALID/);
        assert.match(o.messages.at(-1).content, /existing scope/);
        await o.callTool("workspace_authoring_plan", {
            action: "define",
            items: [{ id: "medication-prescription", path: "templates/oet/Medication.oet" }],
        });
        return "Plan repaired; proceeding in the chosen order.";
    });
    assert.equal(passes, 2);
    assert.equal(calls, 2);
    assert.equal(recovery.failures.size, 0);
    assert.match(answer, /Plan repaired/);
});

test("correcting a rejected family name clears only that selection failure", async () => {
    const attempts = [];
    const recovery = new BuildRecovery({
        ...options(async (_name, args) => {
            attempts.push(args.name);
            if (args.name === "Earlier assessment")
                throw modellingError(
                    "AUTHORING_FAMILY_MISMATCH",
                    "Use the selected family: Medication use and administration.",
                    { status: 400, stage: "protocol" },
                );
            return { structuredContent: { success: true, result: { native_compile_check: { valid: true } } } };
        }),
        messages: [{ role: "user", content: "Build the selected model draft." }],
    });
    let passes = 0;
    await recovery.run(recovery.wrap(), async (o) => {
        passes++;
        try {
            await o.callTool("template_build_oet", {
                name: passes === 1 ? "Earlier assessment" : "Medication use and administration",
            });
        } catch {}
        return "Selected draft checked.";
    });
    assert.equal(passes, 2);
    assert.deepEqual(attempts, ["Earlier assessment", "Medication use and administration"]);
    assert.equal(recovery.failures.size, 0);
});

test("expired exact save reviews defer one write while independent work proceeds", async () => {
    const seen = [];
    const recovery = new BuildRecovery(
        options(async (name, args) => {
            seen.push([name, args.path]);
            if (name === "personal_repository_save" && args.path === "first.oet")
                throw modellingError("APPROVAL_EXPIRED", "The review expired. No write was attempted.", {
                    stage: "approval",
                    status: 409,
                });
            return {
                structuredContent:
                    name === "personal_repository_save"
                        ? { saved: true, sha256: "hash", commit: "rev" }
                        : name === "personal_repository_get"
                          ? { sha256: "hash", ref: "rev" }
                          : { native_compile_check: { valid: true } },
            };
        }),
    );
    let passes = 0;
    const answer = await recovery.run(recovery.wrap(), async (o) => {
        passes++;
        await o.callTool("template_build_oet", { name: "First" });
        try {
            await o.callTool("personal_repository_save", { repository: "repo", path: "first.oet" });
        } catch {}
        await o.callTool("template_build_oet", { name: "Second" });
        await o.callTool("personal_repository_save", { repository: "repo", path: "second.oet" });
        await o.callTool("personal_repository_get", { repository: "repo", path: "second.oet" });
        return "Second saved; first pending.";
    });
    assert.equal(passes, 1);
    assert.equal(recovery.blocked, false);
    assert.equal(recovery.pendingReviews.size, 1);
    assert.equal(seen.filter(([name, path]) => name === "personal_repository_save" && path === "first.oet").length, 1);
    assert.match(answer, /Review this save/);
    assert.match(answer, /Continue other templates/);
    assert.equal(recovery.pendingReviews.values().next().value.recovery.writeAttempted, false);
});
test("oversized reports retain technical recovery choices rather than a compiler rejection", async () => {
    const recovery = new BuildRecovery(
        options(async () => ({
            structuredContent: {
                content: "<complete-template/>",
                native_compile_check: { valid: false, status: "RESULT_UNAVAILABLE", code: "ENGINE_REPORT_TOO_LARGE" },
            },
        })),
    );
    const answer = await recovery.run(recovery.wrap(), async (o) => {
        await o.callTool("template_build_oet", { name: "Full" });
        return "Needs technical review.";
    });
    assert.equal(recovery.failures.get("template_build_oet:Full").code, "ENGINE_REPORT_TOO_LARGE");
    assert.match(answer, /Preserve the complete model/);
    assert.match(answer, /Review the resource budget/);
    assert.doesNotMatch(answer, /did not pass native compilation/);
});

test("recovery follows authenticated request updates rather than stale inspection intent", async () => {
    let intent = authoringIntent([{ role: "user", content: "Inspect this model" }]);
    const opts = options(async (name) => ({
        structuredContent:
            name === "personal_repository_save"
                ? { saved: true, sha256: "hash", commit: "rev" }
                : { native_compile_check: { valid: true } },
    }));
    opts.messages = [{ role: "user", content: "Inspect this model" }];
    opts.currentAuthoringIntent = () => intent;
    const recovery = new BuildRecovery(opts),
        wrapped = recovery.wrap();
    assert.equal(recovery.intent.author, false);
    intent = authoringIntent([{ role: "user", content: "PLease upload all the created templates now." }]);
    await wrapped.callTool("template_build_oet", { name: "Retained" });
    assert.equal(recovery.intent.author, true);
    assert.equal(recovery.saveRequested, true);
    await wrapped.callTool("personal_repository_save", { repository: "repo", path: "Retained.oet" });
    assert.equal(recovery.saved.sha256, "hash");
    intent = authoringIntent([{ role: "user", content: "Only inspect now" }]);
    await wrapped.callTool("personal_repository_get", { repository: "repo", path: "Retained.oet" });
    assert.equal(recovery.blocked, true);
    assert.equal(recovery.saveRequested, false);
});

test("selecting the intended existing family retires its name mismatch while preserving a real service failure", async () => {
    const recovery = new BuildRecovery({
        ...options(async (name, args) => {
            if (name === "workspace_authoring_plan")
                return {
                    structuredContent: {
                        selected: "investigation-results",
                        items: [{ id: "investigation-results", name: "Investigation results" }],
                    },
                };
            if (args.phase === "before-selection")
                throw modellingError("AUTHORING_FAMILY_MISMATCH", "Selected inventory item is Adverse effects", {
                    status: 400,
                });
            throw modellingError("MCP_SERVER_INTERNAL_ERROR", "The service failed internally", {
                status: 503,
                stage: "protocol",
            });
        }),
        messages: [{ role: "user", content: "Build all remaining templates" }],
    });
    const text = await recovery.run(recovery.wrap(), async (o) => {
        try {
            await o.callTool("template_build_oet", { name: "Investigation results", phase: "before-selection" });
        } catch {}
        await o.callTool("workspace_authoring_plan", { action: "select", id: "investigation-results" });
        try {
            await o.callTool("template_build_oet", { name: "Investigation results" });
        } catch {}
        return "Service repair remains necessary.";
    });
    assert.equal(recovery.failures.has("authoring-selection"), false);
    assert.equal(recovery.failures.get("template_build_oet:Investigation results").code, "MCP_SERVER_INTERNAL_ERROR");
    assert.doesNotMatch(text, /Selected inventory item is Adverse effects/);
    assert.match(text, /service failed internally/i);
    assert.equal(
        toolFailure(modellingError("MCP_SERVER_INTERNAL_ERROR", "Internal failure", { status: 503 })).retryable,
        false,
    );
});
