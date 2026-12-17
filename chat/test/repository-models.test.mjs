import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PersonalConnections } from "../src/personal-connections.mjs";
import { RepositoryModels } from "../src/repository-models.mjs";
import { WorkspaceTools } from "../src/workspace-tools.mjs";

test("warm model packages reuse encrypted immutable archetypes but recheck upstream access", async (t) => {
    const { models, connections, args, state } = fixture(t);
    const first = await models.package(args);
    const before = state.requests.length;
    const warm = new RepositoryModels(connections, "alice");
    assert.deepEqual(await warm.package({ ...args, ref }), first);
    assert.equal(state.requests.length - before, 1, "only authorization/head is fetched on a warm read");
    assert(warm.cacheHits >= 3);
    connections.request = async () => ({ status: 403, text: "{}" });
    await assert.rejects(new RepositoryModels(connections, "alice").package({ ...args, ref }));
});

const hash = (text) => createHash("sha256").update(text).digest("hex");
const gitHash = (text) =>
    createHash("sha1")
        .update("blob " + Buffer.byteLength(text) + "\0" + text)
        .digest("hex");
const ref = "a".repeat(40),
    path = "AKI/templates/oet/aki.oet";
function fixture(t, kind = "github") {
    const directory = mkdtempSync(join(tmpdir(), "repository-models-"));
    t.after(() => rmSync(directory, { recursive: true, force: true }));
    const identifier = "openEHR-EHR-COMPOSITION.encounter.v1";
    const adlPath = "archetypes/" + identifier + ".adl";
    const manifest = {
        schema: "openehr-template-package/1",
        template: { path: "templates/oet/aki.oet", sha256: hash("<template/>") },
        archetypes: [{ identifier, path: adlPath, sha256: hash("exact archetype") }],
    };
    const state = {
        files: {
            [path]: "<template/>",
            ["AKI/" + adlPath]: "exact archetype",
            "AKI/data/json/template-packages/aki.oet.json": JSON.stringify(manifest),
        },
        ref,
        requests: [],
        interrupted: 0,
        truncated: false,
        missingManifest: false,
    };
    const reply = (data, status = 200) => ({ status, text: JSON.stringify(data) });
    const config = { dataDir: directory, providerEncryptionKey: "ab".repeat(32) };
    const connections = new PersonalConnections(config, {
        request: async (url, options) => {
            assert.equal(options.method, undefined, "model inspection must never write");
            assert.equal(options.token, "private-token");
            const target = new URL(url);
            state.requests.push(target);
            if (target.pathname.includes("/git/ref/") || target.pathname.includes("/repository/branches/"))
                return reply({ object: { sha: state.ref }, commit: { id: state.ref } });
            if (target.pathname.endsWith("/commits")) return reply([{ sha: ref, id: ref }]);
            const tree = Object.keys(state.files).map((path) => ({
                path,
                type: "blob",
                sha: gitHash(state.files[path]),
                id: "b".repeat(40),
            }));
            if (target.pathname.includes("/git/trees/")) {
                assert(target.pathname.includes(ref));
                return reply({ tree, truncated: state.truncated });
            }
            if (target.pathname.includes("/git/blobs/")) {
                assert.equal(options.accept, "application/vnd.github.raw+json");
                if (state.interrupted > 0) {
                    state.interrupted--;
                    throw Object.assign(new Error("Interrupted read"), { status: 503 });
                }
                const content = Object.values(state.files).find(
                    (value) => gitHash(value) === target.pathname.split("/").at(-1),
                );
                return { status: 200, text: state.corruptBlob ? "corrupted" : content };
            }
            assert.equal(target.searchParams.get("ref"), ref, "every file and page must use the listed commit");
            if (target.pathname.endsWith("/repository/tree")) {
                const page = Number(target.searchParams.get("page"));
                return reply(tree.slice((page - 1) * 100, page * 100));
            }
            const name = decodeURIComponent(
                target.pathname.split(kind === "github" ? "/contents/" : "/repository/files/")[1],
            );
            if (state.interrupted > 0) {
                state.interrupted--;
                throw Object.assign(new Error("Interrupted read"), { status: 503 });
            }
            const content = state.files[name];
            return content === undefined
                ? reply({}, 404)
                : reply({
                      type: "file",
                      encoding: "base64",
                      content: Buffer.from(content).toString("base64"),
                      sha: "b".repeat(40),
                      last_commit_id: "b".repeat(40),
                  });
        },
    });
    const repo = connections.add("alice", {
        kind,
        url: "https://" + (kind === "github" ? "github.com" : "gitlab.com") + "/alice/models",
        branch: "main",
        label: "My models",
        token: "private-token",
    }).connection;
    const models = new RepositoryModels(connections, "alice", AbortSignal.timeout(10000));
    const args = { repository: repo.id, path, ref };
    return { models, state, args, manifest, connections, identifier, config };
}

for (const kind of ["github", "gitlab"])
    test(kind + " AQL listing finds templates beyond 100 archetypes and pins all package reads", async (t) => {
        const { models, state, args } = fixture(t, kind);
        state.files = {
            ...Object.fromEntries(
                Array.from({ length: 220 }, (_, i) => ["library/archetypes/model" + i + ".adl", "ADL"]),
            ),
            ...state.files,
        };
        const listed = await models.list({ repository: args.repository });
        assert.equal(listed.items[0].path, path);
        assert.equal(listed.ref, ref);
        assert.equal(listed.items.length, 222);
        state.ref = "c".repeat(40); // Branch moves between listing and inspection.
        state.interrupted = 1;
        const loaded = await models.package(args);
        assert.equal(loaded.ref, ref);
        assert.equal(loaded.dependencySource, "verified_manifest");
        assert.equal(loaded.dependencies.length, 1);
        assert.equal(loaded.dependencies[0].content, "exact archetype");
        assert(!JSON.stringify(loaded).includes("private-token"));
    });

test("repository AQL refuses stale templates, altered or missing dependencies and malicious manifest paths", async (t) => {
    for (const failure of ["template", "hash", "missing", "traversal", "duplicate", "json"]) {
        const { models, state, args, manifest } = fixture(t);
        if (failure === "template") state.files[path] = "changed template";
        if (failure === "hash") state.files["AKI/" + manifest.archetypes[0].path] = "changed archetype";
        if (failure === "missing") delete state.files["AKI/" + manifest.archetypes[0].path];
        if (failure === "traversal") manifest.archetypes[0].path = "archetypes/../../other.adl";
        if (failure === "duplicate") manifest.archetypes.push(manifest.archetypes[0]);
        state.files["AKI/data/json/template-packages/aki.oet.json"] =
            failure === "json" ? "{" : JSON.stringify(manifest);
        await assert.rejects(models.package(args), /package|archetype|traversal|manifest/i);
    }
});

test("legacy templates load only their project's archetypes; OPTs need no dependencies", async (t) => {
    const { models, state, args } = fixture(t);
    delete state.files["AKI/data/json/template-packages/aki.oet.json"];
    state.files["Other/archetypes/elsewhere.adl"] = "unrelated";
    state.files["AKI/templates/opt/aki.opt"] = "compiled";
    const loaded = await models.package(args);
    assert.equal(loaded.dependencySource, "project_folder");
    assert.equal(loaded.dependencies.length, 1);
    assert.deepEqual((await models.package({ ...args, path: "AKI/templates/opt/aki.opt" })).dependencies, []);
});

test("AQL source reads enforce ownership, immutable refs, complete listings and bounded dependencies", async (t) => {
    const { models, state, args, connections, manifest } = fixture(t);
    await assert.rejects(new RepositoryModels(connections, "bob").package(args), /not found/i);
    await assert.rejects(models.get({ ...args, ref: "main" }), /exact revision/);
    state.truncated = true;
    await assert.rejects(models.list(args), /too large/);
    state.truncated = false;
    models.trees.clear();
    manifest.archetypes = Array.from({ length: 65 }, (_, i) => ({
        ...manifest.archetypes[0],
        identifier: "openEHR-EHR-CLUSTER.fixture.v" + i,
        path: "archetypes/fixture" + i + ".adl",
    }));
    state.files["AKI/data/json/template-packages/aki.oet.json"] = JSON.stringify(manifest);
    await assert.rejects(models.package(args), /64/);
});

test("raw model downloads must match the Git blob hash", async (t) => {
    const { models, state, args } = fixture(t);
    state.corruptBlob = true;
    await assert.rejects(models.package(args), /did not match its Git revision/);
});

test("assistant inspects, generates and validates using compiled exact repository bytes without exposing archetype contents", async (t) => {
    const { models, args, identifier, connections } = fixture(t);
    const calls = [];
    const mcp = {
        tools: async () => [],
        call: async (name, input) => {
            calls.push(name);
            let result;
            if (name === "template_compile") {
                assert.equal(input.content, "<template/>");
                assert.deepEqual(input.dependencies, [{ identifier, content: "exact archetype" }]);
                result = { valid: true, output: { format: "opt14_xml", content: "compiled exact OPT" } };
            } else {
                assert.equal(
                    input.content,
                    name === "aql_validate" ? "SELECT m FROM COMPOSITION m" : "compiled exact OPT",
                );
                if (name === "model_inspect")
                    result = {
                        valid: true,
                        identifier: "AKI",
                        inspection: {
                            paths: Array.from({ length: 120 }, (_, i) => ({ path: "/field" + i, rm_type: "DV_TEXT" })),
                        },
                    };
                if (name === "model_generate_aql") {
                    assert.deepEqual(input.paths, ["/field1"]);
                    result = {
                        query: "SELECT m/field1 FROM COMPOSITION m",
                        source_sha256: hash("compiled exact OPT"),
                        validation: { valid: true },
                        inspection: { large: true },
                    };
                }
                if (name === "aql_validate") {
                    assert.equal(input.templates[0].content, "compiled exact OPT");
                    assert.match(input.templates[0].identifier, /^[A-Za-z0-9][A-Za-z0-9_.:-]{1,299}$/);
                    result = { valid: false, status: "FAIL" };
                }
            }
            return { structuredContent: { success: true, result } };
        },
    };
    const workspace = new WorkspaceTools(
        mcp,
        connections,
        null,
        "alice",
        { id: "chat" },
        AbortSignal.timeout(10000),
        false,
    );
    const tools = await workspace.tools();
    assert(tools.some((tool) => tool.name === "personal_repository_aql"));
    const inspected = (await workspace.call("personal_repository_aql", { ...args, action: "inspect" }))
        .structuredContent;
    assert.equal(inspected.paths.length, 100);
    assert.equal(inspected.nextOffset, 100);
    assert(!JSON.stringify(inspected).includes("exact archetype"));
    const next = await models.aql({ ...args, action: "inspect", offset: 100 }, mcp);
    assert.equal(next.paths.length, 20);
    await assert.rejects(models.aql({ ...args, ref: undefined, action: "generate" }, mcp), /exact commit/);
    const generated = await models.aql({ ...args, action: "generate", paths: ["/field1"] }, mcp);
    assert.equal(generated.validation.valid, true);
    assert.equal(generated.source_sha256, hash("<template/>"));
    assert.equal(generated.model_sha256, hash("compiled exact OPT"));
    assert.equal(generated.inspection, undefined);
    const checked = await models.aql({ ...args, action: "validate", query: "SELECT m FROM COMPOSITION m" }, mcp);
    assert.equal(checked.validation.valid, false);
    assert(calls.includes("aql_validate"));
});

test("current repository sources include exact specialisation ancestors from the same commit", async (t) => {
    const { models, args, state, identifier } = fixture(t);
    const parent = "openEHR-EHR-COMPOSITION.report.v1";
    state.files["AKI/archetypes/" + identifier + ".adl"] =
        "archetype (adl_version=1.4)\n" + identifier + "\nspecialise\n" + parent + "\nconcept\n[at0000.1]\n";
    state.files["AKI/archetypes/" + parent + ".adl"] = "exact designer edited parent";
    const sources = await models.currentArchetypes(args.repository, "AKI", [identifier]);
    assert.equal(sources.size, 2);
    assert.equal(sources.get(parent).content, "exact designer edited parent");
    assert.equal(sources.get(parent).ref, ref);
});

test("current sources reuse one canonical archetype across project folders", async (t) => {
    const { models, args, state, identifier } = fixture(t);
    const original = "AKI/archetypes/" + identifier + ".adl";
    const canonical = "Library/archetypes/" + identifier + ".adl";
    state.files[canonical] = state.files[original];
    delete state.files[original];
    const sources = await models.currentArchetypes(args.repository, "Schizophrenia", [identifier]);
    assert.equal(sources.get(identifier).path, canonical);
    assert.equal(sources.get(identifier).content, "exact archetype");
});

test("duplicate identifiers across projects report every source instead of choosing one", async (t) => {
    const { models, args, state, identifier } = fixture(t);
    const duplicate = "Schizophrenia/archetypes/" + identifier + ".adl";
    state.files[duplicate] = "another revision";
    await assert.rejects(
        models.currentArchetypes(args.repository, "AKI", [identifier]),
        (error) =>
            error.status === 409 &&
            error.message.includes(duplicate) &&
            error.message.includes("AKI/archetypes/") &&
            error.message.includes("Designer"),
    );
});

test("standalone archetype identity checks preserve ADL2 extensions and reject copies across formats", async (t) => {
    const { models, args, state } = fixture(t);
    const identifier = "openEHR-EHR-COMPOSITION.shared.v1.0.0";
    const content = "archetype (adl_version=2.0.6)\n" + identifier + "\n";
    for (const suffix of [".adl", ".adls", ".adlf"])
        await models.assertUniqueArchetypePath(
            args.repository,
            "Other/archetypes/" + identifier + suffix,
            content,
            ref,
        );
    state.files["Library/archetypes/" + identifier + ".adls"] = content;
    models.trees.clear();
    models.cache.get = () => null;
    await assert.rejects(
        models.assertUniqueArchetypePath(args.repository, "Other/archetypes/" + identifier + ".adl", content, ref),
        /already exists at Library/,
    );
});

test("saved authoring findings survive package reload and successful technical inspection", async (t) => {
    const { models, state, args, manifest } = fixture(t);
    manifest.authoring = {
        clinicalApproval: true,
        unresolved: [
            {
                itemId: "scale",
                code: "SOURCE_INCOMPLETE",
                reason: "Synthetic definition missing.",
                resolutionOptions: [{ label: "Verify source", action: "Use the intended published edition." }],
            },
        ],
    };
    state.files["AKI/data/json/template-packages/aki.oet.json"] = JSON.stringify(manifest);
    const loaded = await models.package(args);
    assert.equal(loaded.authoringFindings.complete, false);
    assert.equal(loaded.authoringFindings.clinicalApproval, false);
    const inspected = await models.aql(
        { ...args, action: "inspect" },
        {
            call: async (name) => ({
                structuredContent:
                    name === "template_compile"
                        ? { valid: true, output: { content: "<template/>", format: "opt14_xml" } }
                        : { valid: true, inspection: { paths: [] }, findings: [] },
            }),
        },
    );
    assert.equal(inspected.valid, true);
    assert.equal(inspected.designCompliance, "OPEN_FINDINGS");
    assert.equal(inspected.authoringFindings.clinicalApproval, false);
    assert.equal(inspected.authoringFindings.unresolved[0].resolutionOptions.length, 1);
});

test("large generated blobs remain hash verified and cannot bypass tighter source limits through cache", async (t) => {
    const { models, connections, state, args } = fixture(t);
    const content = "x".repeat(3 * 1048576);
    state.files["AKI/templates/opt/large.opt"] = content;
    const repo = connections.get("alice", args.repository);
    const id = gitHash(content);
    assert.equal(await models.readBlob(repo, id, 8 * 1048576), content);
    await assert.rejects(models.readBlob(repo, id), /large|budget/i);
    state.corruptBlob = true;
    const changed = "y" + content;
    state.files["AKI/templates/opt/changed.opt"] = changed;
    await assert.rejects(models.readBlob(repo, gitHash(changed), 8 * 1048576), /hash|changed|integrity|revision/i);
});

test("package verification returns exact source-free receipts for declared outputs and dependencies", async (t) => {
    const { models, state, args, manifest } = fixture(t);
    manifest.generated = [
        { kind: "opt", path: "templates/opt/aki.opt", sha256: hash("compiled OPT") },
        { kind: "web_template", path: "data/json/web-templates/aki.webtemplate.json", sha256: hash('{"tree":{}}') },
    ];
    state.files["AKI/templates/opt/aki.opt"] = "compiled OPT";
    state.files["AKI/data/json/web-templates/aki.webtemplate.json"] = '{"tree":{}}';
    state.files["AKI/data/json/template-packages/aki.oet.json"] = JSON.stringify(manifest);
    const result = await models.verify({ ...args, expectedSha256: hash("<template/>") });
    assert.equal(result.verified, true);
    assert.equal(result.generatedOutputsVerified, true);
    assert.equal(result.fileCount, 5);
    assert.equal(result.ref, ref);
    assert.equal(result.sha256, hash("<template/>"));
    assert.equal(result.validationPerformed, false);
    assert.equal(result.clinicalApproval, false);
    assert.equal(result.files.find((f) => f.kind === "opt").sha256, hash("compiled OPT"));
    assert.doesNotMatch(JSON.stringify(result), /exact archetype|compiled OPT|private-token|<template/);
});
test("verification rejects corrupt exports, unsafe declarations, wrong source hashes and revoked access", async (t) => {
    for (const mode of ["corrupt", "missing", "path", "expected", "revoked"]) {
        const { models, state, args, manifest, connections } = fixture(t);
        manifest.generated = [
            {
                kind: "opt",
                path: mode === "path" ? "../patient.json" : "templates/opt/aki.opt",
                sha256: hash("expected"),
            },
        ];
        state.files["AKI/data/json/template-packages/aki.oet.json"] = JSON.stringify(manifest);
        if (mode !== "missing") state.files["AKI/templates/opt/aki.opt"] = mode === "corrupt" ? "changed" : "expected";
        if (mode === "revoked") connections.request = async () => ({ status: 403, text: "{}" });
        await assert.rejects(
            models.verify({ ...args, ...(mode === "expected" ? { expectedSha256: "f".repeat(64) } : {}) }),
        );
    }
});
test("readback metadata precedes large content and repeated immutable reads offer bounded metadata", async (t) => {
    const { models, state, args, connections } = fixture(t);
    state.files[path] = "x".repeat(1048576);
    const first = await models.get(args);
    assert.match(JSON.stringify(first).slice(0, 1200), new RegExp(first.sha256));
    const workspace = new WorkspaceTools(
        { tools: async () => [] },
        connections,
        null,
        "alice",
        { id: "readback" },
        AbortSignal.timeout(10000),
        false,
    );
    const tools = await workspace.tools();
    assert(tools.some((t) => t.name === "personal_repository_verify"));
    assert.equal((await workspace.call("personal_repository_get", args)).structuredContent.content.length, 1048576);
    const again = (await workspace.call("personal_repository_get", args)).structuredContent;
    assert.equal(again.content, undefined);
    assert.equal(again.sha256, first.sha256);
    assert.equal(again.contentOmitted, true);
    assert.equal(
        (await workspace.call("personal_repository_get", { ...args, includeContent: true })).structuredContent.content
            .length,
        1048576,
    );
    await assert.rejects(
        workspace.call("personal_repository_get", { ...args, includeContent: "false" }),
        /true or false/,
    );
    connections.request = async () => ({ status: 403, text: "{}" });
    await assert.rejects(workspace.call("personal_repository_get", args));
});

test("compiled package verification checks its declared OPT hash and reuses receipts only after access recheck", async (t) => {
    const { state, args, manifest, connections } = fixture(t);
    manifest.schema = "openehr-template-package/2";
    manifest.archetypes[0].git_blob = {
        sha1: gitHash("exact archetype"),
        sha256: createHash("sha256").update("blob 15\0exact archetype").digest("hex"),
    };
    manifest.generated = [{ kind: "opt", path: "templates/opt/aki.opt", sha256: hash("compiled") }];
    manifest.compilation = { outputSha256: hash("compiled") };
    state.files["AKI/templates/opt/aki.opt"] = "compiled";
    state.files["AKI/data/json/template-packages/aki.oet.json"] = JSON.stringify(manifest);
    const workspace = new WorkspaceTools(
        { tools: async () => [] },
        connections,
        null,
        "alice",
        { id: "verify" },
        AbortSignal.timeout(10000),
        false,
    );
    await workspace.tools();
    const request = { ...args, expectedSha256: hash("<template/>") };
    const first = (await workspace.call("personal_repository_verify", request)).structuredContent;
    assert.equal(first.verified, true);
    assert.equal(first.generatedOutputsVerified, true);
    assert.match(JSON.stringify(first).slice(0, 1000), /"fileCount":4/);
    const second = (await workspace.call("personal_repository_verify", request)).structuredContent;
    assert.equal(second.reused, true);
    assert.equal(second.sha256, first.sha256);
    connections.request = async () => ({ status: 403, text: "{}" });
    await assert.rejects(workspace.call("personal_repository_verify", request));
});

test("legacy manifests keep missing output declarations explicit", async (t) => {
    const { models, args } = fixture(t);
    const result = await models.verify(args);
    assert.equal(result.verified, true);
    assert.equal(result.generatedOutputsVerified, false);
    assert.equal(result.validationPerformed, false);
    assert.match(result.limitation, /does not declare/);
});

test("current-branch verification pins the head and never reuses a moving branch receipt", async (t) => {
    const { state, args, connections } = fixture(t);
    const workspace = new WorkspaceTools(
        { tools: async () => [] },
        connections,
        null,
        "alice",
        { id: "current" },
        AbortSignal.timeout(10000),
        false,
    );
    await workspace.tools();
    const current = { repository: args.repository, path: args.path };
    const first = (await workspace.call("personal_repository_verify", current)).structuredContent;
    assert.equal(first.currentBranchVerified, true);
    assert.equal(first.branchHead, ref);
    const before = state.requests.length;
    const second = (await workspace.call("personal_repository_verify", current)).structuredContent;
    assert.equal(second.reused, undefined);
    assert(state.requests.length > before, "current access and head must be checked again");
    state.ref = "c".repeat(40);
    const historical = (await workspace.call("personal_repository_verify", { ...current, ref })).structuredContent;
    assert.equal(historical.currentBranchVerified, false);
    assert.equal(historical.branchHead, state.ref);
});
