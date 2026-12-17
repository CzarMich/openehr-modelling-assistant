import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { once } from "node:events";
import { generateKeyPairSync, sign } from "node:crypto";
import * as oidc from "openid-client";
import { loadConfig } from "../src/config.mjs";
import { Auth, equal } from "../src/auth.mjs";
import { Store } from "../src/store.mjs";
import { createApplication } from "../src/server.mjs";
import { McpClient } from "../src/mcp.mjs";
import { executionContext } from "../src/tool-context.mjs";

async function fixture(t, { provider, mcp, reviews, cdr, reviewOnly = false } = {}) {
    const directory = mkdtempSync(join(tmpdir(), "modelling-chat-"));
    const config = { ...loadConfig(), enabled: true, dataDir: directory, allowWrites: true, maxConcurrentTurns: 3 };
    if (reviewOnly) {
        config.enabled = false;
        config.reviewEnabled = true;
    }
    if (cdr) config.cdrEnabled = true;
    const auth = new Auth(config),
        store = new Store(directory);
    auth.sessions.set("alice", {
        identity: "issuer\nalice",
        name: "Alice",
        csrf: "alice-csrf",
        expires: Date.now() + 60000,
    });
    auth.sessions.set("bob", { identity: "issuer\nbob", name: "Bob", csrf: "bob-csrf", expires: Date.now() + 60000 });
    const tools = [
        { name: "ckm_sources", inputSchema: { type: "object" } },
        { name: "model_artifact_save", inputSchema: { type: "object" } },
    ];
    const calls = [];
    const service = mcp || {
        tools: async () => tools,
        call: async (name, args) => {
            calls.push({ name, args });
            return { content: [{ type: "text", text: "Real fixture result" }] };
        },
    };
    const defaultProvider = {
        run: async ({ onEvent, callTool }) => {
            await callTool("ckm_sources", {});
            onEvent({ type: "delta", text: "Grounded response" });
            return "Grounded response";
        },
    };
    const server = createApplication(config, {
        auth,
        store,
        provider: provider || defaultProvider,
        mcpFactory: () => service,
        ...(reviews ? { reviews } : {}),
        ...(cdr ? { cdr } : {}),
    });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const origin = "http://127.0.0.1:" + server.address().port;
    // The production configuration is immutable; this test owns its explicitly injected configuration.
    config.origin = origin;
    t.after(async () => {
        server.closeAllConnections();
        await new Promise((resolve) => server.close(resolve));
        rmSync(directory, { recursive: true, force: true });
    });
    async function request(path, { user = "alice", method = "GET", data, csrf = true, originHeader = origin } = {}) {
        return fetch(origin + path, {
            method,
            headers: {
                ...(user ? { Cookie: "ModellingSession=" + user } : {}),
                ...(method === "GET"
                    ? {}
                    : {
                          "Content-Type": "application/json",
                          Origin: originHeader,
                          ...(csrf ? { "X-CSRF-Token": user + "-csrf" } : {}),
                      }),
            },
            body: data === undefined ? undefined : JSON.stringify(data),
        });
    }
    return { request, store, auth, config, calls, origin };
}

test("Copilot connection and tool test require identity and CSRF, and a plain success claim cannot pass", async (t) => {
    const starts = [],
        runs = [];
    let invoke = true;
    const provider = {
        status: () => [{ id: "copilot", name: "Copilot Studio", connected: true }],
        assertConnected(identity, name) {
            assert.equal(name, "copilot");
            assert.equal(identity, "issuer\nalice");
        },
        copilot: {
            start: async (identity, settings) => {
                starts.push({ identity, settings });
                return { verificationUrl: "https://microsoft.com/devicelogin", userCode: "TEST-CODE" };
            },
        },
        run: async (options) => {
            runs.push(options);
            assert.equal(options.provider, "copilot");
            assert.deepEqual(
                options.tools.map((tool) => tool.name),
                ["workspace_connection_check"],
            );
            if (invoke) await options.callTool("workspace_connection_check", {});
            return "Successfully connected";
        },
        disconnect() {},
    };
    const f = await fixture(t, { provider });
    const settings = { tenantId: "tenant", clientId: "app", environmentId: "environment", schemaName: "agent" };
    const path = "/chat/api/providers/copilot";
    for (const endpoint of [path, path + "/test"]) {
        assert.equal((await f.request(endpoint, { user: null, method: "POST", data: {} })).status, 401);
        assert.equal((await f.request(endpoint, { csrf: false, method: "POST", data: {} })).status, 403);
    }
    assert.equal(
        (await f.request(path, { method: "POST", data: { ...settings, secret: "must-not-be-accepted" } })).status,
        400,
    );
    assert.equal((await f.request(path, { method: "POST", data: settings })).status, 200);
    assert.deepEqual(starts, [{ identity: "issuer\nalice", settings }]);
    const verified = await f.request(path + "/test", { method: "POST", data: {} });
    assert.equal(verified.status, 200);
    assert.equal((await verified.json()).verified, true);
    invoke = false;
    assert.equal((await f.request(path + "/test", { method: "POST", data: {} })).status, 409);
    assert.equal(f.calls.length, 0, "Connection checks must never reach enterprise MCP");
    const chat = await (
        await f.request("/chat/api/conversations", { method: "POST", data: { provider: "copilot" } })
    ).json();
    assert.equal(chat.provider, "copilot");
});

test("AQL drafting requires the browser identity and CSRF and never forwards query or result fields", async (t) => {
    let providerCalls = 0;
    const operations = [];
    const f = await fixture(t, {
        provider: {
            run: async ({ identity, messages, callTool }) => {
                providerCalls++;
                assert.equal(identity, "issuer\nalice");
                assert(!JSON.stringify(messages).includes("synthetic-private-canary"));
                await callTool("submit_aql", {
                    query: "SELECT m/name/value FROM COMPOSITION m LIMIT 100",
                    parameters: {},
                    explanation: "Checked model.",
                });
            },
        },
        cdr: {
            request: async (session, operation) => {
                assert.equal(session.identity, "issuer\nalice");
                operations.push(operation);
                if (operation === "inspect")
                    return {
                        valid: true,
                        identifier: "Synthetic",
                        inspection: { paths: [{ path: "/", rm_type: "COMPOSITION" }] },
                    };
                assert.equal(operation, "validate");
                return { valid: true, ast: { limit: 100 } };
            },
        },
    });
    const data = {
        provider: "codex",
        intent: "Return a model name",
        model: { content: "synthetic OPT", format: "opt14" },
        paths: [],
    };
    const path = "/chat/api/aql-draft";
    assert.equal((await f.request(path, { user: null, method: "POST", data })).status, 401);
    assert.equal((await f.request(path, { method: "POST", data, csrf: false })).status, 403);
    assert.equal(
        (await f.request(path, { method: "POST", data: { ...data, results: "synthetic-private-canary" } })).status,
        400,
    );
    assert.equal(providerCalls, 0);
    assert.deepEqual(operations, []);
    const response = await f.request(path, { method: "POST", data });
    assert.equal(response.status, 200);
    assert.equal((await response.json()).executed, false);
    assert.equal(providerCalls, 1);
    assert.deepEqual(operations, ["inspect", "validate"]);
    assert.equal(f.store.list("issuer\nalice").length, 0, "drafting never creates a conversation");
});

test("configuration refuses non-TLS public origins, embedded credentials, missing OIDC and invalid limits", () => {
    assert.throws(() => loadConfig({ CHAT_PUBLIC_URL: "http://example.org" }));
    assert.throws(() => loadConfig({ CHAT_PUBLIC_URL: "https://user:password@example.org" }));
    assert.throws(() => loadConfig({ CHAT_ENABLED: "true" }));
    assert.throws(() => loadConfig({ CHAT_TURN_TIMEOUT_SECONDS: "invalid" }));
    assert.equal(
        loadConfig({
            CHAT_ENABLED: "true",
            CHAT_PROVIDER_ENCRYPTION_KEY: "cd".repeat(32),
            CHAT_LOCAL_IDENTITY_ENABLED: "true",
            CHAT_LOCAL_IDENTITY_ENCRYPTION_KEY: "ab".repeat(32),
            CHAT_PUBLIC_URL: "https://models.example",
        }).identityEnabled,
        true,
    );
    assert.throws(
        () =>
            loadConfig({
                CHAT_ENABLED: "true",
                CHAT_LOCAL_IDENTITY_ENABLED: "true",
                CHAT_PUBLIC_URL: "https://models.example",
            }),
        /encryption key/,
    );
    assert.throws(
        () =>
            loadConfig({
                CHAT_ENABLED: "true",
                CHAT_LOCAL_IDENTITY_ENABLED: "true",
                CHAT_LOCAL_IDENTITY_ENCRYPTION_KEY: "ab".repeat(32),
                CHAT_OIDC_CLIENT_ID: "partial",
            }),
        /OIDC/,
    );
    assert.equal(loadConfig().enabled, false);
    assert.equal(equal("a", "é"), false);
});

test("disabled browser workspace explains review-only OIDC configuration", async (t) => {
    const f = await fixture(t);
    f.config.enabled = false;
    f.config.reviewEnabled = false;
    const response = await f.request("/chat/auth/login", { user: null });
    assert.equal(response.status, 503);
    const result = await response.json();
    assert.match(result.error, /CHAT_REVIEW_ENABLED=true/);
    assert.match(result.error, /CHAT_ENABLED and a model-provider account are only needed for conversational chat/);
});

test("authentication, same-origin CSRF and response redaction", async (t) => {
    const f = await fixture(t);
    assert.equal((await f.request("/chat/api/conversations", { user: null })).status, 401);
    assert.equal((await f.request("/chat/api/conversations", { method: "POST", csrf: false })).status, 403);
    assert.equal(
        (await f.request("/chat/api/conversations", { method: "POST", originHeader: "https://evil.example" })).status,
        403,
    );
    const session = await (await f.request("/chat/api/session")).json();
    assert.equal(session.user.name, "Alice");
    assert.match(session.user.id, /^[a-f0-9]{64}$/);
    assert.deepEqual(Object.keys(session.user).sort(), ["id", "name"]);
    const other = await (await f.request("/chat/api/session", { user: "bob" })).json();
    assert.notEqual(session.user.id, other.user.id);
    assert.equal((await (await f.request("/chat/api/session")).json()).user.id, session.user.id);
    assert.equal(session.csrf, "alice-csrf");
    assert.equal(JSON.stringify(session).includes("issuer"), false);
    assert.equal(JSON.stringify(session).includes("mcpKey"), false);
    const expired = f.auth.sessions.get("alice");
    expired.expires = 0;
    assert.equal((await f.request("/chat/api/conversations")).status, 401);
});

test("review-only API requires session, same-origin CSRF and closed decision input before signing", async (t) => {
    const calls = [];
    const f = await fixture(t, {
        reviewOnly: true,
        reviews: {
            request: async (...args) => {
                calls.push(args);
                return { state: "REVIEWED" };
            },
        },
    });
    const target = "/chat/api/reviews/" + "a".repeat(64) + "/transitions";
    const data = { state: "REVIEWED", expectedSequence: 3, comment: "Reviewed exact source." };
    assert.equal((await f.request(target, { method: "POST", data, user: null })).status, 401);
    assert.equal((await f.request(target, { method: "POST", data, csrf: false })).status, 403);
    assert.equal((await f.request(target, { method: "POST", data, originHeader: "https://evil.example" })).status, 403);
    assert.equal((await f.request(target, { method: "POST", data: { ...data, human: true } })).status, 400);
    assert.equal(calls.length, 0);
    assert.equal((await f.request(target, { method: "POST", data })).status, 200);
    assert.equal(calls.length, 1);
    assert.equal(calls[0][0].identity, "issuer\nalice");
    assert.deepEqual(calls[0][3], data);
    assert.equal((await f.request("/chat/api/conversations")).status, 503);
    assert.equal((await (await f.request("/chat/api/session")).json()).reviewEnabled, true);
});

test("conversation IDs do not authorize another user to read, write, delete, stop or approve", async (t) => {
    const f = await fixture(t),
        created = await (await f.request("/chat/api/conversations", { method: "POST" })).json();
    const base = "/chat/api/conversations/" + created.id;
    for (const [path, method, data] of [
        [base, "GET"],
        [base, "DELETE"],
        [base + "/messages", "POST", { content: "read it" }],
        [base + "/stop", "POST"],
        [base + "/approval", "POST", { id: "x", approved: true }],
    ]) {
        assert.equal((await f.request(path, { user: "bob", method, data })).status, 404);
    }
    assert.deepEqual((await (await f.request("/chat/api/conversations", { user: "bob" })).json()).conversations, []);
    assert.throws(() => f.store.get("issuer\nalice", "../../etc/passwd"));
});

test("actual tool execution streams an answer and persists it for the owning user", async (t) => {
    const f = await fixture(t),
        created = await (await f.request("/chat/api/conversations", { method: "POST" })).json();
    const response = await f.request("/chat/api/conversations/" + created.id + "/messages", {
        method: "POST",
        data: { content: "Which CKMs are configured?" },
    });
    const text = await response.text();
    assert.match(text, /Grounded response/);
    assert.match(text, /"type":"done"/);
    assert.equal(f.calls[0].name, "ckm_sources");
    const saved = await (await f.request("/chat/api/conversations/" + created.id)).json();
    assert.equal(saved.messages.length, 2);
    assert.equal(saved.messages[1].tools[0].status, "completed");
    const second = await f.request("/chat/api/conversations/" + created.id + "/messages", {
        method: "POST",
        data: { content: "Continue", identity: "bob" },
    });
    assert.equal(second.status, 400);
});

test("independent HTTP tasks exclude generator context and history tools and persist lifecycle metadata", async (t) => {
    const seen = [];
    const f = await fixture(t, {
        provider: {
            run: async ({ messages, tools, callTool }) => {
                seen.push({ messages, tools });
                if (seen.length === 2)
                    await assert.rejects(callTool("workspace_task_read", { id: "previous" }), /unavailable/);
                return "generator-private-canary";
            },
        },
    });
    const chat = await (await f.request("/chat/api/conversations", { method: "POST" })).json();
    const base = "/chat/api/conversations/" + chat.id;
    for (const data of [
        { content: "Create a template" },
        { content: "Review the template", sessionMode: "independent" },
    ]) {
        const response = await f.request(base + "/messages", { method: "POST", data });
        assert.match(await response.text(), /"type":"done"/);
    }
    assert.equal(seen[1].messages.length, 1);
    assert.doesNotMatch(
        JSON.stringify(seen[1]),
        /generator-private-canary|workspace_checkpoint_read|workspace_task_history/,
    );
    const saved = await (await f.request(base)).json();
    assert.equal(saved.execution.generation, 2);
    assert.equal(saved.execution.rotationReason, "independent_validation");
    assert.equal(saved.execution.usage.historyMessages, 0);
    assert.equal(
        (await f.request(base + "/messages", { method: "POST", data: { content: "next", sessionMode: "invalid" } }))
            .status,
        400,
    );
});

test("generated draft tools survive deleting a conversation and remain private in another project chat", async (t) => {
    let draftId;
    const f = await fixture(t, {
        provider: {
            run: async ({ callTool }) => {
                const saved = await callTool("workspace_draft_save", {
                    name: "fixture.adl",
                    content: "synthetic draft bytes",
                });
                draftId = saved.structuredContent.draftId;
                assert.equal(saved.structuredContent.savedToRepository, false);
                await callTool("workspace_task_handoff", {
                    result: "Draft retained",
                    unresolvedIssues: ["Requires deterministic validation"],
                });
                return "Private draft retained.";
            },
        },
    });
    f.config.providerEncryptionKey = "ab".repeat(32);
    const project = f.store.saveProject("issuer\nalice", "Long-lived project");
    const create = async () =>
        (await f.request("/chat/api/conversations", { method: "POST", data: { project: project.id } })).json();
    const first = await create();
    const response = await f.request("/chat/api/conversations/" + first.id + "/messages", {
        method: "POST",
        data: { content: "Create an archetype draft" },
    });
    assert.match(await response.text(), /"type":"done"/);
    await f.request("/chat/api/conversations/" + first.id, { method: "DELETE" });
    const second = await create();
    const base = "/chat/api/conversations/" + second.id;
    const state = await (await f.request(base)).json();
    assert.equal(state.recovery.drafts[0].id, draftId);
    assert.equal(await (await f.request(base + "/drafts/" + draftId)).text(), "synthetic draft bytes");
    assert.equal((await f.request(base + "/drafts/" + draftId, { user: "bob" })).status, 404);
    assert.equal(f.calls.length, 0);
});

test("discovered tool writes bind confirmation to the user, conversation, call and exact arguments", async (t) => {
    const args = { projectId: "default", path: "archetypes/example.adl", content: "draft", expectedRevision: "abc" };
    const f = await fixture(t, {
        provider: {
            run: async (options) => {
                const { callTool, onEvent } = executionContext({}, options);
                const schema = await callTool("workspace_tools", { name: "model_artifact_save" });
                assert.equal(schema.name, "model_artifact_save");
                await callTool("workspace_call", { name: "model_artifact_save", argumentsJson: JSON.stringify(args) });
                onEvent({ type: "delta", text: "Saved after confirmation" });
                return "Saved after confirmation";
            },
        },
    });
    const created = await (await f.request("/chat/api/conversations", { method: "POST" })).json();
    const base = "/chat/api/conversations/" + created.id;
    const response = await f.request(base + "/messages", { method: "POST", data: { content: "Save draft" } });
    const reader = response.body.getReader();
    let buffer = "",
        approval;
    while (!approval) {
        const next = await reader.read();
        assert.equal(next.done, false);
        buffer += new TextDecoder().decode(next.value);
        for (const line of buffer.split("\n"))
            if (line.startsWith("data: ")) {
                try {
                    const e = JSON.parse(line.slice(6));
                    if (e.type === "approval") approval = e;
                } catch {}
            }
    }
    assert.equal(f.calls.length, 0);
    assert.deepEqual(approval.arguments, args);
    assert.equal(
        (
            await f.request(base + "/approval", {
                method: "POST",
                user: "bob",
                data: { id: approval.id, approved: true },
            })
        ).status,
        404,
    );
    assert.equal(
        (await f.request(base + "/approval", { method: "POST", data: { id: "forged", approved: true } })).status,
        409,
    );
    assert.equal(
        (await f.request(base + "/approval", { method: "POST", data: { id: approval.id, approved: true } })).status,
        200,
    );
    while (!(await reader.read()).done) {}
    assert.deepEqual(f.calls, [{ name: "model_artifact_save", args }]);
    assert.equal(
        (await f.request(base + "/approval", { method: "POST", data: { id: approval.id, approved: true } })).status,
        409,
    );
});

test("declined changes never reach the repository", async (t) => {
    const f = await fixture(t, {
        provider: {
            run: async ({ callTool }) => {
                await callTool("model_artifact_save", { content: "unapproved" });
                return "";
            },
        },
    });
    const created = await (await f.request("/chat/api/conversations", { method: "POST" })).json(),
        base = "/chat/api/conversations/" + created.id;
    const response = await f.request(base + "/messages", { method: "POST", data: { content: "Draft" } }),
        reader = response.body.getReader();
    let buffer = "",
        approval;
    while (!approval) {
        const { value } = await reader.read();
        buffer += new TextDecoder().decode(value);
        for (const line of buffer.split("\n"))
            if (line.startsWith("data: ")) {
                try {
                    const e = JSON.parse(line.slice(6));
                    if (e.type === "approval") approval = e;
                } catch {}
            }
    }
    assert.ok(Date.parse(approval.expiresAt) - Date.now() > 14 * 60 * 1000);
    await f.request(base + "/approval", { method: "POST", data: { id: approval.id, approved: false } });
    while (!(await reader.read()).done) {}
    assert.equal(f.calls.length, 0);
    const saved = await (await f.request(base)).json();
    const failure = saved.messages.at(-1).tools.at(-1).failure;
    assert.equal(failure.code, "APPROVAL_DECLINED");
    assert.equal(failure.outcome, "rejected");
    assert.match(failure.message, /No repository write was attempted/);
});

test("stop aborts a running response and concurrent turns do not race", async (t) => {
    const f = await fixture(t, {
        provider: {
            run: async ({ signal }) =>
                new Promise((resolve, reject) =>
                    signal.addEventListener("abort", () => reject(new Error("Stopped")), { once: true }),
                ),
        },
    });
    const created = await (await f.request("/chat/api/conversations", { method: "POST" })).json(),
        base = "/chat/api/conversations/" + created.id;
    const response = await f.request(base + "/messages", { method: "POST", data: { content: "Run" } });
    assert.equal((await f.request(base + "/messages", { method: "POST", data: { content: "Race" } })).status, 409);
    assert.equal((await f.request(base, { method: "DELETE" })).status, 409);
    await f.request(base + "/stop", { method: "POST" });
    assert.match(await response.text(), /Response stopped/);
});

test("MCP tool filtering fails closed for new or disabled write tools", async () => {
    const client = new McpClient({ ...loadConfig(), allowWrites: false }, new AbortController().signal);
    client.rpc = async (method) =>
        method === "tools/list"
            ? {
                  tools: [
                      { name: "ckm_sources" },
                      { name: "model_artifact_save" },
                      { name: "template_compile_project" },
                      { name: "model_artifact_import" },
                      { name: "delete_all_models" },
                  ],
              }
            : { protocolVersion: "2025-03-26" };
    assert.deepEqual(
        (await client.tools()).map((t) => t.name),
        ["ckm_sources"],
    );
    await assert.rejects(() => client.call("model_artifact_save", {}));
    await assert.rejects(() => client.call("delete_all_models", {}));
    await assert.rejects(() => client.call("template_compile_project", {}));
    await assert.rejects(() => client.call("model_artifact_import", {}));
});

function oidcFixture(claimOverride = {}, badSignature = false) {
    const keys = generateKeyPairSync("rsa", { modulusLength: 2048 });
    const jwk = keys.publicKey.export({ format: "jwk" });
    jwk.kid = "test-key";
    jwk.alg = "RS256";
    jwk.use = "sig";
    const issuer = "https://identity.example/realm";
    const metadata = {
        issuer,
        authorization_endpoint: issuer + "/auth",
        token_endpoint: issuer + "/token",
        jwks_uri: issuer + "/keys",
    };
    const config = new oidc.Configuration(metadata, "browser", "client-secret");
    oidc.enableNonRepudiationChecks(config);
    config[oidc.customFetch] = async (url, options) => {
        if (String(url).endsWith("/keys"))
            return new Response(JSON.stringify({ keys: [jwk] }), { headers: { "Content-Type": "application/json" } });
        assert.equal(new URLSearchParams(options.body).get("code_verifier"), "test-verifier");
        const enc = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
        const claims = {
            iss: issuer,
            sub: "user-a",
            aud: "browser",
            iat: Math.floor(Date.now() / 1000),
            exp: Math.floor(Date.now() / 1000) + 600,
            nonce: "test-nonce",
            name: "Test User",
            ...claimOverride,
        };
        const value = enc({ alg: "RS256", kid: "test-key" }) + "." + enc(claims);
        const key = badSignature ? generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey : keys.privateKey;
        const jwt = value + "." + sign("RSA-SHA256", Buffer.from(value), key).toString("base64url");
        return new Response(
            JSON.stringify({ access_token: "test-access", token_type: "Bearer", expires_in: 600, id_token: jwt }),
            { headers: { "Content-Type": "application/json" } },
        );
    };
    const auth = new Auth({
        ...loadConfig(),
        origin: "https://chat.example",
        secure: true,
        issuer,
        clientId: "browser",
    });
    auth.client = async () => config;
    auth.transactions.set("transaction", {
        state: "test-state",
        nonce: "test-nonce",
        verifier: "test-verifier",
        expires: Date.now() + 60000,
    });
    const req = {
        headers: { cookie: "__Host-ModellingLogin=transaction" },
        url: "/chat/auth/callback?code=test-code&state=test-state&iss=" + encodeURIComponent(issuer),
    };
    const headers = {},
        res = {
            setHeader: (k, v) => (headers[k] = v),
            writeHead: (status, h) => {
                res.status = status;
                Object.assign(headers, h);
            },
            end: () => {},
        };
    return { auth, req, res, headers };
}

test("OIDC verifies signed identity and issues only secure opaque cookies", async () => {
    const f = oidcFixture();
    await f.auth.callback(f.req, f.res);
    assert.equal(f.res.status, 302);
    assert.equal(f.auth.sessions.size, 1);
    assert.match(f.headers["Set-Cookie"][0], /HttpOnly; SameSite=Lax; Max-Age=1800; Secure/);
    assert.equal(JSON.stringify(f.headers).includes("test-access"), false);
    await assert.rejects(() => f.auth.callback(f.req, f.res));
});
for (const [name, claims, bad] of [
    ["nonce", { nonce: "wrong" }],
    ["issuer", { iss: "https://evil.example" }],
    ["audience", { aud: "other" }],
    ["expiry", { exp: 1 }],
    ["signature", {}, true],
]) {
    test("OIDC rejects wrong " + name, async () => {
        const f = oidcFixture(claims, bad);
        await assert.rejects(() => f.auth.callback(f.req, f.res));
        assert.equal(f.auth.sessions.size, 0);
        assert.equal(f.auth.transactions.size, 0);
    });
}
test("OIDC rejects forged state and unapproved groups", async () => {
    const f = oidcFixture();
    f.req.url = f.req.url.replace("test-state", "forged");
    await assert.rejects(() => f.auth.callback(f.req, f.res));
    assert.equal(f.auth.sessions.size, 0);
    const g = oidcFixture({ groups: ["outsiders"] });
    g.auth.config.allowedGroups = ["modellers"];
    await assert.rejects(() => g.auth.callback(g.req, g.res));
    assert.equal(g.auth.sessions.size, 0);
});

test("retention removes stale conversations even when their owners do not return", async (t) => {
    const { utimesSync } = await import("node:fs");
    const f = await fixture(t);
    const old = f.store.create("inactive-user"),
        recent = f.store.create("active-user");
    const expired = new Date(Date.now() - 31 * 86400000);
    utimesSync(f.store.path("inactive-user", old.id), expired, expired);
    f.store.prune();
    assert.throws(() => f.store.get("inactive-user", old.id));
    assert.equal(f.store.get("active-user", recent.id).id, recent.id);
});

test("review identity retains signed OIDC subject, tenant, roles and bounded project scopes", async () => {
    const f = oidcFixture({
        roles: ["modelling-reviewer"],
        organisation: "hospital-a",
        project_scopes: ["project:alpha:read"],
    });
    f.auth.config.reviewEnabled = true;
    f.auth.config.reviewTenantClaim = "organisation";
    await f.auth.callback(f.req, f.res);
    const saved = [...f.auth.sessions.values()][0].reviewIdentity;
    assert.deepEqual(saved.roles, ["modelling-reviewer"]);
    assert.deepEqual(saved.projectScopes, ["project:alpha:read"]);
    assert.equal(saved.tenant, "hospital-a");
    assert.equal(saved.issuer, "https://identity.example/realm");
    assert.equal(typeof saved.subject, "string");
    assert.equal(typeof saved.started, "number");
    assert.equal(JSON.stringify(f.headers).includes("modelling-reviewer"), false);
});

test("malformed project scopes cannot establish an interactive review identity", async () => {
    const f = oidcFixture({ project_scopes: ["project:*:read"] });
    f.auth.config.reviewEnabled = true;
    await assert.rejects(() => f.auth.callback(f.req, f.res));
    assert.equal(f.auth.sessions.size, 0);
});

test("malformed review roles cannot establish an interactive approval identity", async () => {
    const f = oidcFixture({ roles: "modelling-approver" });
    f.auth.config.reviewEnabled = true;
    await assert.rejects(() => f.auth.callback(f.req, f.res));
    assert.equal(f.auth.sessions.size, 0);
});

test("model browsing requires the shared session and cannot mutate repository data", async (t) => {
    const f = await fixture(t);
    assert.equal((await f.request("/chat/api/models/projects", { user: null })).status, 401);
    assert.equal((await f.request("/chat/api/models/projects", { method: "POST", data: {} })).status, 403);
    assert.equal((await f.request("/chat/api/models/artifact?project=default&path=../secret")).status, 400);
    assert.equal(f.calls.length, 0);
});

test("concurrent model reads are bounded and capacity is recovered after errors", async (t) => {
    let release;
    const gate = new Promise((resolve) => (release = resolve));
    const f = await fixture(t, {
        mcp: {
            tools: async () => {
                await gate;
                return [];
            },
            call: async () => {
                throw new Error("Should not run");
            },
        },
    });
    const first = f.request("/chat/api/models/projects"),
        second = f.request("/chat/api/models/projects");
    await new Promise((resolve) => setTimeout(resolve, 30));
    assert.equal((await f.request("/chat/api/models/projects")).status, 429);
    release();
    await Promise.all([first, second]);
    assert.equal((await f.request("/chat/api/models/projects")).status, 503);
});

test("JSON scalar and array request bodies return client errors", async (t) => {
    const f = await fixture(t);
    const conversation = await (await f.request("/chat/api/conversations", { method: "POST" })).json();
    for (const data of [null, [], "text", 42]) {
        const response = await f.request("/chat/api/conversations/" + conversation.id + "/messages", {
            method: "POST",
            data,
        });
        assert.equal(response.status, 400);
    }
});

test("personal provider routes enforce identity, CSRF and connection ownership", async (t) => {
    const { Providers } = await import("../src/providers.mjs");
    const directory = mkdtempSync(join(tmpdir(), "provider-http-"));
    t.after(() => rmSync(directory, { recursive: true, force: true }));
    const provider = new Providers(
        { enabled: true, dataDir: directory, providerEncryptionKey: "ef".repeat(32) },
        {
            claude: () => ({
                run: async ({ onEvent }) => {
                    onEvent({ type: "delta", text: "Personal reply" });
                    return "Personal reply";
                },
            }),
        },
    );
    const f = await fixture(t, { provider });
    const key = "sk-ant-" + "x".repeat(40);
    for (const options of [{ user: null }, { csrf: false }, { originHeader: "https://untrusted.example" }]) {
        const response = await f.request("/chat/api/providers/claude", {
            method: "POST",
            data: { apiKey: key },
            ...options,
        });
        assert.ok([401, 403].includes(response.status));
    }
    assert.equal(
        (await f.request("/chat/api/providers/claude", { method: "POST", data: { apiKey: key } })).status,
        200,
    );
    const alice = await (await f.request("/chat/api/providers")).json();
    const bob = await (await f.request("/chat/api/providers", { user: "bob" })).json();
    assert.equal(alice.providers.find((p) => p.id === "claude").connected, true);
    assert.equal(bob.providers.find((p) => p.id === "claude").connected, false);
    assert.ok(!JSON.stringify(alice).includes(key));
    const conversation = await (
        await f.request("/chat/api/conversations", { method: "POST", data: { provider: "claude" } })
    ).json();
    assert.equal(conversation.provider, "claude");
    const response = await f.request("/chat/api/conversations/" + conversation.id + "/messages", {
        method: "POST",
        data: { content: "Hello" },
    });
    assert.match(await response.text(), /Personal reply/);
    await f.request("/chat/api/providers/claude", { method: "DELETE" });
    const disconnected = await f.request("/chat/api/conversations/" + conversation.id + "/messages", {
        method: "POST",
        data: { content: "Hello again" },
    });
    assert.equal(disconnected.status, 409);
    assert.equal(
        (await f.request("/chat/api/conversations", { method: "POST", data: { provider: "external" } })).status,
        400,
    );
});

test("browser disconnect does not cancel work and partial progress can be recovered", async (t) => {
    let finish;
    const f = await fixture(t, {
        provider: {
            run: async ({ signal, onEvent, callTool }) => {
                onEvent({ type: "delta", text: "Retained progress" });
                await callTool("ckm_sources", {});
                await new Promise((resolve) => {
                    finish = resolve;
                });
                assert.equal(signal.aborted, false);
                return "Retained progress";
            },
        },
    });
    const chat = await (await f.request("/chat/api/conversations", { method: "POST" })).json();
    const base = "/chat/api/conversations/" + chat.id;
    const response = await f.request(base + "/messages", { method: "POST", data: { content: "Start" } });
    await response.body.cancel();
    const snapshot = await (await f.request(base)).json();
    assert.equal(snapshot.running, true);
    assert.match(snapshot.messages.at(-1).content, /Retained progress/);
    assert.equal((await f.request(base, { user: "bob" })).status, 404);
    finish();
    for (let i = 0; i < 50; i++) {
        const done = await (await f.request(base)).json();
        if (!done.running) {
            assert.equal(done.run.status, "completed");
            return;
        }
        await new Promise((resolve) => setTimeout(resolve, 5));
    }
    assert.fail("Response did not finish");
});
test("approval survives reconnect and waiting does not consume the active turn budget", async (t) => {
    const f = await fixture(t, {
        provider: {
            run: async ({ callTool }) => {
                await callTool("model_artifact_save", { content: "exact draft" });
                return "Saved";
            },
        },
    });
    f.config.turnTimeoutMs = 100;
    const chat = await (await f.request("/chat/api/conversations", { method: "POST" })).json();
    const base = "/chat/api/conversations/" + chat.id;
    const response = await f.request(base + "/messages", { method: "POST", data: { content: "Save" } });
    await response.body.cancel();
    await new Promise((resolve) => setTimeout(resolve, 150));
    const snapshot = await (await f.request(base)).json();
    assert.equal(snapshot.running, true);
    assert.equal(snapshot.pending.type, "approval");
    assert.equal(snapshot.pending.arguments.content, "exact draft");
    assert.equal(f.calls.length, 0);
    await f.request(base + "/approval", { method: "POST", data: { id: snapshot.pending.id, approved: true } });
    for (let i = 0; i < 30 && !f.calls.length; i++) await new Promise((resolve) => setTimeout(resolve, 5));
    assert.equal(f.calls.length, 1);
});
test("time limits and server restarts are explained and keep partial messages", async (t) => {
    const f = await fixture(t, {
        provider: {
            run: async ({ signal, onEvent }) => {
                onEvent({ type: "delta", text: "Completed part" });
                await new Promise((resolve, reject) =>
                    signal.addEventListener("abort", () => reject(new Error("timeout")), { once: true }),
                );
            },
        },
    });
    f.config.turnTimeoutMs = 30;
    const chat = await (await f.request("/chat/api/conversations", { method: "POST" })).json();
    const base = "/chat/api/conversations/" + chat.id;
    const response = await f.request(base + "/messages", { method: "POST", data: { content: "Start" } });
    assert.match(await response.text(), /time limit/);
    const snapshot = await (await f.request(base)).json();
    assert.equal(snapshot.run.reason, "TIME_LIMIT");
    assert.match(snapshot.messages.at(-1).content, /Completed part/);
    const stored = f.store.get("issuer\nalice", chat.id);
    stored.run.status = "running";
    f.store.save("issuer\nalice", stored);
    const recovered = await (await f.request(base)).json();
    assert.equal(recovered.run.reason, "SERVER_RESTART");
    assert.match(recovered.messages.at(-1).content, /server restarted/);
});
test("modelling can exceed sixteen tools but the bounded limit remains explicit", async (t) => {
    const f = await fixture(t, {
        provider: {
            run: async ({ callTool }) => {
                for (let i = 0; i < 129; i++) await callTool("ckm_sources", {});
            },
        },
    });
    const chat = await (await f.request("/chat/api/conversations", { method: "POST" })).json();
    const response = await f.request("/chat/api/conversations/" + chat.id + "/messages", {
        method: "POST",
        data: { content: "Start" },
    });
    assert.match(await response.text(), /This run reached its limit on tool calls\. Your progress is saved/);
    assert.equal(f.calls.length, 128);
});

test("recovered draft downloads are private, excluded from shares and removed with the chat", async (t) => {
    const { Checkpoints } = await import("../src/checkpoints.mjs");
    const f = await fixture(t);
    f.config.providerEncryptionKey = "ab".repeat(32);
    const chat = f.store.create("issuer\nalice"),
        base = "/chat/api/conversations/" + chat.id;
    const cache = new Checkpoints(f.config, "issuer\nalice", chat.id);
    const id = cache.draft("exact draft bytes", "AKI/templates/oet/renal.oet");
    const path = base + "/drafts/" + id;
    assert.equal((await f.request(path, { user: null })).status, 401);
    assert.equal((await f.request(path, { user: "bob" })).status, 404);
    const download = await f.request(path);
    assert.match(download.headers.get("Content-Disposition"), /renal.oet/);
    assert.equal(await download.text(), "exact draft bytes");
    const share = await (await f.request(base + "/share", { method: "POST", data: {} })).json();
    const snapshot = await (await f.request("/chat/api/shares/" + share.token, { user: "bob" })).text();
    assert(!snapshot.includes("exact draft bytes"));
    assert(!snapshot.includes(id));
    await f.request(base, { method: "DELETE" });
    assert.equal((await f.request(path)).status, 404);
    assert.equal(cache.summary().drafts.length, 0);
});

test("session renewal is authenticated and CSRF protected", async (t) => {
    const f = await fixture(t);
    const path = "/chat/auth/keepalive";
    assert.equal((await f.request(path, { method: "POST", user: null, data: {} })).status, 401);
    assert.equal((await f.request(path, { method: "POST", csrf: false, data: {} })).status, 403);
    const response = await f.request(path, { method: "POST", data: {} });
    assert.equal(response.status, 200);
    assert.match(response.headers.get("set-cookie"), /ModellingSession=alice/);
    assert((await response.json()).expires > Date.now());
});

test("explicit realm migration preserves private identity/tenant keys while authenticating the new issuer", async () => {
    const f = oidcFixture({ realm_access: { roles: ["modelling-administrator"] } });
    f.auth.config.identityIssuer = "https://issuer.example/realms/original";
    f.auth.config.reviewEnabled = true;
    f.auth.config.reviewRolesClaim = "realm_access.roles";
    await f.auth.callback(f.req, f.res);
    const session = [...f.auth.sessions.values()][0];
    assert.equal(session.identity, "https://issuer.example/realms/original\nuser-a");
    assert.equal(session.reviewIdentity.issuer, "https://issuer.example/realms/original");
    assert.equal(session.reviewIdentity.tenant, "https://issuer.example/realms/original");
    assert.equal(session.authenticationIssuer, f.auth.config.issuer);
    assert.equal(session.reviewIdentity.authenticationIssuer, f.auth.config.issuer);
});
test("realm migration expires an old issuer session without deleting its private data namespace", () => {
    const config = {
        ...loadConfig(),
        issuer: "https://identity.example/realms/modivara",
        identityIssuer: "https://identity.example/realms/openfhir",
    };
    const auth = new Auth(config);
    auth.sessions.set("legacy", {
        identity: config.identityIssuer + "\nuser",
        authenticationIssuer: config.identityIssuer,
        expires: Date.now() + 60000,
    });
    assert.equal(auth.session({ headers: { cookie: "ModellingSession=legacy" } }), undefined);
    assert.equal(auth.sessions.has("legacy"), false);
});

test("native inspection failures have visible reasons and invalid reports never become green success", async (t) => {
    for (const nativeError of [false, true, "report"]) {
        const f = await fixture(t, {
            mcp: {
                tools: async () => [
                    {
                        name: "model_inspect",
                        inputSchema: {
                            type: "object",
                            properties: { content: { type: "string" }, format: { type: "string" } },
                        },
                    },
                ],
                call: async () =>
                    nativeError === "report"
                        ? {
                              structuredContent: {
                                  success: true,
                                  result: {
                                      native_compile_check: {
                                          valid: false,
                                          status: "RESULT_UNAVAILABLE",
                                          code: "ENGINE_REPORT_TOO_LARGE",
                                      },
                                  },
                              },
                          }
                        : nativeError
                          ? {
                                isError: true,
                                structuredContent: {
                                    success: false,
                                    error: { code: "SYNTHETIC_PARSE_ERROR", message: "private-engine-canary" },
                                },
                            }
                          : {
                                structuredContent: {
                                    success: true,
                                    result: {
                                        valid: false,
                                        findings: [
                                            {
                                                severity: "error",
                                                code: "INVALID_SOURCE",
                                                message: "Synthetic invalid model",
                                            },
                                        ],
                                    },
                                },
                            },
            },
            provider: {
                run: async ({ callTool }) => {
                    await callTool("model_inspect", { content: "<operational_template/>", format: "opt14" });
                    return "Inspection findings retained.";
                },
            },
        });
        const chat = await (await f.request("/chat/api/conversations", { method: "POST" })).json();
        const response = await f.request("/chat/api/conversations/" + chat.id + "/messages", {
            method: "POST",
            data: { content: "Inspect this synthetic model" },
        });
        const text = await response.text();
        const traces = text
            .split("\n")
            .filter((l) => l.startsWith("data: "))
            .map((l) => JSON.parse(l.slice(6)))
            .filter((e) => e.type === "tool" && e.name === "model_inspect");
        assert.equal(traces.at(-1).status, "failed");
        assert.equal(
            traces.at(-1).failure.code,
            nativeError === "report"
                ? "ENGINE_REPORT_TOO_LARGE"
                : nativeError
                  ? "SYNTHETIC_PARSE_ERROR"
                  : "MODEL_VALIDATION_FAILED",
        );
        assert.ok(traces.at(-1).failure.message.length > 20);
        assert.ok(!text.includes("private-engine-canary"));
    }
});

test("early provider completion keeps the exact save review active until it settles", async (t) => {
    const f = await fixture(t, {
        provider: {
            run: async ({ callTool }) => {
                void callTool("model_artifact_save", { content: "reviewed draft" }).catch(() => {});
                return "Waiting for your review.";
            },
        },
    });
    const created = await (await f.request("/chat/api/conversations", { method: "POST" })).json();
    const base = "/chat/api/conversations/" + created.id;
    const response = await f.request(base + "/messages", { method: "POST", data: { content: "Save draft" } });
    const reader = response.body.getReader();
    let buffer = "",
        review;
    while (!review) {
        const { value, done } = await reader.read();
        assert.equal(done, false);
        buffer += new TextDecoder().decode(value);
        for (const line of buffer.split("\n"))
            if (line.startsWith("data: ")) {
                const event = JSON.parse(line.slice(6));
                if (event.type === "approval") review = event;
            }
    }
    const pending = await (await f.request(base)).json();
    assert.equal(pending.running, true);
    assert.equal(pending.pending.id, review.id);
    assert.equal(f.calls.length, 0);
    assert.equal(
        (
            await f.request(base + "/approval", {
                method: "POST",
                data: { id: review.id, approved: true },
            })
        ).status,
        200,
    );
    while (!(await reader.read()).done) {}
    assert.equal(f.calls.length, 1);
    const finished = await (await f.request(base)).json();
    assert.equal(finished.running, false);
    assert.equal(finished.pending, null);
    assert.equal(finished.messages.at(-1).tools.at(-1).status, "completed");
});

test("provider interruption closes a pending review without claiming a user cancellation or attempting a write", async (t) => {
    const f = await fixture(t, {
        provider: {
            run: async ({ callTool }) => {
                void callTool("model_artifact_save", { content: "retained draft" }).catch(() => {});
                await new Promise(setImmediate);
                throw new Error("Provider ended");
            },
        },
    });
    const created = await (await f.request("/chat/api/conversations", { method: "POST" })).json();
    const base = "/chat/api/conversations/" + created.id;
    await (await f.request(base + "/messages", { method: "POST", data: { content: "Save draft" } })).text();
    const state = await (await f.request(base)).json();
    assert.equal(state.running, false);
    assert.equal(state.pending, null);
    assert.equal(state.messages.at(-1).tools.at(-1).failure.code, "APPROVAL_INTERRUPTED");
    assert.equal(f.calls.length, 0);
});

test("the exact upload request can resume the same HTTP authoring plan without inspection warnings", async (t) => {
    let inventoryId, selected;
    const f = await fixture(t, {
        provider: {
            run: async ({ callTool, messages }) => {
                const latest = messages.filter((m) => m.role === "user").at(-1).content;
                if (!inventoryId) {
                    const defined = await callTool("workspace_authoring_plan", {
                        action: "define",
                        items: [
                            {
                                id: "retained-draft",
                                name: "Retained draft",
                                path: "templates/oet/Retained_draft.oet",
                                requirements: [
                                    {
                                        id: "source-concept",
                                        text: "Synthetic modelling requirement",
                                        locator: "user request",
                                    },
                                ],
                            },
                        ],
                    });
                    inventoryId = defined.structuredContent.id;
                }
                const status = await callTool("workspace_authoring_plan", { action: "status" });
                selected = await callTool("workspace_authoring_plan", { action: "select", id: "retained-draft" });
                assert.equal(status.isError, undefined);
                assert.equal(selected.isError, undefined);
                return "Retained plan selected for " + latest;
            },
        },
    });
    f.config.providerEncryptionKey = "ab".repeat(32);
    const chat = await (await f.request("/chat/api/conversations", { method: "POST" })).json();
    for (const content of ["Create the remaining templates", "PLease upload all the created templates now."]) {
        const response = await f.request("/chat/api/conversations/" + chat.id + "/messages", {
            method: "POST",
            data: { content },
        });
        const text = await response.text();
        assert.equal(response.status, 200);
        assert.doesNotMatch(text, /inspection only|AUTHORING_NOT_REQUESTED|TOOL_RESULT_UNCONFIRMED/);
    }
    assert.ok(selected);
});

test("automatic bulk-family alignment records the actual built inventory item in HTTP traces", async (t) => {
    const f = await fixture(t, {
        mcp: {
            tools: async () => [{ name: "template_build_oet", inputSchema: { type: "object" } }],
            call: async () => ({
                structuredContent: {
                    success: true,
                    result: {
                        content: "<template/>",
                        native_compile_check: { valid: true, status: "PASS", findings: [], inspection: { paths: [] } },
                    },
                },
            }),
        },
        provider: {
            run: async ({ callTool }) => {
                await callTool("workspace_authoring_plan", {
                    action: "define",
                    items: [
                        {
                            id: "adverse-effects",
                            name: "Adverse effects",
                            path: "templates/oet/Adverse_effects.oet",
                            requirements: [{ id: "source-a", text: "Synthetic source a", locator: "request" }],
                        },
                        {
                            id: "investigation-results",
                            name: "Investigation results",
                            path: "templates/oet/Investigation_results.oet",
                            requirements: [{ id: "source-b", text: "Synthetic source b", locator: "request" }],
                        },
                    ],
                });
                await callTool("workspace_authoring_plan", { action: "select", id: "adverse-effects" });
                await callTool("template_build_oet", {
                    name: "Investigation results",
                    composition: "openEHR-EHR-COMPOSITION.encounter.v1",
                    entries: [],
                });
                const status = await callTool("workspace_authoring_plan", { action: "status" });
                assert.equal(status.structuredContent.selected, "investigation-results");
                return "Inventory alignment retained.";
            },
        },
    });
    const c = await (await f.request("/chat/api/conversations", { method: "POST" })).json();
    const response = await f.request("/chat/api/conversations/" + c.id + "/messages", {
        method: "POST",
        data: { content: "Continue authoring all remaining templates" },
    });
    const text = await response.text();
    const traces = text
        .split("\n")
        .filter((l) => l.startsWith("data: "))
        .map((l) => JSON.parse(l.slice(6)))
        .filter((e) => e.type === "tool" && e.name === "template_build_oet");
    assert.equal(traces.at(-1).status, "completed");
    assert.equal(traces.at(-1).itemId, "investigation-results");
    assert.doesNotMatch(text, /AUTHORING_FAMILY_MISMATCH/);
});
