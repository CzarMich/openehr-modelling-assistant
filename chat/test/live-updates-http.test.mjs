import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { createApplication } from "../src/server.mjs";
import { Auth } from "../src/auth.mjs";
import { Store } from "../src/store.mjs";
import { loadConfig } from "../src/config.mjs";

async function setup(t, run) {
    const dataDir = mkdtempSync(join(tmpdir(), "live-user-updates-"));
    t.after(() => rmSync(dataDir, { recursive: true, force: true }));
    const config = {
        ...loadConfig(),
        enabled: true,
        dataDir,
        providerEncryptionKey: "ab".repeat(32),
        allowWrites: true,
        turnTimeoutMs: 20000,
    };
    const store = new Store(join(dataDir, "conversations")),
        auth = new Auth(config);
    for (const owner of ["alice", "bob"])
        auth.sessions.set(owner, { identity: owner, csrf: owner, expires: Date.now() + 60000 });
    const conversation = store.create("alice", "codex");
    let writes = 0;
    const provider = { assertConnected() {}, status: () => [{ id: "codex", connected: true }], run, close() {} };
    const mcpFactory = () => ({
        tools: async () => [{ name: "model_artifact_save", inputSchema: { type: "object" } }],
        callTool: async (name) => {
            if (name === "model_artifact_save") {
                writes++;
                return { structuredContent: { saved: true, revision: "synthetic-receipt" } };
            }
            return { structuredContent: { items: [] } };
        },
        close() {},
    });
    const server = createApplication(config, { store, auth, provider, mcpFactory });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    config.origin = "http://127.0.0.1:" + server.address().port;
    t.after(async () => {
        server.closeAllConnections();
        await new Promise((resolve) => server.close(resolve));
    });
    const call = (action, data, owner = "alice", csrf = owner) =>
        fetch(config.origin + "/chat/api/conversations/" + conversation.id + "/" + action, {
            method: "POST",
            headers: {
                Cookie: "ModellingSession=" + owner,
                Origin: config.origin,
                "Content-Type": "application/json",
                "X-CSRF-Token": csrf,
            },
            body: JSON.stringify(data),
        });
    return { call, store, conversation, writes: () => writes };
}
test("a running task accepts owned, idempotent user additions and persists them without Stop", async (t) => {
    let ready;
    const started = new Promise((resolve) => {
        ready = resolve;
    });
    const f = await setup(t, async ({ steering, signal, onEvent }) => {
        ready();
        const additions = await new Promise((resolve, reject) => {
            const unsubscribe = steering.subscribe(() => {
                unsubscribe();
                resolve(steering.take());
            });
            signal.addEventListener("abort", () => reject(Error("Unexpected stop")), { once: true });
        });
        onEvent({ type: "delta", text: "Updated task: " + additions[0].content });
        return "Updated";
    });
    const stream = await f.call("messages", { content: "Inspect this synthetic model" });
    const text = stream.text();
    await started;
    const id = randomUUID(),
        update = { id, content: "Use the corrected requirement" };
    assert.equal((await f.call("updates", update, "bob")).status, 404);
    assert.equal((await f.call("updates", update, "alice", "wrong")).status, 403);
    assert.equal((await f.call("updates", update)).status, 202);
    await text;
    assert.equal((await f.call("updates", update)).status, 200);
    const saved = f.store.get("alice", f.conversation.id);
    assert.equal(saved.messages.filter((m) => m.id === id).length, 1);
    assert.equal(saved.messages.find((m) => m.id === id).delivery, "tool-boundary");
    assert.equal(saved.run.status, "completed");
    assert.equal(f.writes(), 0);
});
test("new information supersedes a pending save approval without executing the stale write", async (t) => {
    let approvalSeen;
    const waiting = new Promise((resolve) => {
        approvalSeen = resolve;
    });
    const f = await setup(t, async ({ callTool, steering, onEvent }) => {
        await assert.rejects(
            callTool("model_artifact_save", {
                project: "default",
                path: "requirements/example.txt",
                content: "synthetic",
                expectedRevision: null,
            }),
            { code: "USER_UPDATE_REVIEW_REQUIRED" },
        );
        assert.equal(steering.take()[0].content, "Change this proposal first");
        onEvent({ type: "delta", text: "Reconsidered the proposal; no stale write." });
        return "Reconsidered";
    });
    // The response body is read until an approval event, then a user update invalidates it.
    const response = await f.call("messages", { content: "Inspect this synthetic fixture" });
    const reader = response.body.getReader(),
        decoder = new TextDecoder();
    const consume = (async () => {
        let all = "";
        while (true) {
            const r = await reader.read();
            if (r.done) break;
            all += decoder.decode(r.value);
            if (all.includes('"type":"approval"')) approvalSeen();
        }
        return all;
    })();
    await waiting;
    assert.equal((await f.call("updates", { id: randomUUID(), content: "Change this proposal first" })).status, 202);
    await consume;
    assert.equal(f.writes(), 0);
    assert.equal(f.store.get("alice", f.conversation.id).run.status, "completed");
});

test("a live authoring continuation updates the plan gate before the next tool", async (t) => {
    let ready;
    const started = new Promise((resolve) => (ready = resolve));
    const f = await setup(t, async ({ steering, callTool, onEvent }) => {
        ready();
        await new Promise((resolve) => {
            const unsubscribe = steering.subscribe(() => {
                unsubscribe();
                resolve();
            });
        });
        const updates = steering.take();
        assert.match(updates[0].content, /Continue authoring/);
        const defined = await callTool("workspace_authoring_plan", {
            action: "define",
            items: [
                {
                    id: "retained-family",
                    name: "Retained family",
                    path: "templates/oet/Retained_family.oet",
                    requirements: [
                        { id: "source-concept", text: "Synthetic source requirement", locator: "user request" },
                    ],
                },
            ],
        });
        assert.equal(defined.structuredContent.defined, true);
        const selected = await callTool("workspace_authoring_plan", { action: "select", id: "retained-family" });
        assert.equal(selected.structuredContent.selected, "retained-family");
        onEvent({ type: "delta", text: "Continued the retained modelling task." });
        return "Continued";
    });
    const stream = await f.call("messages", { content: "Inspect this synthetic model" });
    const body = stream.text();
    await started;
    assert.equal(
        (
            await f.call("updates", {
                id: randomUUID(),
                content: "Continue authoring where it stopped and upload the existing templates",
            })
        ).status,
        202,
    );
    const text = await body;
    assert.doesNotMatch(text, /inspection only|AUTHORING_NOT_REQUESTED|TOOL_RESULT_UNCONFIRMED/);
    assert.match(text, /Continued the retained/);
    assert.equal(f.writes(), 0);
});
