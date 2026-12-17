import test from "node:test";
import assert from "node:assert/strict";
import { McpClient } from "../src/mcp.mjs";

test("direct tool calls initialize the MCP session before listing enterprise CKMs", async (t) => {
    const original = globalThis.fetch;
    t.after(() => (globalThis.fetch = original));
    const methods = [];
    globalThis.fetch = async (_url, options) => {
        const request = JSON.parse(options.body);
        methods.push(request.method);
        if (request.method === "notifications/initialized") return new Response(null, { status: 202 });
        if (request.method !== "initialize") assert.equal(options.headers["MCP-Protocol-Version"], "2025-11-25");
        const result =
            request.method === "initialize"
                ? { protocolVersion: "2025-11-25" }
                : request.method === "tools/list"
                  ? { tools: [{ name: "ckm_sources" }] }
                  : { structuredContent: { sources: { default: "https://ckm.example/rest/" } } };
        return new Response(JSON.stringify({ jsonrpc: "2.0", id: request.id, result }));
    };
    const client = new McpClient({ mcpUrl: "https://modelling.example/mcp" }, new AbortController().signal);
    assert.ok((await client.call("ckm_sources", {})).structuredContent.sources.default);
    await client.call("ckm_sources", {});
    assert.deepEqual(methods, ["initialize", "notifications/initialized", "tools/list", "tools/call", "tools/call"]);
});

test("bounded MCP responses can carry a terminology record and its structured/content representations", async (t) => {
    const original = globalThis.fetch;
    t.after(() => (globalThis.fetch = original));
    const text = "x".repeat(3 * 1024 * 1024);
    globalThis.fetch = async () => new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: { text } }));
    const client = new McpClient({ mcpUrl: "https://modelling.example/mcp" }, new AbortController().signal);
    assert.equal((await client.rpc("tools/call", {})).text.length, text.length);
});

test("MCP response streaming cancels at the finite response limit", async (t) => {
    const original = globalThis.fetch;
    t.after(() => (globalThis.fetch = original));
    let cancelled = false;
    const body = new ReadableStream({
        pull(controller) {
            controller.enqueue(new Uint8Array(1024 * 1024));
        },
        cancel() {
            cancelled = true;
        },
    });
    globalThis.fetch = async () => new Response(body);
    const client = new McpClient({ mcpUrl: "https://modelling.example/mcp" }, new AbortController().signal);
    await assert.rejects(client.rpc("tools/call", {}), { code: "MCP_RESPONSE_LIMIT" });
    assert.equal(cancelled, true);
});

test("MCP negotiation is retained in subsequent requests", async (t) => {
    const original = globalThis.fetch;
    t.after(() => (globalThis.fetch = original));
    const calls = [];
    globalThis.fetch = async (_url, options) => {
        const request = JSON.parse(options.body);
        calls.push({ request, headers: options.headers });
        if (request.method === "notifications/initialized") return new Response(null, { status: 202 });
        const result = request.method === "initialize" ? { protocolVersion: "2025-06-18" } : { tools: [] };
        return new Response(JSON.stringify({ jsonrpc: "2.0", id: request.id, result }), {
            headers: { "Mcp-Session-Id": "fixture-session" },
        });
    };
    const client = new McpClient({ mcpUrl: "https://modelling.example/mcp" }, new AbortController().signal);
    await client.tools();
    assert.equal(calls[0].request.params.protocolVersion, "2025-11-25");
    assert.equal(calls[1].headers["MCP-Protocol-Version"], "2025-06-18");
    assert.equal(calls[2].headers["MCP-Protocol-Version"], "2025-06-18");
});

test("MCP client rejects mismatched responses and unsupported negotiation", async (t) => {
    const original = globalThis.fetch;
    t.after(() => (globalThis.fetch = original));
    globalThis.fetch = async () => new Response(JSON.stringify({ jsonrpc: "2.0", id: 9, result: {} }));
    let client = new McpClient({ mcpUrl: "https://modelling.example/mcp" }, new AbortController().signal);
    await assert.rejects(client.tools(), /invalid protocol response/);
    globalThis.fetch = async () =>
        new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: { protocolVersion: "future" } }));
    client = new McpClient({ mcpUrl: "https://modelling.example/mcp" }, new AbortController().signal);
    await assert.rejects(client.tools(), /Unsupported modelling protocol version/);
});

test("MCP SSE accepts empty priming events before its matching response", async (t) => {
    const original = globalThis.fetch;
    t.after(() => (globalThis.fetch = original));
    globalThis.fetch = async () =>
        new Response('id: initial\ndata: \n\ndata: {"jsonrpc":"2.0","id":1,"result":{"ok":true}}\n\n');
    const client = new McpClient({ mcpUrl: "https://modelling.example/mcp" }, new AbortController().signal);
    assert.deepEqual(await client.rpc("ping", {}), { ok: true });
});

test("stateless MCP retains the negotiated version and reuses discovery", async (t) => {
    const original = globalThis.fetch;
    t.after(() => (globalThis.fetch = original));
    const calls = [];
    globalThis.fetch = async (_url, options) => {
        const request = JSON.parse(options.body);
        calls.push({ request, headers: options.headers });
        if (request.method === "notifications/initialized") return new Response(null, { status: 202 });
        const result = request.method === "initialize" ? { protocolVersion: "2025-06-18" } : { tools: [] };
        return new Response(JSON.stringify({ jsonrpc: "2.0", id: request.id, result }));
    };
    const client = new McpClient({ mcpUrl: "https://modelling.example/mcp" }, new AbortController().signal);
    await client.tools();
    await client.tools();
    assert.equal(calls.length, 3);
    assert.equal(calls[2].headers["MCP-Protocol-Version"], "2025-06-18");
    assert.equal(calls[2].headers["Mcp-Session-Id"], undefined);
});

test("repeated pagination cursors stop discovery even when pages are empty", async (t) => {
    const original = globalThis.fetch;
    t.after(() => (globalThis.fetch = original));
    let calls = 0;
    globalThis.fetch = async (_url, options) => {
        const request = JSON.parse(options.body);
        calls++;
        if (request.method === "notifications/initialized") return new Response(null, { status: 202 });
        const result =
            request.method === "initialize" ? { protocolVersion: "2025-11-25" } : { tools: [], nextCursor: "stuck" };
        return new Response(JSON.stringify({ jsonrpc: "2.0", id: request.id, result }));
    };
    const client = new McpClient({ mcpUrl: "https://modelling.example/mcp" }, new AbortController().signal);
    await assert.rejects(client.tools(), /pagination did not advance/);
    assert.equal(calls, 4);
});

test("session cleanup authenticates and works after a cancelled turn", async (t) => {
    const original = globalThis.fetch;
    t.after(() => (globalThis.fetch = original));
    const calls = [];
    globalThis.fetch = async (_url, options) => {
        calls.push(options);
        return new Response(null, { status: 204 });
    };
    const controller = new AbortController();
    const client = new McpClient(
        { mcpUrl: "https://modelling.example/mcp", mcpKey: "fixture-key", mcpKeyHeader: "X-API-Key" },
        controller.signal,
    );
    client.session = "fixture-session";
    controller.abort();
    await client.close();
    await client.close();
    assert.equal(calls.length, 1);
    assert.equal(calls[0].method, "DELETE");
    assert.equal(calls[0].headers["Mcp-Session-Id"], "fixture-session");
    assert.equal(calls[0].headers["X-API-Key"], "fixture-key");
    assert.equal(calls[0].signal.aborted, false);
});

test("native draft builds can exceed the ordinary one-minute metadata deadline", { timeout: 80000 }, async (t) => {
    const original = globalThis.fetch;
    t.after(() => (globalThis.fetch = original));
    globalThis.fetch = (_url, options) =>
        new Promise((resolve, reject) => {
            const request = JSON.parse(options.body),
                timer = setTimeout(() => {
                    options.signal.removeEventListener("abort", abort);
                    resolve(new Response(JSON.stringify({ jsonrpc: "2.0", id: request.id, result: { valid: true } })));
                }, 61000);
            const abort = () => {
                clearTimeout(timer);
                reject(options.signal.reason);
            };
            options.signal.addEventListener("abort", abort, { once: true });
        });
    const client = new McpClient({ mcpUrl: "https://modelling.example/mcp" }, new AbortController().signal);
    const [build, metadata] = await Promise.allSettled([
        client.rpc("tools/call", { name: "template_build_oet", arguments: {} }),
        client.rpc("tools/call", { name: "ckm_sources", arguments: {} }),
    ]);
    assert.equal(build.status, "fulfilled");
    assert.equal(build.value.valid, true);
    assert.equal(metadata.status, "rejected");
    assert.equal(metadata.reason.name, "TimeoutError");
});
test("MCP failures retain safe HTTP and argument codes without upstream secret bodies", async (t) => {
    const original = globalThis.fetch;
    t.after(() => (globalThis.fetch = original));
    globalThis.fetch = async () => new Response("private-token-canary", { status: 503 });
    const client = new McpClient({ mcpUrl: "https://modelling.example/mcp" }, new AbortController().signal);
    await assert.rejects(
        client.rpc("tools/call", { name: "template_build_oet" }),
        (e) => e.code === "MCP_HTTP_503" && e.userSafe && !e.message.includes("private-token"),
    );
    globalThis.fetch = async (_url, options) =>
        new Response(
            JSON.stringify({
                jsonrpc: "2.0",
                id: JSON.parse(options.body).id,
                error: { code: -32602, message: "upstream-private-token" },
            }),
        );
    await assert.rejects(
        client.rpc("tools/call", { name: "template_build_oet" }),
        (e) => e.code === "MCP_INVALID_ARGUMENTS" && e.status === 400 && !e.message.includes("upstream-private"),
    );
});

test("model reports use a bounded larger envelope while ordinary calls keep their limit", async (t) => {
    const original = globalThis.fetch;
    t.after(() => (globalThis.fetch = original));
    const text = "x".repeat(17 * 1048576);
    globalThis.fetch = async () => new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: { text } }));
    const client = new McpClient({ mcpUrl: "https://modelling.example/mcp" }, new AbortController().signal);
    assert.equal((await client.rpc("tools/call", { name: "template_build_oet" })).text, text);
    await assert.rejects(client.rpc("tools/call", { name: "ckm_search" }), { code: "MCP_RESPONSE_LIMIT" });
    let cancelled = false;
    globalThis.fetch = async () =>
        new Response(
            new ReadableStream({
                pull(c) {
                    c.enqueue(new Uint8Array(1048576));
                },
                cancel() {
                    cancelled = true;
                },
            }),
        );
    await assert.rejects(client.rpc("tools/call", { name: "template_build_oet" }), { code: "MCP_RESPONSE_LIMIT" });
    assert.equal(cancelled, true);
});

test("server internal errors remain distinct from invalid arguments and compiler findings", async (t) => {
    const original = globalThis.fetch;
    t.after(() => (globalThis.fetch = original));
    globalThis.fetch = async () =>
        new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, error: { code: -32603, message: "An error occurred." } }));
    const client = new McpClient({ mcpUrl: "https://modelling.example/mcp" }, new AbortController().signal);
    await assert.rejects(client.rpc("tools/call", { name: "template_build_oet", arguments: {} }), (error) => {
        assert.equal(error.code, "MCP_SERVER_INTERNAL_ERROR");
        assert.equal(error.status, 500);
        assert.match(error.message, /failed internally/);
        assert.doesNotMatch(error.message, /rejected the tool request/);
        return true;
    });
});

test("a broken response stream reports transport interruption without leaking upstream details", async (t) => {
    const original = globalThis.fetch;
    t.after(() => (globalThis.fetch = original));
    globalThis.fetch = async () =>
        new Response(
            new ReadableStream({
                start(controller) {
                    controller.error(new TypeError("private upstream token"));
                },
            }),
        );
    const client = new McpClient({ mcpUrl: "https://modelling.example/mcp" }, new AbortController().signal);
    await assert.rejects(
        client.rpc("tools/call", { name: "template_build_oet" }),
        (error) =>
            error.code === "MCP_RESPONSE_INTERRUPTED" &&
            error.stage === "transport" &&
            error.status === 502 &&
            !error.message.includes("token"),
    );
});

test("interrupted pure reads recover once with evidence while writes and repeated failures are never replayed", async (t) => {
    const original = globalThis.fetch;
    t.after(() => (globalThis.fetch = original));
    const client = new McpClient(
        { mcpUrl: "https://modelling.example/mcp", allowWrites: true },
        new AbortController().signal,
    );
    client.tools = async () => [];
    let calls = 0;
    client.rpc = async () => {
        if (++calls === 1) throw Object.assign(new TypeError("terminated"), { cause: { code: "UND_ERR_SOCKET" } });
        return { structuredContent: { success: true, result: { content: "exact draft" } } };
    };
    const r = await client.call("template_build_oet", { name: "Any valid family" });
    assert.equal(calls, 2);
    assert.equal(r.structuredContent.result.content, "exact draft");
    assert.equal(r._meta.modivaraTransportRecovery.attempts, 2);
    calls = 0;
    client.rpc = async () => {
        calls++;
        throw Object.assign(new Error("broken"), { code: "MCP_RESPONSE_INTERRUPTED" });
    };
    await assert.rejects(client.call("template_build_oet", {}), { code: "MCP_RESPONSE_INTERRUPTED" });
    assert.equal(calls, 2);
    calls = 0;
    await assert.rejects(client.call("model_artifact_save", {}), { code: "MCP_RESPONSE_INTERRUPTED" });
    assert.equal(calls, 1);
    calls = 0;
    client.rpc = async () => {
        calls++;
        throw Object.assign(new Error("server"), { code: "MCP_SERVER_INTERNAL_ERROR" });
    };
    await assert.rejects(client.call("template_build_oet", {}), { code: "MCP_SERVER_INTERNAL_ERROR" });
    assert.equal(calls, 1);
});
