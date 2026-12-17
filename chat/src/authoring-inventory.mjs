import { createHash, randomUUID } from "node:crypto";
import { problem } from "./personal-http.mjs";
import { artifactPath, requireFolderPath } from "./repository-paths.mjs";
const hash = (value) =>
    createHash("sha256")
        .update(typeof value === "string" ? value : JSON.stringify(value))
        .digest("hex");
const text = (value) =>
    String(value || "")
        .replace(/\s+/g, " ")
        .trim();
const value = (response) => response?.structuredContent?.result || response?.structuredContent || {};
const slug = /^[a-z][a-z0-9-]{0,63}$/;
const LOCAL_FINDINGS = new Set(["SOURCE_INCOMPLETE", "CLINICAL_DECISION_REQUIRED", "TECHNICAL_REVIEW_REQUIRED"]);
function findingOptions(block) {
    if (!block) return undefined;
    const local = LOCAL_FINDINGS.has(block.code);
    return {
        ...block,
        scope: local ? "artifact" : "workspace",
        resolutionOptions:
            block.resolutionOptions ||
            (local
                ? [
                      {
                          label: "Verify the missing source",
                          action: "Use available CKMs, saved models and authoritative source tools to verify the exact edition and definitions. Check instruments separately rather than assume identical licensing or definitions.",
                      },
                      {
                          label: "Continue an editable draft",
                          action: "Model verified portions and retain a clearly marked private draft. Leave unknown items, ranges and scoring unresolved; record missing requirements and continue the other families.",
                      },
                      {
                          label: "Supply or choose the intended definition",
                          action: "Request the specific missing edition, authorised item definitions or clinical choice only when available tools cannot resolve it. Explain exactly what is needed and how it will be used.",
                      },
                  ]
                : [
                      {
                          label: "Restore required access or capability",
                          action: "Explain the exact unavailable service or permission and its setup action. Do not bypass access, confirmation or clinical approval.",
                      },
                  ]),
        recommendation:
            block.recommendation ||
            (local
                ? "Try verified sources first, then continue a clearly marked draft and independent families while unresolved details remain open."
                : "Restore the required access or capability before continuing affected operations."),
    };
}
const deliveredDraft = (item) =>
    !!(
        item.draft?.sha256 &&
        (!item.localDraftMode || item.localTemplateSha256 === item.draft.sha256) &&
        item.validation?.valid &&
        item.validation.sha256 === item.draft.sha256 &&
        item.saved?.sha256 === item.draft.sha256 &&
        item.readback?.sha256 === item.saved.sha256 &&
        item.readback?.revision === item.saved.revision &&
        !item.pendingSave &&
        item.requirements.every((r) => item.coverage?.[r.id]?.length)
    );
const localDraftWorkflow = (item) =>
    !!(item.localDraftMode && LOCAL_FINDINGS.has(item.block?.code) && !deliveredDraft(item));
const needsDraftWork = (item) =>
    !item.technicalIssue &&
    !localDraftWorkflow(item) &&
    item.block?.scope === "artifact" &&
    (!item.draft || !item.validation?.valid || item.validation.sha256 !== item.draft.sha256);
export function authoringIntent(messages = []) {
    const requests = messages
        .filter((m) => m.role === "user")
        .map((m) => String(m.content || "").split("\n\nWorkspace context")[0]);
    const latest = requests.at(-1) || "",
        plain = latest.replace(/^\s*(?:(?:now|please|kindly)[,\s]+)+/i, "");
    const inspectionOnly =
        /(?:^|[;.!?]\s*)\s*(?:(?:only|just)\s+(?:inspect|review|check|read|explain|show|list)\b|(?:keep|make)\s+(?:this(?:\s+turn)?|the\s+request|it)\s+read[- ]only\b|(?:read[- ]only|inspection[- ]only)(?:\s+(?:now|for now))?\s*$)/i.test(
            plain,
        );
    const paused = /^\s*(?:stop|pause|cancel)\b/i.test(plain);
    const planningRepair =
        !inspectionOnly &&
        !paused &&
        !/^\s*(?:why|what|where|which|explain|show|list|tell me|does|is |are )\b/i.test(plain) &&
        !/\b(?:do not|don.t|never|without)\s+(?:resolve|correct|clear|remove|reassign)\b/i.test(plain) &&
        (/(?:^|[;.!?]\s*|\b(?:then|also|and|please)\s+)(?:please\s+)?(?:resolve|correct|clear|remove|reassign)\b[^.!?\n]{0,180}\b(?:findings?|blockers?|blocks?|inventory|authoring plan)\b/i.test(
            plain,
        ) ||
            /\buse\s+workspace_authoring_plan\s+(?:with\s+action\s*=?\s*)?resolve\b/i.test(plain));
    const action =
        /\b(?:then|also|and)\s+(?:please\s+)?(?:fix|repair|build|create|continue|proceed|save|upload|publish|push)\b/i.test(
            plain,
        );
    const diagnostic =
        inspectionOnly ||
        (!/^\s*review this save\b/i.test(plain) &&
            /^\s*(why|what|where|which|explain|show|list|tell me|does|is |are |inspect|check|review|verify|audit|compare|describe|summari[sz]e)\b/i.test(
                plain,
            ) &&
            !action);
    const continuation =
        /^\s*(continue|resume|retry|yes|proceed|finish|start|follow|use (?:this|that|the)|review this save|edit first|my choice for)\b/i.test(
            plain,
        );
    const request = continuation ? requests.slice(-4).join(" ") : latest;
    const noSave =
        /\b(do not|don.t|never|without)\s+(save|saving|commit|committing|store|storing|persist|deliver|upload|publish|push)\b/i.test(
            latest,
        );
    const deliver =
        !diagnostic &&
        !paused &&
        !noSave &&
        (/\b(save|commit|store|persist|deliver|upload|publish|push)\b/i.test(request) ||
            /\b(on|in|into|to)\s+(?:(?:the|my|our|your)\s+)?(?:repo(?:sitory)?|git\s*hub)\b/i.test(request));
    const positive = plain.replace(
        /\b(?:do not|don.t|never|without)\s+(?:create|build|generate|continue|resume|model|author|repair|fix|reprocess)\b/gi,
        "",
    );
    const author =
        !diagnostic &&
        !paused &&
        (deliver ||
            /\b(create|build|generat\w*|proceed|continue|resume|finish|complete|model|repair|fix|reprocess)\b/i.test(
                positive,
            ) ||
            /^\s*(?:i|we)\s+(?:need|want)\b/i.test(positive));
    const inheritedAuthoring =
        continuation &&
        !diagnostic &&
        !paused &&
        requests
            .slice(0, -1)
            .some((r) =>
                /\b(create|build|generate|finish|proceed|remaining templates|save|upload|publish|push)\b/i.test(r),
            );
    const bulk =
        (author || inheritedAuthoring) &&
        /\b(all|every|rest|remaining|others?|one at a time|non.?stop|none stop)\b/i.test(request) &&
        /\b(art[ei]facts?|templates?|models?|famil(?:y|ies)|others?|rest|remaining)\b/i.test(request);
    const fhirOnly =
        /\b(fhir|structuredefinitions?|profiles?|valuesets?|implementation guide)\b/i.test(request) &&
        !/\b(openehr|archetypes?|oet|opt)\b/i.test(request);
    return {
        author: (author || inheritedAuthoring) && !fhirOnly,
        planningRepair: planningRepair && !fhirOnly,
        deliver,
        inspectionOnly,
        paused,
        bulk: bulk && !fhirOnly,
        noSave,
        repair: /\b(repair|fix|retry|revise|change|update)\b/i.test(latest),
        request: latest.slice(0, 2000),
    };
}
export class AuthoringInventory {
    constructor(ledger, conversation) {
        this.ledger = ledger;
        this.conversation = conversation;
        this.key = conversation.id;
        this.intent = {};
        this.runKey = randomUUID();
    }
    begin(messages, intent = authoringIntent(messages)) {
        this.intent = intent;
        const plan = this.get();
        this.deliveryRequired = this.intent.noSave ? false : this.intent.deliver || !!plan?.deliveryRequired;
        if (plan && this.intent.author && plan.deliveryRequired !== this.deliveryRequired) {
            plan.deliveryRequired = this.deliveryRequired;
            this.put(plan);
        }
    }
    updateIntent(messages) {
        const next = authoringIntent(messages);
        if (this.intent.author && next.noSave && !next.inspectionOnly && !next.paused) {
            this.begin(messages, { ...this.intent, request: next.request, noSave: true, deliver: false });
            return;
        }
        if (this.intent.author && !next.author && !next.inspectionOnly && !next.paused) return;
        this.begin(messages);
    }
    get() {
        return this.ledger.get(this.key, "authoring-inventory");
    }
    put(plan) {
        plan.revision = randomUUID();
        this.ledger.put(this.key, plan, "authoring-inventory");
    }
    selected(plan = this.get()) {
        return plan?.items.find((i) => i.id === plan.selected);
    }
    isComplete(item) {
        return !!(
            !item.block &&
            !item.technicalIssue &&
            !item.pendingSave &&
            item.draft?.sha256 &&
            item.validation?.sha256 === item.draft.sha256 &&
            item.validation.valid &&
            item.requirements.every((r) => item.coverage?.[r.id]?.length) &&
            (!this.deliveryRequired ||
                (typeof item.saved?.revision === "string" &&
                    item.saved.revision.length > 0 &&
                    item.saved.sha256 === item.draft.sha256 &&
                    item.readback?.sha256 === item.saved.sha256 &&
                    item.readback?.revision === item.saved.revision))
        );
    }
    context() {
        const status = this.status();
        return {
            ...status,
            items: status.items?.map(
                ({
                    id,
                    name,
                    standard,
                    projectId,
                    artifactId,
                    path,
                    stage,
                    complete,
                    requirements,
                    draft,
                    block,
                    saved,
                    readback,
                    openFindingCount,
                    pendingSave,
                    technicalIssue,
                    reviewDeferred,
                    localDraftMode,
                    localArchetypes,
                    delivered,
                }) => ({
                    id,
                    name,
                    standard,
                    projectId,
                    artifactId,
                    path,
                    stage,
                    complete,
                    requirementCount: requirements.length,
                    localDraftMode,
                    localArchetypes,
                    delivered,
                    draft,
                    block,
                    saved,
                    readback,
                    openFindingCount,
                    pendingSave,
                    technicalIssue,
                    reviewDeferred,
                }),
            ),
            details:
                "Read workspace_authoring_plan for exact source requirements, coverage and validation evidence before editing.",
        };
    }
    status() {
        const plan = this.get();
        if (!plan) return { required: this.intent.bulk, defined: false, complete: false, intent: this.intent };
        const items = plan.items.map((i) => ({
            id: i.id,
            name: i.name,
            path: i.path,
            requirements: i.requirements,
            complete: this.isComplete(i),
            delivered: deliveredDraft(i),
            localDraftMode: !!i.localDraftMode,
            localTemplateSha256: i.localTemplateSha256,
            localArchetypes: i.localArchetypes || [],
            stage: i.pendingSave
                ? "save-review"
                : i.technicalIssue
                  ? "technical-review"
                  : i.block && !localDraftWorkflow(i)
                    ? LOCAL_FINDINGS.has(i.block.code)
                        ? i.draft && i.validation?.valid && i.validation.sha256 === i.draft.sha256
                            ? "draft-review"
                            : !i.draft
                              ? "draft"
                              : "validation"
                        : "blocked"
                    : localDraftWorkflow(i) && i.localTemplateSha256 !== i.draft?.sha256
                      ? "draft"
                      : this.isComplete(i)
                        ? "verified"
                        : i.saved
                          ? "readback"
                          : !i.draft
                            ? "draft"
                            : !i.validation?.valid
                              ? "validation"
                              : !i.requirements.every((r) => i.coverage?.[r.id]?.length)
                                ? "coverage"
                                : "save",
            draft: i.draft,
            validation: i.validation,
            coverage: i.coverage,
            saved: i.saved,
            readback: i.readback,
            block: findingOptions(i.block || i.technicalIssue),
            technicalIssue: i.technicalIssue,
            pendingSave: i.pendingSave,
            reviewDeferred:
                !!i.pendingSave &&
                (i.pendingSave.runKey === this.runKey ||
                    (i.pendingSave.code === "APPROVAL_DECLINED" &&
                        !/\b(retry|review|save|upload|publish|commit|deliver)\b/i.test(this.intent.request || ""))),
            resolvedFindings: i.resolvedFindings || [],
            terminology: i.terminology,
            openFindingCount: i.openFindingCount || 0,
        }));
        const globalBlock = items.find((item) => item.block?.scope === "workspace");
        const runnable = items.filter(
            (item) => !item.complete && (!item.block || localDraftWorkflow(item)) && !item.reviewDeferred,
        );
        const draftWork = items.filter(
            (item) => !item.complete && !item.reviewDeferred && !item.technicalIssue && needsDraftWork(item),
        );
        return {
            required: this.intent.bulk,
            deliveryRequired: this.deliveryRequired,
            defined: true,
            id: plan.id,
            revision: plan.revision,
            repository: plan.repository,
            folder: plan.folder,
            sources: plan.sources,
            normalizations: plan.normalizations || [],
            selected: plan.selected,
            next: globalBlock ? null : runnable[0]?.id || draftWork[0]?.id || null,
            runnableOrder: globalBlock ? [] : [...runnable, ...draftWork].map((item) => item.id),
            pendingSaves: items
                .filter((item) => item.pendingSave)
                .map((item) => ({ id: item.id, name: item.name, path: item.path, ...item.pendingSave })),
            unresolved: items.flatMap((item) => {
                const findings = item.block
                    ? [{ id: item.id, name: item.name, draftId: item.draft?.id, ...item.block }]
                    : [];
                if (item.technicalIssue && item.block?.code !== "TECHNICAL_REVIEW_REQUIRED")
                    findings.push({ id: item.id, name: item.name, draftId: item.draft?.id, ...item.technicalIssue });
                return findings;
            }),
            complete: items.every((i) => i.complete),
            deliveryComplete: items.every((i) => i.delivered),
            delivered: items.filter((i) => i.delivered).length,
            completed: items.filter((i) => i.complete).length,
            total: items.length,
            items,
            clinicalApproval: false,
            coverageScope: "Proposed source requirements mapped to real model paths; not clinical approval.",
        };
    }
    continuation() {
        const status = this.status();
        if (!status.defined)
            return {
                defined: false,
                nextAction: "Define the source-pinned inventory from the attached modelling requirements.",
            };
        const selected = status.items.find((i) => i.id === status.selected && !i.complete);
        const globalBlock = status.items.find((i) => i.block?.scope === "workspace");
        const item =
            globalBlock ||
            (selected &&
            !selected.reviewDeferred &&
            (!selected.block || localDraftWorkflow(selected) || (selected.technicalIssue && this.intent.repair))
                ? selected
                : status.items.find((i) => i.id === status.next));
        const actions = {
            draft: "Retrieve exact dependencies and build this selected family using its inventory name.",
            validation:
                "Validate the retained draftId. Repair this exact draft only if findings require it; do not rebuild completed families.",
            coverage:
                "Compile or inspect the retained draft for actual model paths, then map only its missing source requirements.",
            terminology:
                "Qualify this exact artifact against the configured terminology server; keep unresolved findings explicit.",
            save: "Propose the retained validated draft at its declared path through the normal exact-change confirmation.",
            readback:
                "Call personal_repository_verify using verificationRequest to check the saved package at its exact commit and expected SHA-256. Retain the bounded receipt; do not repeat the write or read each file into model context.",
            blocked:
                "Explain the access/capability problem and its resolution options. Do not bypass permissions or confirmation.",
            "save-review":
                "Read the destination and offer a fresh exact-change review when the user is ready. The expired/declined review attempted no write; do not loop on it.",
            "technical-review":
                "Preserve the full draft and source coverage. Present the recorded resource options; retry only safe read-only work or an approved resource change.",
            "draft-review":
                "Present the retained draft and concrete resolution options. Missing source requirements remain open; this is not full design compliance.",
        };
        return {
            defined: true,
            inventoryId: status.id,
            revision: status.revision,
            selected: item
                ? {
                      id: item.id,
                      name: item.name,
                      standard: item.standard,
                      path: item.path,
                      stage: item.stage,
                      localDraftMode: item.localDraftMode,
                      localArchetypes: item.localArchetypes,
                      draft: item.draft,
                      validation: item.validation
                          ? { valid: item.validation.valid, sha256: item.validation.sha256 }
                          : null,
                      missingCoverage: item.requirements
                          .filter((r) => !item.coverage?.[r.id]?.length)
                          .map((r) => ({ id: r.id, locator: r.locator })),
                      saved: item.saved,
                      compileForExistingReuse:
                          item.stage === "save" &&
                          item.draft &&
                          item.standard !== "FHIR" &&
                          !item.validation?.outputSha256
                              ? {
                                    tool: "template_compile",
                                    arguments: { draftId: item.draft.id },
                                    reason: "Retain the current source's compiled OPT hash once before reusing a matching existing package.",
                                }
                              : null,
                      existingArtifactCheck:
                          item.stage === "save" && item.draft
                              ? {
                                    tool: "personal_repository_get",
                                    arguments: {
                                        repository: status.repository,
                                        path: item.path,
                                        includeContent: false,
                                    },
                                    expectedSha256: item.draft.sha256,
                                    nextAction:
                                        "If the current bytes match, retain their current compiled OPT hash if needed, then call personal_repository_verify without ref and with expectedSha256. A matching verified package needs no new write. Otherwise use the normal exact-change save review.",
                                }
                              : null,
                      verificationRequest:
                          item.stage === "readback" && item.saved
                              ? {
                                    tool: "personal_repository_verify",
                                    arguments: {
                                        repository: item.saved.repository,
                                        path: item.saved.path,
                                        ref: item.saved.revision,
                                        expectedSha256: item.saved.sha256,
                                    },
                                }
                              : null,
                      readback: item.readback,
                      block: item.block,
                      pendingSave: item.pendingSave,
                      technicalIssue: item.technicalIssue,
                  }
                : null,
            completed: status.items
                .filter((i) => i.complete)
                .map((i) => ({ id: i.id, path: i.path, saved: i.saved, readback: i.readback })),
            remainingOrder: status.items.filter((i) => !i.complete).map((i) => i.id),
            runnableOrder: status.runnableOrder,
            unresolved: status.unresolved,
            pendingSaves: status.pendingSaves,
            selectionRequired: !!item && status.selected !== item.id,
            nextAction: item
                ? (status.selected !== item.id ? "Select inventory item " + item.id + " first. " : "") +
                  (item.block?.scope === "artifact" && !item.technicalIssue
                      ? "Use verified portions to build and structurally validate a clearly marked private draft; keep unknown clinical details and scoring unfilled. Bind its exact draftId, explain resolution options, and continue independent families. Do not claim full coverage or repeat an uncertain save."
                      : actions[item.stage] || "Read the exact inventory status and continue this artifact.")
                : status.pendingSaves.length
                  ? "Some exact-change save reviews are pending. Keep the drafts and offer review now, edit first, or continue draft work; no write was attempted by an expired/declined review."
                  : status.complete
                    ? "All inventory artifacts have verified completion evidence."
                    : "Retained drafts still have open findings. Present concrete options and the recommended next step for each; do not invent missing semantics or describe the full set as complete.",
            noReplay:
                "Successful saves and completed families must not be replayed. Recheck access and current revisions before a new change. Technical progress is not clinical approval.",
        };
    }
    issues() {
        if (!this.intent.author) return [];
        const status = this.status();
        if (!status.defined)
            return this.intent.bulk
                ? [
                      {
                          tool: "authoring-inventory",
                          code: "AUTHORING_INVENTORY_REQUIRED",
                          message:
                              "The user requested the remaining/all artifacts. Define the complete required inventory from the source with workspace_authoring_plan before treating one draft as completion.",
                      },
                  ]
                : [];
        if (status.repository !== this.conversation.repository || status.folder !== (this.conversation.folder || ""))
            return [
                {
                    tool: "authoring-inventory",
                    code: "AUTHORING_DESTINATION_CHANGED",
                    message:
                        "The repository/folder changed. Restore the source inventory destination or start a separate scoped conversation; existing receipts do not prove delivery to the new destination.",
                },
            ];
        if (status.complete) return [];
        const pending = status.items.filter((i) => !i.complete);
        return [
            {
                tool: "authoring-inventory",
                code: pending.some((i) => i.block?.scope === "workspace")
                    ? "AUTHORING_BLOCKED"
                    : status.next
                      ? "AUTHORING_ITEMS_REMAIN"
                      : status.pendingSaves.length
                        ? "AUTHORING_REVIEW_PENDING"
                        : "AUTHORING_OPEN_FINDINGS",
                message: status.next
                    ? "Continue the next runnable family (" +
                      status.next +
                      "). An artifact-specific source or clinical finding must not stop independent families. When only source-incomplete families remain, retain structurally valid private drafts from verified portions without inventing items or scoring; present concrete resolution options."
                    : status.unresolved.length
                      ? "Explain each remaining finding, concrete options and a recommended next step. Retained partial drafts are not complete or clinically approved. Access/capability restrictions remain enforced."
                      : "Required model families remain unfinished.",
                completed: status.completed,
                total: status.total,
                next: status.next,
                runnableOrder: status.runnableOrder,
                unresolved: status.unresolved,
                pendingSaves: status.pendingSaves,
                pending: pending.map((i) => ({
                    id: i.id,
                    stage: i.stage,
                    draftId: i.draft?.id,
                    sha256: i.draft?.sha256,
                    block: i.block,
                })),
                progress: hash(
                    pending.map((i) => [
                        i.id,
                        i.stage,
                        i.draft?.sha256,
                        i.validation?.valid,
                        i.coverage,
                        i.saved,
                        i.readback,
                        i.block,
                    ]),
                ),
            },
        ];
    }
    call(args) {
        if (args.action === "status") return this.status();
        if (!this.intent.author && !(args.action === "resolve" && this.intent.planningRepair))
            throw Object.assign(
                problem(
                    "This turn does not request authoring. Read the existing plan with action=status; retained drafts and progress remain available.",
                ),
                { code: "AUTHORING_NOT_REQUESTED", stage: "tool-call" },
            );
        let plan = this.get();
        if (["define", "extend"].includes(args.action)) {
            if (args.action === "define" && plan)
                throw problem(
                    "The inventory already exists. Read its status; extend it instead of discarding unfinished families.",
                );
            if (!Array.isArray(args.items) || !args.items.length || args.items.length > 24)
                throw problem("Define 1–24 required model artifacts.");
            const sources =
                args.sources ||
                plan?.sources ||
                (!this.conversation.attachments?.length ? [{ requestSha256: hash(this.intent.request) }] : null);
            if (
                !Array.isArray(sources) ||
                !sources.length ||
                sources.length > 10 ||
                sources.some((s) =>
                    s.requestSha256
                        ? s.requestSha256 !== hash(this.intent.request) &&
                          !plan?.sources?.some((old) => old.requestSha256 === s.requestSha256)
                        : !this.conversation.attachments?.some((a) => a.id === s.attachment && a.sha256 === s.sha256),
                )
            )
                throw problem("Pin each source to this conversation's exact attachment ID and SHA-256.");
            const normalizations = [];
            const canonicalId = (id) =>
                typeof id === "string"
                    ? id
                          .normalize("NFKD")
                          .toLowerCase()
                          .replace(/[^a-z0-9]+/g, "-")
                          .replace(/^-+|-+$/g, "")
                    : id;
            const items = args.items.map((supplied, index) => {
                const i = { ...supplied };
                if (typeof i.id === "string" && !slug.test(i.id) && slug.test(canonicalId(i.id))) {
                    normalizations.push({ item: index, field: "id", from: i.id, to: canonicalId(i.id) });
                    i.id = canonicalId(i.id);
                }

                const errors = [];
                if (!slug.test(i.id))
                    errors.push(
                        "id needs a lowercase letter followed by lowercase letters, digits or hyphens, at most 64 characters, e.g. medication-prescription",
                    );
                if (typeof i.name !== "string" || !text(i.name) || i.name.length > 180)
                    errors.push("name needs a non-empty modelling title of at most 180 characters");
                if (
                    typeof i.path !== "string" ||
                    i.path.length > 240 ||
                    !/^[A-Za-z0-9_-][A-Za-z0-9_./-]*$/.test(i.path) ||
                    i.path.split("/").some((part) => !part || part.startsWith(".")) ||
                    i.path.includes("..") ||
                    /^(?:\/|.*\\)|[\x00-\x1f]/.test(i.path) ||
                    !(i.standard === "FHIR" ? /\.(fsh|json)$/i : /\.(oet|adlt|adl|adls|adlf)$/i).test(i.path)
                )
                    errors.push(
                        "path is the OUTPUT artifact filename (.oet/.adl/.adlt, or FHIR .fsh/.json), not the document or table locator; use templates/oet/Medication_prescription.oet inside the selected folder",
                    );
                if (errors.length)
                    throw Object.assign(problem("Authoring item " + (index + 1) + ": " + errors.join("; ")), {
                        code: "AUTHORING_PLAN_INVALID",
                        retryable: true,
                    });
                const folder = this.conversation.folder || "";
                if (folder && !i.path.startsWith(folder + "/")) {
                    const before = i.path;
                    i.path = folder + "/" + i.path;
                    normalizations.push({ item: index, field: "path", from: before, to: i.path });
                }
                requireFolderPath(i.path, folder);
                const organised = artifactPath(i.path, this.conversation.folder || "");
                if (organised !== i.path) {
                    normalizations.push({ item: index, field: "path", from: i.path, to: organised });
                    i.path = organised;
                }
                if (
                    !Array.isArray(i.requirements) ||
                    !i.requirements.length ||
                    i.requirements.length > 40 ||
                    i.requirements.some(
                        (r) =>
                            !slug.test(r.id) ||
                            typeof r.text !== "string" ||
                            !text(r.text) ||
                            r.text.length > 700 ||
                            typeof r.locator !== "string" ||
                            !text(r.locator) ||
                            r.locator.length > 160,
                    ) ||
                    new Set(i.requirements.map((r) => r.id)).size !== i.requirements.length
                )
                    throw problem(
                        "List each required source concept with a unique ID, description and source locator.",
                    );
                return {
                    id: i.id,
                    name: i.name,
                    path: i.path,
                    requirements: i.requirements,
                    coverage: {},
                    terminology: { status: "not-run" },
                };
            });
            const all = [...(plan?.items || []), ...items];
            if (
                all.length > 24 ||
                new Set(all.map((i) => i.id)).size !== all.length ||
                new Set(all.map((i) => i.path)).size !== all.length
            )
                throw problem("Artifact IDs and paths must be distinct across the complete inventory.");
            if (plan && JSON.stringify(sources) !== JSON.stringify(plan.sources))
                throw problem("Source revisions changed. Review them before extending this inventory.");
            plan = {
                ...(plan || {
                    id: randomUUID(),
                    repository: this.conversation.repository,
                    folder: this.conversation.folder || "",
                    sources,
                    deliveryRequired: this.deliveryRequired,
                    createdAt: new Date().toISOString(),
                }),
                items: all,
                normalizations: [...(plan?.normalizations || []), ...normalizations],
            };
            this.put(plan);
            return this.status();
        }
        if (!plan) throw problem("Define the source-pinned inventory first.");
        if (plan.repository !== this.conversation.repository || plan.folder !== (this.conversation.folder || ""))
            throw problem(
                "The selected repository/folder changed. Restore this inventory's destination or review a new scoped inventory.",
            );
        if (args.action === "select") {
            const item = plan.items.find((i) => i.id === args.id);
            if (!item) throw problem("Select an existing inventory item.");
            if (this.isComplete(item) && !(args.revise === true && this.intent.repair))
                throw problem(
                    "This artifact is already verified. Select the next unfinished family; revision requires an explicit repair request.",
                );
            plan.selected = item.id;

            this.put(plan);
            return this.status();
        }
        const item = args.id ? plan.items.find((entry) => entry.id === args.id) : this.selected(plan);
        if (!item) throw problem("Select the inventory item being modelled.");
        if (args.action === "resolve") {
            if (
                !args.id ||
                !item.block ||
                typeof args.reason !== "string" ||
                !text(args.reason) ||
                args.reason.length > 700
            )
                throw problem(
                    "Resolve an exact inventory item ID with a specific source-backed justification. This records a planning resolution, not clinical approval.",
                );
            item.resolvedFindings = [
                ...(item.resolvedFindings || []),
                {
                    ...item.block,
                    resolution: args.reason,
                    resolvedAt: new Date().toISOString(),
                },
            ].slice(-12);
            delete item.block;
            this.put(plan);
            return this.status();
        }
        if (args.action === "bind") {
            const draft = this.checkpoints?.getDraft(args.draftId);
            if (!draft) throw problem("Choose a retained exact draft.");
            if (item.draft?.sha256 !== draft.sha256) {
                item.draft = { id: draft.id, sha256: draft.sha256 };
                delete item.validation;
                item.coverage = {};
                delete item.pendingSave;
                delete item.saved;
                delete item.readback;
                item.paths = [];
            }
        } else if (args.action === "cover") {
            if (!item.draft || !item.validation?.valid || item.validation.sha256 !== item.draft.sha256)
                throw problem("Build or validate this exact draft before mapping its source requirements.");
            if (!Array.isArray(args.coverage) || args.coverage.length > 40)
                throw problem("Provide source requirement IDs and actual model paths.");
            const paths = new Set(item.paths || []);
            for (const mapping of args.coverage) {
                if (
                    !item.requirements.some((r) => r.id === mapping.requirement) ||
                    !Array.isArray(mapping.paths) ||
                    !mapping.paths.length ||
                    mapping.paths.length > 12 ||
                    mapping.paths.some((p) => !paths.has(p))
                )
                    throw problem(
                        "Each requirement must map to paths returned by inspection of this exact model. Inspect the compiled OPT if needed.",
                    );
                item.coverage[mapping.requirement] = mapping.paths;
            }
            if (args.terminology) {
                if (
                    !["checked", "not-required", "unavailable", "not-run"].includes(args.terminology.status) ||
                    typeof args.terminology.reason !== "string" ||
                    args.terminology.reason.length > 700
                )
                    throw problem("Record the actual terminology scope and reason.");
                item.terminology = args.terminology;
            }
        } else if (args.action === "block") {
            if (
                ![
                    "CLINICAL_DECISION_REQUIRED",
                    "ACCESS_REQUIRED",
                    "SOURCE_INCOMPLETE",
                    "CAPABILITY_UNAVAILABLE",
                ].includes(args.code) ||
                typeof args.reason !== "string" ||
                !text(args.reason) ||
                args.reason.length > 700
            )
                throw problem("Record a specific genuine blocker and the required action.");
            if (
                args.resolutionOptions !== undefined &&
                (!Array.isArray(args.resolutionOptions) ||
                    !args.resolutionOptions.length ||
                    args.resolutionOptions.length > 5 ||
                    args.resolutionOptions.some(
                        (option) =>
                            typeof option.label !== "string" ||
                            !text(option.label) ||
                            option.label.length > 120 ||
                            typeof option.action !== "string" ||
                            !text(option.action) ||
                            option.action.length > 700,
                    ))
            )
                throw problem("Provide 1–5 concrete resolution options with a short label and action.");
            if (
                args.recommendation !== undefined &&
                (typeof args.recommendation !== "string" ||
                    !text(args.recommendation) ||
                    args.recommendation.length > 700)
            )
                throw problem("Provide a concise recommended next step.");
            item.block = findingOptions({
                code: args.code,
                reason: args.reason,
                ...(args.resolutionOptions ? { resolutionOptions: args.resolutionOptions } : {}),
                ...(args.recommendation ? { recommendation: args.recommendation } : {}),
            });
        } else throw problem("Unsupported authoring inventory action.");
        this.put(plan);
        return this.status();
    }
    assertBuild(name, args) {
        const plan = this.get();
        if (!this.intent.author) return;
        if (!plan) {
            if (this.intent.bulk)
                throw problem(
                    "Define the complete source-pinned workspace_authoring_plan before building one family of this bulk request.",
                );
            return;
        }
        const item = this.selected(plan);
        if (!item) throw problem("Select the next incomplete workspace_authoring_plan item before building.");
        if (name === "template_build_oet" && text(args.name || args.title) !== text(item.name)) {
            const requested = text(args.name || args.title);
            const withoutStatus = requested
                .replace(/\s*[—–-]\s*(?:(?:incomplete|unapproved|unvalidated)\s+)?(?:private\s+)?draft$/i, "")
                .trim();
            if (
                typeof args.name === "string" &&
                !this.isComplete(item) &&
                withoutStatus !== requested &&
                withoutStatus === text(item.name)
            ) {
                plan.normalizations ||= [];
                plan.normalizations.push({
                    field: "name",
                    from: requested,
                    to: item.name,
                    reason: "A technical draft-status annotation is separate from the registered model identity.",
                });
                args.name = item.name;
                this.put(plan);
                return;
            }
            const matches = plan.items.filter((row) => text(row.name) === text(args.name || args.title));
            const candidate = matches.length === 1 ? matches[0] : null;
            if (
                this.intent.bulk &&
                candidate &&
                !this.isComplete(candidate) &&
                !candidate.block &&
                !this.status().items.find((row) => row.id === candidate.id)?.reviewDeferred &&
                !this.status().items.some((row) => row.block?.scope === "workspace")
            ) {
                plan.normalizations ||= [];
                plan.normalizations.push({
                    field: "selected",
                    from: plan.selected,
                    to: candidate.id,
                    reason: "Exact build name uniquely identifies an unfinished runnable inventory item.",
                });
                plan.selected = candidate.id;
                this.put(plan);
                return;
            }
            throw Object.assign(
                problem(
                    'Build request "' +
                        text(args.name || args.title).slice(0, 200) +
                        '" does not match selected inventory item "' +
                        item.name +
                        '". Select the intended existing item or use its exact name; completed and blocked items are not retargeted automatically.',
                ),
                { code: "AUTHORING_FAMILY_MISMATCH", retryable: true },
            );
        }
    }
    source(args) {
        if (typeof args.content === "string") return args.content;
        if (args.draftId) return this.checkpoints?.getDraft(args.draftId).content;
        return null;
    }
    assertSave(args) {
        const plan = this.get();
        if (!plan || !this.intent.author || !/\.(oet|adlt|adl|adls|adlf)$/i.test(args.path || "")) return;
        const item = this.selected(plan);
        if (!item || item.path !== args.path || args.repository !== plan.repository)
            throw problem("Save the selected inventory artifact at its declared path.");
        const content = this.source(args);
        if (
            !content ||
            hash(content) !== item.draft?.sha256 ||
            item.validation?.sha256 !== item.draft.sha256 ||
            !item.validation.valid
        )
            throw problem(
                "The selected current draft must pass validation before saving. An older invalid retained draft cannot substitute for it.",
            );
        if (!item.requirements.every((r) => item.coverage?.[r.id]?.length))
            throw problem(
                "Map every required source concept to actual model paths before proposing this save. Keep unresolved clinical semantics explicit.",
            );
    }
    observeFailure(name, args, failure) {
        const plan = this.get();
        if (!plan || !this.intent.author) return;
        const item =
            name === "personal_repository_save"
                ? plan.items.find((row) => row.path === args.path && plan.repository === args.repository)
                : this.selected(plan);
        if (!item) return;
        if (name === "personal_repository_save" && ["APPROVAL_EXPIRED", "APPROVAL_DECLINED"].includes(failure.code)) {
            item.pendingSave = {
                code: failure.code,
                reason: failure.message,
                writeAttempted: false,
                draftId: item.draft?.id,
                sha256: item.draft?.sha256,
                runKey: this.runKey,
            };
        } else if (
            ["template_build_oet", "template_compile", "model_inspect"].includes(name) &&
            ["UPSTREAM_RESPONSE_LIMIT", "ENGINE_REPORT_TOO_LARGE", "MCP_RESPONSE_LIMIT"].includes(failure.code)
        ) {
            item.technicalIssue = {
                code: "TECHNICAL_REVIEW_REQUIRED",
                failureCode: failure.code,
                scope: "artifact",
                reason: failure.message,
                resolutionOptions: failure.recovery?.options || [
                    {
                        label: "Keep full draft and continue",
                        action: "Retain exact source and required entries while independent work continues.",
                    },
                    {
                        label: "Review the resource budget",
                        action: "Ask the operator to approve a bounded larger model-report budget; do not change clinical constraints.",
                    },
                    {
                        label: "Review a meaningful model split",
                        action: "Split only after the user confirms the clinical meaning and required coverage remain preserved.",
                    },
                ],
                recommendation:
                    failure.recovery?.recommendation ||
                    "Preserve the complete source; continue safe work and review the exact technical limit.",
            };
        } else return;
        this.put(plan);
    }
    observe(name, args, response) {
        const plan = this.get();
        if (!plan || !this.intent.author || response?.isError || response?.structuredContent?.success === false) return;
        const data = value(response),
            artifact = data.artifact || data,
            item = this.selected(plan);
        if (!item) return;
        let changed = false,
            report = data.native_compile_check || data.report || data;
        if (
            ["archetype_draft", "workspace_draft_save"].includes(name) &&
            (data.content || args.content) &&
            data.identifier &&
            data.draftId &&
            data.sha256 === hash(data.content || args.content)
        ) {
            if (
                !item.localArchetypes?.some(
                    (entry) => entry.identifier === data.identifier && entry.sha256 === data.sha256,
                )
            )
                delete item.localTemplateSha256;
            item.localDraftMode = true;
            item.localArchetypes = [
                {
                    identifier: data.identifier,
                    draftId: data.draftId,
                    sha256: data.sha256,
                    valid: data.valid === true,
                    edition: data.edition,
                },
                ...(item.localArchetypes || []).filter((entry) => entry.identifier !== data.identifier),
            ].slice(0, 31);
            changed = true;
        }
        if (name === "template_build_oet" && typeof data.content === "string") {
            const sha = hash(data.content);
            if (item.draft?.sha256 !== sha) {
                item.coverage = {};
                delete item.pendingSave;
                delete item.saved;
                delete item.readback;
                item.paths = [];
            }
            item.draft = { id: data.draftId || null, sha256: sha };
            if (
                data.localArchetypes?.some((entry) =>
                    item.localArchetypes?.some(
                        (local) => local.identifier === entry.identifier && local.sha256 === entry.sha256,
                    ),
                )
            )
                item.localTemplateSha256 = sha;
            item.derivedHashes = [sha];
            changed = true;
        }
        let source;
        try {
            source = this.source(args);
        } catch {}
        const sourceHash = source ? hash(source) : null;
        if (
            item.draft &&
            (["template_build_oet"].includes(name) ||
                ([
                    "template_compile",
                    "template_validate",
                    "archetype_validate",
                    "model_validate",
                    "model_inspect",
                ].includes(name) &&
                    sourceHash === item.draft.sha256)) &&
            typeof report.valid === "boolean"
        ) {
            const compiledHash = report.output?.content
                ? hash(report.output.content)
                : item.validation?.sha256 === item.draft.sha256
                  ? item.validation.outputSha256
                  : undefined;
            item.validation = {
                ...(compiledHash ? { outputSha256: compiledHash } : {}),
                sha256: item.draft.sha256,
                valid: report.valid,
                scope: report.profile || report.scope || null,
                status: report.status,
            };
            if (report.valid === true && item.validation.sha256 === item.draft.sha256) delete item.technicalIssue;
            item.openFindingCount = (report.findings || []).length;
            item.paths = (report.inspection?.paths || []).map((p) => p.path);
            if (report.output?.content)
                item.derivedHashes = [...new Set([...(item.derivedHashes || []), hash(report.output.content)])];
            changed = true;
        }
        if (
            name === "model_inspect" &&
            (item.derivedHashes?.includes(sourceHash) || item.draft?.sha256 === sourceHash) &&
            report.valid === true
        ) {
            item.paths = (report.inspection?.paths || []).map((p) => p.path);
            changed = true;
        }
        if (
            name === "personal_repository_save" &&
            data.saved === true &&
            args.path === item.path &&
            args.repository === plan.repository &&
            data.sha256 === item.draft?.sha256
        ) {
            delete item.pendingSave;
            item.saved = { repository: args.repository, path: args.path, sha256: data.sha256, revision: data.commit };
            delete item.readback;
            changed = true;
        }
        if (
            name === "personal_repository_verify" &&
            data.verified === true &&
            data.currentBranchVerified === true &&
            args.repository === plan.repository &&
            this.conversation.repository === plan.repository &&
            (this.conversation.folder || "") === plan.folder &&
            data.repository === plan.repository &&
            data.path === args.path &&
            /^[a-f0-9]{40,64}$/.test(data.ref || "")
        ) {
            for (const row of plan.items)
                if (
                    !row.saved &&
                    (!row.pendingSave || row.pendingSave.code === "APPROVAL_EXPIRED") &&
                    row.path === args.path &&
                    row.draft?.sha256 === data.sha256 &&
                    row.validation?.valid === true &&
                    row.validation.sha256 === row.draft.sha256 &&
                    row.requirements.every((r) => row.coverage?.[r.id]?.length) &&
                    (row.standard === "FHIR" ||
                        (data.manifest &&
                            data.generatedOutputsVerified === true &&
                            row.validation.outputSha256 &&
                            data.files?.some(
                                (file) => file.kind === "opt" && file.sha256 === row.validation.outputSha256,
                            )))
                ) {
                    row.saved = {
                        repository: plan.repository,
                        path: row.path,
                        sha256: data.sha256,
                        revision: data.ref,
                        origin: "verified_existing_package",
                        writePerformed: false,
                    };
                    row.readback = {
                        sha256: data.sha256,
                        revision: data.ref,
                        packageVerified: true,
                        fileCount: data.fileCount,
                    };
                    delete row.pendingSave;
                    changed = true;
                }
        }
        if (
            ["personal_repository_get", "personal_repository_verify"].includes(name) &&
            artifact.exists !== false &&
            (name !== "personal_repository_verify" || artifact.verified === true)
        ) {
            for (const row of plan.items)
                if (
                    row.saved &&
                    args.path === row.path &&
                    args.repository === row.saved.repository &&
                    artifact.sha256 === row.saved.sha256 &&
                    artifact.ref === row.saved.revision
                ) {
                    row.readback = {
                        ...row.readback,
                        sha256: artifact.sha256,
                        revision: artifact.ref,
                        ...(name === "personal_repository_verify"
                            ? { packageVerified: true, fileCount: artifact.fileCount }
                            : {}),
                    };
                    changed = true;
                }
        }
        if (changed) this.put(plan);
    }
}
