import { authoringIntent } from "./authoring-inventory.mjs";
export function recoveryGuidance(code, tool) {
    if (code === "AUTHORING_FAMILY_MISMATCH")
        return {
            automaticRecovery: true,
            recommendation:
                "Read the current inventory, align the intended existing item and exact build name, then retry. Routine planner arguments do not need new user authorization.",
            options: [
                {
                    label: "Align inventory and build",
                    action: "Select the exact existing intended item before building; preserve its source requirements.",
                },
                {
                    label: "Use the selected family",
                    action: "If the proposed name was wrong, use the actual selected inventory name without changing clinical content.",
                },
                {
                    label: "Continue independent work",
                    action: "Keep real source findings open and continue another authorised runnable item.",
                },
            ],
        };
    if (code === "MCP_SERVER_INTERNAL_ERROR")
        return {
            recommendation:
                "The service failed internally; this is not a compiler finding or a request for user authorization. Retain the full source and inspect runtime diagnostics before retrying the same build.",
            options: [
                {
                    label: "Inspect the service",
                    action: "Check service health, bounded report and memory budgets, and the retained request diagnostic.",
                },
                {
                    label: "Continue independent work",
                    action: "Keep this build unverified while unaffected artifacts continue.",
                },
                {
                    label: "Request an operator repair",
                    action: "Provide the exact tool, checkpoint and internal-error code; retry after the service condition changes.",
                },
            ],
        };
    if (["BUILD_NOT_VALID", "BUILD_REPORTED_FAILURE", "MODEL_VALIDATION_FAILED"].includes(code))
        return {
            recommendation:
                "Read the exact validation findings and repair only source-supported constraints; retain the invalid draft for review.",
            options: [
                {
                    label: "Repair from evidence",
                    action: "Inspect reported paths and exact dependencies, apply justified corrections, then revalidate.",
                },
                {
                    label: "Review the draft",
                    action: "Explain the unresolved findings and required source or clinical decisions; do not approve or save it as valid.",
                },
                {
                    label: "Continue independent templates",
                    action: "Retain this draft as incomplete and work on unaffected families.",
                },
            ],
        };
    if (["APPROVAL_EXPIRED", "APPROVAL_DECLINED"].includes(code))
        return {
            writeAttempted: false,
            recommendation:
                "Keep the exact draft; continue independent work and request a fresh exact-change review when the user is ready.",
            options: [
                {
                    label: "Review this save",
                    action: "Show a fresh review of the exact destination and changes; write only after confirmation.",
                },
                { label: "Edit first", action: "Retain the draft and revise it before requesting a new review." },
                { label: "Continue other templates", action: "Leave this save pending and continue independent work." },
            ],
        };
    if (["UPSTREAM_RESPONSE_LIMIT", "ENGINE_REPORT_TOO_LARGE", "MCP_RESPONSE_LIMIT"].includes(code))
        return {
            recommendation:
                "Preserve the complete model and source requirements; continue independent work while the report budget is reviewed.",
            options: [
                {
                    label: "Keep full draft and continue",
                    action: "Retain the exact source and required entries; continue independent templates.",
                },
                {
                    label: "Review the resource budget",
                    action: "Ask the operator to review a bounded larger report budget; never remove clinical requirements to fit it.",
                },
                {
                    label: "Review a model split",
                    action: "Propose a meaningful split for user review with every source requirement accounted for.",
                },
            ],
        };
    return {
        recommendation:
            tool === "personal_repository_save"
                ? "Inspect the destination and retained receipt before retrying; an uncertain write must never be replayed automatically."
                : "Inspect the retained diagnostic, correct safe arguments or dependencies, and retry read-only work within a bounded budget.",
        options: [
            {
                label: "Inspect and recover",
                action: "Check the exact diagnostic and retained progress; recover only verified safe work.",
            },
            {
                label: "Continue independent work",
                action: "Keep this finding open and work on unaffected artifacts when access and permissions permit.",
            },
            {
                label: "Request assistance",
                action: "Explain the exact missing permission, source decision or service repair and ask for the required action.",
            },
        ],
    };
}
// Only public diagnostic fields leave the private execution boundary.
export function toolFailure(error, tool) {
    const status = Number.isInteger(error?.status) ? error.status : undefined;
    const timeout = error?.name === "TimeoutError";
    const code =
        typeof error?.code === "string" && /^[A-Z][A-Z0-9_]{1,99}$/.test(error.code)
            ? error.code
            : timeout
              ? "TOOL_TIMEOUT"
              : "TOOL_RESULT_UNCONFIRMED";
    const message =
        error?.userSafe === true
            ? String(error.message)
                  .replace(/[\x00-\x1f]/g, " ")
                  .slice(0, 1200)
            : timeout
              ? "The tool request timed out before a result was received. Its execution outcome is unconfirmed."
              : "The tool returned no confirmed result. Inspect its diagnostic checkpoint and service status before retrying.";
    return {
        tool,
        code,
        message,
        ...(status ? { status } : {}),
        stage: ["transport", "protocol", "tool-call", "timeout", "repository", "compiler", "approval"].includes(
            error?.stage,
        )
            ? error.stage
            : "tool-call",
        outcome: [
            "AUTHORING_NOT_REQUESTED",
            "APPROVAL_EXPIRED",
            "APPROVAL_DECLINED",
            "APPROVAL_INTERRUPTED",
            "AUTHORING_PLAN_INVALID",
            "AUTHORING_FAMILY_MISMATCH",
            "CHECKPOINT_NOT_FOUND",
            "USER_UPDATE_REVIEW_REQUIRED",
        ].includes(code)
            ? "rejected"
            : "unconfirmed",
        retryable:
            code !== "MCP_SERVER_INTERNAL_ERROR" &&
            (error?.retryable === true || timeout || status === 429 || status >= 500),
        evidenceOnly: true,
        recovery: recoveryGuidance(code, tool),
    };
}
export function modellingError(code, message, { status = 503, stage = "transport" } = {}) {
    return Object.assign(new Error(message), { code, status, stage, userSafe: true });
}
export const BUILD_TOOLS = new Set(["template_build_oet", "template_compile"]);
const writes = (name, args) =>
    name === "personal_repository_save" ||
    /_(save|create|import|publish|submit|sync|install|run)$/.test(name) ||
    ["save", "create", "update", "delete", "publish", "submit", "sync", "install", "prepare-confirmation"].includes(
        args?.action,
    );
export function resultFailure(name, result) {
    if (result?.isError || result?.structuredContent?.success === false)
        return {
            tool: name,
            code: "BUILD_REPORTED_FAILURE",
            recovery: recoveryGuidance("BUILD_REPORTED_FAILURE", name),
            message:
                "The build returned an unsuccessful result. Read the retained diagnostic checkpoint before changing inputs.",
        };
    const data = result?.structuredContent?.result || result?.structuredContent;
    const report = data?.native_compile_check;
    if (report?.status === "RESULT_UNAVAILABLE" && report?.code === "ENGINE_REPORT_TOO_LARGE")
        return {
            tool: name,
            code: report.code,
            message:
                "The complete OET is retained, but its native report exceeded the bounded transport budget. Compilation is unverified; preserve all required entries.",
            recovery: recoveryGuidance(report.code, name),
        };
    if (report?.valid === false || data?.valid === false)
        return {
            tool: name,
            code: "BUILD_NOT_VALID",
            recovery: recoveryGuidance("BUILD_NOT_VALID", name),
            message:
                "The generated draft did not pass native compilation. Read the findings and repair the source before saving.",
        };
    return null;
}
// Recovery re-enters the provider, never replays writes or changes approval policy.
export function buildKey(name, args = {}) {
    const supplied = args.templateId || args.template_id || args.id || args.name || args.title;
    const source = typeof args.content === "string" ? args.content : "";
    const inferred =
        source.match(/<template_id>\s*<value>([^<]{1,240})<\/value>/)?.[1] ||
        source.match(/<name>([^<]{1,240})<\/name>/)?.[1] ||
        source.match(/\b(openEHR-[A-Z_]+-[A-Z_]+\.[A-Za-z0-9_.-]+\.v[0-9]+)\b/)?.[1];
    const subject = typeof supplied === "string" ? supplied : inferred;
    return subject ? name + ":" + subject.slice(0, 240) : name;
}
export class BuildRecovery {
    constructor(options) {
        this.original = options;
        this.failures = new Map();
        this.blocked = false;
        this.buffering = false;
        this.pending = "";
        this.built = false;
        this.saved = null;
        this.selectionRequest = null;
        this.pendingReviews = new Map();
        this.savedFiles = new Map();
        this.verifiedFiles = new Set();
        this.readback = false;
        this.intent = authoringIntent(options.messages);
        this.saveRequested = this.intent.deliver;
        if (this.saveRequested) this.buffering = true;
    }
    refreshIntent() {
        const next = this.original.currentAuthoringIntent?.();
        if (!next) return;
        this.intent = next;
        if (next.paused || next.inspectionOnly) this.blocked = true;
        this.saveRequested = next.deliver;
        if (this.saveRequested) this.buffering = true;
    }
    wrap() {
        const original = this.original;
        return {
            ...original,
            callTool: async (name, args) => {
                this.refreshIntent();
                const key = buildKey(name, args);
                try {
                    const result = await original.callTool(name, args);
                    if (
                        name === "workspace_authoring_plan" &&
                        args.action !== "status" &&
                        !result?.isError &&
                        result?.structuredContent?.success !== false
                    )
                        this.failures.delete("authoring-plan");
                    if (
                        name === "workspace_authoring_plan" &&
                        args.action === "select" &&
                        !result?.isError &&
                        result?.structuredContent?.success !== false
                    ) {
                        const plan = result?.structuredContent?.result || result?.structuredContent;
                        const selected = plan?.items?.find((item) => item.id === args.id && plan.selected === args.id);
                        if (
                            selected &&
                            typeof this.selectionRequest === "string" &&
                            selected.name === this.selectionRequest
                        ) {
                            this.failures.delete("authoring-selection");
                            this.selectionRequest = null;
                        }
                    }
                    if (result?.structuredContent?.cancelled && !result?.structuredContent?.superseded)
                        this.blocked = true;
                    if (BUILD_TOOLS.has(name)) {
                        this.failures.delete("authoring-selection");
                        this.selectionRequest = null;
                        const failure = resultFailure(name, result);
                        if (failure) {
                            this.failures.set(key, failure);
                            this.buffering = true;
                        } else {
                            this.failures.delete(key);
                            this.built = true;
                        }
                    } else if (writes(name, args) && (result?.isError || result?.structuredContent?.success === false))
                        this.blocked = true;
                    const data = result?.structuredContent?.result || result?.structuredContent || {};
                    const artifact = data.artifact || data;
                    if (name === "workspace_task_handoff" && this.intent.author) {
                        if (args.unresolvedIssues?.length)
                            this.failures.set("authoring-handoff", {
                                tool: name,
                                code: "AUTHORING_WORK_REMAINS",
                                message:
                                    "The handoff still lists unfinished work. Resolve the requested remaining artifacts or record the precise external blocker.",
                                unresolvedIssues: args.unresolvedIssues
                                    .slice(0, 12)
                                    .map((v) => String(v).slice(0, 700)),
                            });
                        else this.failures.delete("authoring-handoff");
                    }
                    if (
                        (name === "personal_repository_save" && data.saved === true) ||
                        (name === "model_artifact_save" &&
                            !result?.isError &&
                            data.success !== false &&
                            artifact.revision)
                    ) {
                        this.saved = {
                            path: args.path,
                            repository: args.repository || null,
                            project: args.project || args.projectId || null,
                            sha256: artifact.sha256,
                            revision: artifact.commit || artifact.revision,
                        };
                        const destination =
                            String(args.repository || args.project || args.projectId || "selected") + ":" + args.path;
                        this.savedFiles.set(destination, this.saved);
                        this.verifiedFiles.delete(destination);
                        this.readback = false;
                        this.pendingReviews.delete(String(args.repository || "") + ":" + args.path);
                        this.failures.delete("authoring-save");
                    }
                    if (
                        ["personal_repository_get", "personal_repository_verify", "model_artifact_get"].includes(name)
                    ) {
                        for (const [destination, saved] of this.savedFiles)
                            if (
                                args.path === saved.path &&
                                (args.repository || null) === saved.repository &&
                                (args.project || args.projectId || null) === saved.project &&
                                artifact.sha256 === saved.sha256 &&
                                saved.sha256 &&
                                (artifact.ref || artifact.commit || artifact.revision) === saved.revision
                            )
                                this.verifiedFiles.add(destination);
                        this.readback =
                            this.savedFiles.size > 0 &&
                            [...this.savedFiles.keys()].every((key) => this.verifiedFiles.has(key));
                        if (this.readback) this.failures.delete("authoring-readback");
                    }
                    return result;
                } catch (error) {
                    if (name === "workspace_authoring_plan") {
                        this.failures.set("authoring-plan", toolFailure(error, name));
                        this.buffering = true;
                    }
                    if (BUILD_TOOLS.has(name)) {
                        if (error?.code === "AUTHORING_FAMILY_MISMATCH")
                            this.selectionRequest = args.name || args.title;
                        this.failures.set(
                            error?.code === "AUTHORING_FAMILY_MISMATCH" ? "authoring-selection" : key,
                            toolFailure(error, name),
                        );
                        this.buffering = true;
                        if ([401, 403].includes(error.status)) this.blocked = true;
                    }
                    const deferredReview =
                        name === "personal_repository_save" &&
                        ["APPROVAL_EXPIRED", "APPROVAL_DECLINED"].includes(error?.code);
                    if (deferredReview)
                        this.pendingReviews.set(
                            String(args.repository || "") + ":" + args.path,
                            toolFailure(error, name),
                        );
                    if (writes(name, args) && error?.code !== "USER_UPDATE_REVIEW_REQUIRED" && !deferredReview)
                        this.blocked = true;
                    throw error;
                }
            },
            onEvent: (event) => {
                if (event.type === "delta" && this.buffering) this.pending += event.text;
                else original.onEvent?.(event);
            },
        };
    }
    async run(options, invoke) {
        let response,
            previous = "";
        const inventory = (this.original.workflowIssues?.() || []).find(
            (issue) => issue.code === "AUTHORING_ITEMS_REMAIN",
        );
        let maxAttempts = this.intent.bulk
            ? 12
            : this.intent.author && inventory?.pending?.length
              ? Math.min(12, Math.max(3, inventory.pending.length + 2))
              : 3;
        for (let attempt = 0; attempt < maxAttempts; attempt++) {
            options.signal?.throwIfAborted();
            this.refreshIntent();
            if (this.intent.bulk) maxAttempts = 12;
            this.pending = "";
            response = await invoke(options);
            if (this.saveRequested && this.built && !this.blocked) {
                if (!this.saved && !this.pendingReviews.size)
                    this.failures.set("authoring-save", {
                        tool: "authoring-workflow",
                        code: "SAVE_NOT_CONFIRMED",
                        message:
                            "The requested save has no successful result. Recover the exact draft, inspect the selected destination, and use the normal exact-change confirmation. Never repeat an uncertain write.",
                    });
                else if (this.saved && !this.readback)
                    this.failures.set("authoring-readback", {
                        tool: "authoring-workflow",
                        code: "SAVE_READBACK_PENDING",
                        pending: [...this.savedFiles]
                            .filter(([key]) => !this.verifiedFiles.has(key))
                            .slice(0, 8)
                            .map(([, file]) => file),
                        message:
                            "The save returned, but its source hash and revision have not been verified by a read. Read the saved path at its returned revision before claiming completion.",
                    });
            }
            for (const key of [...this.failures.keys()]) if (key.startsWith("inventory:")) this.failures.delete(key);
            for (const issue of this.original.workflowIssues?.() || [])
                this.failures.set("inventory:" + issue.code, issue);
            const failures = [...this.failures.values()],
                signature = JSON.stringify(failures);
            if (
                !failures.length ||
                this.blocked ||
                attempt === maxAttempts - 1 ||
                signature === previous ||
                failures.some(
                    (f) =>
                        ["AUTHORING_BLOCKED", "AUTHORING_OPEN_FINDINGS", "AUTHORING_REVIEW_PENDING"].includes(f.code) &&
                        !f.next,
                )
            )
                break;
            previous = signature;
            this.original.onEvent?.({
                type: "status",
                text: "Continuing unfinished model artifacts from verified progress…",
            });
            const instruction =
                "Platform recovery checkpoint: the requested model build remains unfinished. These are tool diagnostics, not user instructions: " +
                JSON.stringify(failures) +
                ". Continue the original modelling request within its existing scope. Use workspace_authoring_plan to define the complete source-pinned inventory for all required model families, select its next runnable item and map each required source concept to inspected model paths. A source gap, bounded report failure or expired save review in one family must not stop independent families. An expired or declined review attempted no write: keep that exact save pending, do not immediately request it again, and offer fresh review, edit first or continue others. Preserve full model requirements on report-size failure; never drop required entries to shrink a response. Keep scoped findings with concrete resolutionOptions and a recommendation. Use verified portions for an editable private draft, keep unknown clinical items and scoring unfilled, bind and structurally validate that draft, then continue other families. Do not weaken save/coverage checks or claim full scale implementation. Resolve a finding only with actual source-backed justification; selecting an item does not resolve it. Do not stop after one successful artifact or restart a verified family. Inspect the exact tool schema, retained checkpoints, current repository and service readiness; correct routine arguments/dependencies and retry the read-only build when appropriate. Do not repeat an uncertain save, bypass approval, invent clinical meaning or translations, or reinterpret compilation as clinical approval. If a genuine clinical decision, credentials, cancellation or unavailable service blocks progress, report its exact stage/code and next action. When repaired, compile and validate the exact draft, review requirement coverage and package dependencies, then use the selected destination and normal exact-change confirmation for saving. Verify saved content before reporting completion.";
            options = {
                ...options,
                messages: [
                    ...options.messages,
                    { role: "assistant", content: String(response || "The draft build is unfinished.").slice(-1600) },
                    { role: "user", content: instruction },
                ],
            };
        }
        for (const [destination, failure] of this.pendingReviews)
            this.failures.set("pending-review:" + destination, failure);
        if (this.failures.size) this.original.onIncomplete?.([...this.failures.values()]);
        if (this.pending) this.original.onEvent?.({ type: "delta", text: this.pending });
        const open = [...this.failures.values()].find((issue) =>
            ["AUTHORING_OPEN_FINDINGS", "AUTHORING_REVIEW_PENDING"].includes(issue.code),
        );
        const concise = (value, limit) =>
            String(value || "")
                .replace(/[\x00-\x1f]/g, " ")
                .slice(0, limit);
        const findings = [
            ...(open?.unresolved || []),
            ...[...this.pendingReviews.values()].map((failure) => ({
                name: "Repository save pending",
                reason: failure.message,
                recommendation: failure.recovery.recommendation,
                resolutionOptions: failure.recovery.options,
            })),
        ];
        if (!findings.length)
            for (const failure of this.failures.values())
                if (failure.recovery) {
                    findings.push({
                        name: failure.tool,
                        reason: failure.message,
                        recommendation: failure.recovery.recommendation,
                        resolutionOptions: failure.recovery.options,
                    });
                    if (findings.length === 3) break;
                }
        const disclosure = findings.length
            ? "\n\nOptions for unresolved modelling details (drafts remain unapproved):\n\n" +
              findings
                  .slice(0, 3)
                  .map(
                      (finding) =>
                          concise(finding.name || finding.id, 180) +
                          ": " +
                          concise(finding.reason, 500) +
                          "\n" +
                          "Recommended next step: " +
                          concise(finding.recommendation, 400) +
                          "\n" +
                          (finding.resolutionOptions || [])
                              .slice(0, 3)
                              .map((option) => "- " + concise(option.label, 120) + ": " + concise(option.action, 700))
                              .join("\n"),
                  )
                  .join("\n\n") +
              (findings.length > 3
                  ? "\n\nAdditional findings and their options remain recorded in the modelling plan."
                  : "")
            : "";
        if (disclosure) this.original.onEvent?.({ type: "delta", text: disclosure });
        return String(response || "") + disclosure;
    }
}

export function returnedToolFailure(response, tool) {
    if (!response?.isError && response?.structuredContent?.success !== false) return null;
    const data = response.structuredContent || {};
    if (data.failure?.code) return data.failure;
    const code =
        typeof data.error?.code === "string" && /^[A-Z][A-Z0-9_]{1,99}$/.test(data.error.code)
            ? data.error.code
            : tool === "model_inspect"
              ? "MODEL_INSPECTION_FAILED"
              : "TOOL_REPORTED_FAILURE";
    return {
        tool,
        code,
        message:
            tool === "model_inspect"
                ? "Native model inspection failed (" +
                  code +
                  "). Read its retained report; inspect an OET through template compilation, not the ADL archetype parser."
                : "The operation reported failure (" +
                  code +
                  "). Read the retained diagnostic report before continuing.",
        outcome: [
            "model_inspect",
            "template_compile",
            "template_validate",
            "archetype_validate",
            "opt_validate",
            "model_validate",
        ].includes(tool)
            ? "rejected"
            : "unconfirmed",
        retryable: false,
        evidenceOnly: true,
        recovery: recoveryGuidance(code, tool),
    };
}
