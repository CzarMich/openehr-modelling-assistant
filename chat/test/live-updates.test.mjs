import test from "node:test";
import assert from "node:assert/strict";
import { LiveUpdates } from "../src/live-updates.mjs";
import { executionContext } from "../src/tool-context.mjs";
test("user additions are idempotent and precede the next stale tool proposal", async () => {
    const steering = new LiveUpdates();
    const update = steering.add("Include the new requirement");
    assert.equal(steering.add(update.content, update.id).revision, 1);
    assert.throws(() => steering.add("different", update.id), { status: 409 });
    let calls = 0;
    const input = executionContext(
        {},
        {
            messages: [{ role: "user", content: "Create a template" }],
            tools: [{ name: "save", inputSchema: { type: "object" } }],
            steering,
            signal: new AbortController().signal,
            onEvent() {},
            callTool: async () => {
                calls++;
                return { saved: true, revision: "receipt" };
            },
        },
    );
    const first = await input.callTool("save", {});
    assert.equal(first.notExecuted, true);
    assert.equal(first.userUpdates[0].content, update.content);
    assert.equal(calls, 0);
    await input.callTool("save", {});
    assert.equal(calls, 1);
});
test("an addition during an already-started operation keeps its receipt and does not replay it", async () => {
    const steering = new LiveUpdates();
    let finish, started;
    const ready = new Promise((resolve) => {
        started = resolve;
    });
    const input = executionContext(
        {},
        {
            messages: [{ role: "user", content: "Create a template" }],
            tools: [{ name: "save", inputSchema: { type: "object" } }],
            steering,
            signal: new AbortController().signal,
            onEvent() {},
            callTool: async () => {
                started();
                return await new Promise((resolve) => {
                    finish = resolve;
                });
            },
        },
    );
    const pending = input.callTool("save", {});
    await ready;
    steering.add("Apply this correction next");
    finish({ saved: true, revision: "exact-receipt" });
    const result = await pending;
    assert.equal(result.revision, "exact-receipt");
    assert.equal(result.userUpdates[0].content, "Apply this correction next");
    assert.equal(steering.pending().length, 0);
});
