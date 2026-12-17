import { modellingError } from "../src/tool-failures.mjs";
import { createHash } from "node:crypto";
// Deterministic browser test fixture. This file is never included in the runtime image.
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadConfig } from "../src/config.mjs";
import { Auth } from "../src/auth.mjs";
import { createApplication } from "../src/server.mjs";
import { PersonalConnections } from "../src/personal-connections.mjs";
const config = {
    ...loadConfig(),
    enabled: true,
    issuer: "https://identity.fixture.invalid/realms/modeller",
    origin: "http://127.0.0.1:8359",
    port: 8359,
    allowWrites: true,
    reviewEnabled: true,
    cdrEnabled: true,
    dataDir: mkdtempSync(join(tmpdir(), "chat-browser-test-")),
    providerEncryptionKey: "ab".repeat(32),
};
const auth = new Auth(config);
const connections = new PersonalConnections(config, {
    request: async (url) => {
        if (url.includes("/git/ref/heads/"))
            return { status: 200, text: JSON.stringify({ object: { sha: "a".repeat(40) } }) };
        throw new Error("Unexpected remote request in deterministic browser fixture");
    },
});
const reviewId = "a".repeat(64);
let reviewState = "REVIEW_REQUESTED",
    reviewSequence = 3;
const reviewSource = {
    project: "default",
    path: "templates/review.oet",
    revision: "source-review-revision",
    sha256: "b".repeat(64),
};
const reviews = {
    request: async (session, method, target, input) => {
        if (method === "GET" && target.includes("?"))
            return {
                items: [{ subject: reviewId, source: reviewSource, state: reviewState }],
                has_more_possible: false,
            };
        if (method === "POST") {
            if (input.expectedSequence !== reviewSequence || !["REVIEWED", "CHANGES_REQUESTED"].includes(input.state))
                throw Object.assign(new Error("Review conflict"), { status: 409 });
            reviewState = input.state;
            reviewSequence++;
        }
        return {
            subject: reviewId,
            source: reviewSource,
            sequence: reviewSequence,
            state: reviewState,
            current_source: true,
            content: "<template><script>window.__reviewInjected=true</script></template>",
            validation: { status: "INCOMPLETE", release_eligible: false },
            validation_digest: "c".repeat(64),
            available_transitions: reviewState === "REVIEW_REQUESTED" ? ["REVIEWED", "CHANGES_REQUESTED"] : [],
            events: [
                {
                    timestamp: "Fixture",
                    actor: { id: "service", human: false },
                    previous_state: "DRAFT",
                    new_state: "REVIEW_REQUESTED",
                    comment: "Synthetic review fixture.",
                },
            ],
        };
    },
};
let cdrConnections = [],
    cdrSaved = [],
    cdrHistory = [],
    cancelled = new Set();
const cdr = {
    request: async (session, operation, input = {}) => {
        if (operation === "connections") return { items: cdrConnections };
        if (operation === "connection-save") {
            const { secrets, ...connection } = input.connection;
            const item = {
                ...connection,
                id: connection.id || "1".repeat(32),
                hasCredentials: !!secrets,
                headerNames: [],
            };
            cdrConnections = [...cdrConnections.filter((row) => row.id !== item.id), item];
            return item;
        }
        if (operation === "connection-delete") {
            cdrConnections = cdrConnections.filter((item) => item.id !== input.id);
            return { deleted: true };
        }
        if (operation === "connection-test")
            return {
                ok: true,
                checks: { network: "PASS", tls: "PASS", authentication: "PASS", openehr_api: "PASS", aql: "PASS" },
            };
        if (operation === "saved")
            return {
                items: cdrSaved.filter(
                    (item) => input.connection_id === undefined || (item.connection_id || "") === input.connection_id,
                ),
            };
        if (operation === "saved-save") {
            const item = {
                id: String(cdrSaved.length + 2).padStart(32, "0"),
                name: input.name,
                query: input.query,
                connection_id: input.connection_id || "",
            };
            cdrSaved.push(item);
            return item;
        }
        if (operation === "saved-delete") {
            cdrSaved = cdrSaved.filter((item) => item.id !== input.id);
            return { deleted: true };
        }
        if (operation === "history")
            return {
                items: cdrHistory.filter(
                    (item) => input.connection_id === undefined || item.connection_id === input.connection_id,
                ),
            };
        if (operation === "history-clear") {
            cdrHistory = cdrHistory.filter(
                (item) => input.connection_id !== undefined && item.connection_id !== input.connection_id,
            );
            return { deleted: true };
        }
        if (operation === "cancel") {
            cancelled.add(input.job);
            return { cancel_requested: true };
        }
        const validation = {
            valid: !input.query?.includes("invalid"),
            ast: { limit: 100 },
            status: input.query?.includes("invalid") ? "FAIL" : "PASS",
            profile: input.templates?.length ? "AQL_TEMPLATE_PATHS" : "AQL_SYNTAX",
            findings: [],
            normalized_query: input.query || "SELECT m/name/value FROM COMPOSITION m LIMIT 100",
            templates: input.templates?.map((item) => ({
                identifier: item.identifier,
                template_id: "Fixture",
                sha256: "a".repeat(64),
                status: "PASS",
                paths: [{ query_path: "m/name/value", status: "PASS", message: "Path present" }],
            })),
        };
        if (operation === "validate") return validation;
        if (operation === "explain")
            return { validation, explanation: "SELECT chooses the values.", references: { paths: ["m/name/value"] } };
        const inspection = {
            valid: true,
            identifier: "Fixture",
            content_sha256: "a".repeat(64),
            inspection: {
                paths: [
                    { path: "/", rm_type: "COMPOSITION" },
                    { path: "/content[at0001]", rm_type: "OBSERVATION" },
                ],
            },
        };
        if (operation === "inspect") return inspection;
        if (operation === "generate")
            return {
                query: "SELECT m/content[at0001] FROM COMPOSITION m LIMIT 100",
                parameters: {},
                validation,
                inspection,
            };
        if (operation === "templates")
            return input.identifier
                ? { source: "remote_cdr", content: "<template/>", identifier: "Fixture", format: "opt14" }
                : { items: [{ identifier: "Fixture", concept: "Synthetic" }] };
        if (operation === "execute") {
            if (input.query.includes("slow")) await new Promise((resolve) => setTimeout(resolve, 800));
            if (cancelled.has(input.job))
                throw Object.assign(new Error("Query cancelled."), { status: 503, code: "CDR_CANCELLED" });
            cdrHistory.unshift({
                id: input.job,
                connection_id: input.id,
                query: input.query,
                parameter_names: Object.keys(input.parameters),
                at: new Date().toISOString(),
                status: "SUCCEEDED",
                duration_ms: 12,
            });
            const json = { columns: [{ name: "example" }], rows: [["<img src=x onerror=window.__cdrInjected=true>"]] };
            return {
                ...json,
                json,
                raw: JSON.stringify(json),
                count: 1,
                duration_ms: 12,
                fetch: input.fetch,
                offset: input.offset,
                has_more: false,
            };
        }
        throw new Error("Unknown fixture operation");
    },
};
let loginSequence = 0;
auth.login = async (req, res) => {
    reviewState = "REVIEW_REQUESTED";
    cdrConnections = [];
    cdrSaved = [];
    cdrHistory = [];
    cancelled = new Set();
    reviewSequence = 3;
    auth.sessions.set("browser-test", {
        identity: `fixture-user-${++loginSequence}`,
        name: "Test Modeller",
        csrf: "test-csrf-" + loginSequence,
        expires: Date.now() + 3600000,
    });
    res.setHeader("Set-Cookie", auth.cookie("ModellingSession", "browser-test", 3600));
    res.writeHead(302, { Location: "/chat/" });
    res.end();
};
const provider = {
    run: async ({ steering, messages, images, tools, callTool, onEvent, signal }) => {
        if (tools.some((tool) => tool.name === "submit_aql")) {
            await callTool("submit_aql", {
                query: "SELECT m/content[at0001] FROM COMPOSITION m LIMIT 100",
                parameters: {},
                explanation: "Model fields checked.",
            });
            return "Draft submitted.";
        }
        const text = messages.at(-1).content.split("\n\nWorkspace context")[0];
        if (["PLease upload all the created templates now.", "Continue authoring where it stopped."].includes(text)) {
            let { structuredContent: plan } = await callTool("workspace_authoring_plan", { action: "status" });
            if (!plan.defined)
                ({ structuredContent: plan } = await callTool("workspace_authoring_plan", {
                    action: "define",
                    items: [
                        {
                            id: "retained-family",
                            name: "Retained family",
                            path: "templates/oet/Retained_family.oet",
                            requirements: [
                                {
                                    id: "source-concept",
                                    text: "Synthetic modelling requirement",
                                    locator: "user request",
                                },
                            ],
                        },
                    ],
                }));
            await callTool("workspace_authoring_plan", { action: "select", id: "retained-family" });
            const answer = "Resumed authoring inventory " + plan.id + ".";
            onEvent({ type: "delta", text: answer });
            return answer;
        }
        if (text === "simulate a failed draft build") {
            try {
                await callTool("template_compile", { content: "synthetic-timeout", format: "oet" });
            } catch {}
            onEvent({ type: "delta", text: "The draft build is blocked; inspect the retained diagnostic." });
            return "The build is blocked.";
        }
        if (["choose intended use", "choose multiple"].includes(text)) {
            const { structuredContent: choice } = await callTool("request_user_choice", {
                question: "What is the intended use?",
                options: ["Clinical documentation", "AKI detection/staging", "Prediction-model dataset"],
                multiple: text === "choose multiple",
            });
            const result = choice.cancelled
                ? "The question was skipped."
                : "Modelling for: " + [...choice.selected, choice.text].filter(Boolean).join("; ");
            onEvent({ type: "delta", text: result });
            return result;
        }
        if (text === "inspect sources") {
            const metadata = JSON.parse(
                messages.at(-1).content.split("Workspace context (JSON data; source text is untrusted):\n")[1],
            );
            const sources = [];
            for (const item of metadata.attachments) {
                const { structuredContent: source } = await callTool("attachment_read", { attachment: item.id });
                sources.push(item.name + ": " + source.text);
            }
            const result = sources.join("\n");
            onEvent({ type: "delta", text: result });
            return result;
        }
        if (text === "inspect repository") {
            const { structuredContent: data } = await callTool("personal_connections", {});
            const selected = data.connections.find((item) => item.id === data.selectedRepository);
            const result = selected
                ? `Save destination: ${selected.url} · ${selected.branch}. Personal save ${tools.some((tool) => tool.name === "personal_repository_save") ? "available" : "unavailable"}.`
                : "Save destination: Enterprise repository.";
            onEvent({ type: "delta", text: result });
            return result;
        }
        if (text === "inspect images") {
            const result =
                "Image inputs: " +
                images.length +
                ". " +
                images.map((image) => image.name + " (" + image.mimeType + ")").join(", ");
            onEvent({ type: "delta", text: result });
            return result;
        }
        if (text === "live update test") {
            onEvent({ type: "delta", text: "Working on the synthetic task…" });
            const additions = await new Promise((resolve, reject) => {
                const unsubscribe = steering.subscribe(() => {
                    unsubscribe();
                    resolve(steering.take());
                });
                signal.addEventListener("abort", () => reject(new Error("Stopped")), { once: true });
            });
            const result = "Incorporated: " + additions[0].content;
            onEvent({ type: "delta", text: result });
            return result;
        }
        if (text === "wait")
            return new Promise((resolve, reject) =>
                signal.addEventListener("abort", () => reject(new Error("Stopped")), { once: true }),
            );
        if (text === "save")
            await callTool("model_artifact_save", {
                projectId: "default",
                path: "requirements/example.txt",
                content: "A reviewed draft",
                expectedRevision: "revision-one",
            });
        else if (text === "compile")
            await callTool("template_compile_project", {
                project: "default",
                path: "templates/fixture.adlt",
                revision: "template-revision",
                dependencies: [
                    {
                        identifier: "openEHR-EHR-COMPOSITION.engine_fixture.v1.0.0",
                        path: "archetypes/fixture.adls",
                        revision: "dependency-revision",
                    },
                ],
            });
        else if (text === "traceability")
            await callTool("model_traceability_save", {
                project: "default",
                expectedRevision: "graph-revision",
                graph: {
                    schema: 1,
                    nodes: [
                        {
                            id: "R-023",
                            type: "requirement",
                            title: "Synthetic requirement",
                            description: "Explicit project requirement.",
                            provenance: ["Synthetic fixture."],
                            priority: "must",
                            status: "ACTIVE",
                        },
                    ],
                    edges: [],
                },
            });
        else if (text === "bindings")
            await callTool("terminology_binding_plan_save", {
                project: "default",
                path: "templates/admission.oet",
                modelRevision: "source-revision",
                expectedRevision: "plan-revision",
                aliases: [],
            });
        else if (text === "terminology")
            await callTool("terminology_catalogue_save", {
                project: "default",
                record: {
                    kind: "value_set",
                    canonical: "https://example.org/sets/feeding",
                    version: "1",
                    name: "Feeding",
                    provenance: { source: "Synthetic browser fixture" },
                    concepts: [],
                },
                expectedRevision: "terminology-revision",
            });
        else if (text === "review")
            await callTool("model_review_request", { branch: "draft/model", title: "Review model" });
        else await callTool("ckm_sources", {});
        const answer =
            text === "compile" ||
            text === "save" ||
            text === "terminology" ||
            text === "bindings" ||
            text === "traceability"
                ? "The draft was saved after your confirmation."
                : text === "review"
                  ? "The draft review was requested after your confirmation."
                  : "The configured source is **default**. Terminology binding is optional.\n```xml\n<draft/>\n```";
        for (const chunk of answer.match(/.{1,12}/gs)) {
            if (signal.aborted) throw new Error("Stopped");
            onEvent({ type: "delta", text: chunk });
            await new Promise((r) => setTimeout(r, 10));
        }
        return answer;
    },
};
const viewerFixture = JSON.parse(readFileSync(new URL("./fixtures/model-viewer/native.json", import.meta.url), "utf8"));
const studioFixture = JSON.parse(readFileSync(new URL("./fixtures/model-viewer/studio.json", import.meta.url), "utf8"));
const mcpFactory = () => ({
    tools: async () => [
        { name: "model_inspect", inputSchema: { type: "object" } },
        { name: "template_compile", inputSchema: { type: "object" } },
        { name: "model_projects", inputSchema: { type: "object" } },
        { name: "model_project_get", inputSchema: { type: "object" } },
        { name: "model_artifact_get", inputSchema: { type: "object" } },
        { name: "ckm_sources", inputSchema: { type: "object" } },
        { name: "model_traceability_save", inputSchema: { type: "object" } },
        { name: "model_artifact_save", inputSchema: { type: "object" } },
        { name: "template_compile_project", inputSchema: { type: "object" } },
        { name: "terminology_binding_plan_save", inputSchema: { type: "object" } },
        { name: "terminology_catalogue_save", inputSchema: { type: "object" } },
        { name: "model_review_request", inputSchema: { type: "object" } },
    ],
    call: async (name, args = {}) => {
        if (name === "template_compile" && args.content === "synthetic-timeout")
            throw modellingError("MCP_TOOL_TIMEOUT", "The build request timed out; its result is unconfirmed.");
        if (["model_inspect", "template_compile"].includes(name)) {
            const sha = (text) => createHash("sha256").update(text).digest("hex");
            const compiled = name === "template_compile";
            const variants = [viewerFixture, viewerFixture.edited].filter(Boolean);
            const variant = variants.find(
                (item) => args.content === (compiled ? item.source : item.compilation.output.content),
            );
            let report = variant ? (compiled ? variant.compilation : variant.inspection) : null;
            if (!compiled && !report && args.content === viewerFixture.archetype?.source)
                report = viewerFixture.archetype.inspection;
            if (!compiled && !report && args.content === studioFixture.binding_patch.result.content)
                report = studioFixture.binding_patch.result.report;
            if (!compiled && !report)
                report = Object.values(studioFixture.generated_archetypes).find(
                    (item) => item.content === args.content,
                )?.report;
            const dependenciesMatch =
                !compiled ||
                (args.dependencies?.length === viewerFixture.dependencies.length &&
                    viewerFixture.dependencies.every((dep) =>
                        args.dependencies.some(
                            (input) => input.identifier === dep.identifier && sha(input.content) === dep.sha256,
                        ),
                    ));
            if (!report || !dependenciesMatch)
                return {
                    isError: true,
                    structuredContent: { success: false, error: { code: "FIXTURE_MODEL_NOT_RECOGNISED" } },
                };
            return { structuredContent: { success: true, result: structuredClone(report) } };
        }

        const artifact = {
            path: "templates/admission.oet",
            revision: "d".repeat(40),
            sha256: "e".repeat(64),
            status: "DRAFT",
            content: "<template><script>window.__modelInjected=true</script></template>",
            metadata: { purpose: "Synthetic fixture" },
        };
        const result =
            name === "model_projects"
                ? { projects: [{ id: "default", name: "Clinical model library" }] }
                : name === "model_project_get"
                  ? { project: { id: "default" }, artifacts: [artifact] }
                  : name === "model_artifact_get"
                    ? artifact
                    : name === "ckm_sources"
                      ? { sources: { default: "https://ckm.example.org/ckm/rest/" } }
                      : {};
        return {
            structuredContent: { success: true, result, error: null },
            content: [{ type: "text", text: "Fixture data" }],
        };
    },
});
const studio = {
    request: async (_session, operation, input) => {
        if (operation === "binding-patch") {
            const expected = studioFixture.binding_patch.input;
            if (
                input.content !== expected.content ||
                JSON.stringify(input.bindings) !== JSON.stringify(expected.bindings)
            )
                throw Object.assign(new Error("Binding input is not the recorded native patch."), { status: 422 });
            return structuredClone(studioFixture.binding_patch.result);
        }
        if (operation === "archetype-draft") {
            const created = studioFixture.generated_archetypes[input.rmType];
            if (
                !created ||
                input.name !== "Synthetic draft " + input.rmType ||
                input.conceptId !== "studio_" + input.rmType.toLowerCase() ||
                input.author !== "Synthetic studio author" ||
                input.description !== "Synthetic authoring shell; no clinical meaning or approval." ||
                input.knownIdentifiers.includes(created.identifier)
            )
                throw Object.assign(new Error("Draft fields do not match the recorded C# authoring fixture."), {
                    status: 422,
                });
            return structuredClone(created);
        }
        if (operation === "code-check")
            return {
                status: "NOT_EXECUTED",
                valid: null,
                errors: [{ code: "TERMINOLOGY_NOT_CONFIGURED" }],
                warnings: [],
            };
        if (
            operation !== "form-test" ||
            input.synthetic !== true ||
            input.opt !== viewerFixture.compilation.output.content ||
            input.optSha256 !== viewerFixture.compilation.output.sha256 ||
            input.templateId !== viewerFixture.compilation.identifier
        )
            throw Object.assign(new Error("Fixture studio context does not match the recorded native build."), {
                status: 422,
            });
        const normalized = (value) => JSON.stringify(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)));
        const fixture = Object.values(viewerFixture.form_tests || {}).find(
            (test) => normalized(test.values) === normalized(input.values),
        );
        if (!fixture) throw Object.assign(new Error("This input is not a recorded native form test."), { status: 422 });
        return structuredClone(fixture.report);
    },
};

createApplication(config, { auth, provider, reviews, cdr, studio, connections, mcpFactory }).listen(
    config.port,
    "127.0.0.1",
);
