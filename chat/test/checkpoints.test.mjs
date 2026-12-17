import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Checkpoints } from "../src/checkpoints.mjs";
import { Auth } from "../src/auth.mjs";
import { loadConfig } from "../src/config.mjs";

function config(t) {
    const dataDir = mkdtempSync(join(tmpdir(), "recovery-"));
    t.after(() => rmSync(dataDir, { recursive: true, force: true }));
    return { ...loadConfig(), dataDir, providerEncryptionKey: "ab".repeat(32) };
}
test("draft and evidence recovery survives restart, isolates owners, and never caches CDR data", (t) => {
    const c = config(t),
        first = new Checkpoints(c, "alice", "one");
    first.capture(
        "template_build_oet",
        {},
        { structuredContent: { success: true, result: { content: "exact private OET" } } },
    );
    first.capture("aql_execute", {}, { structuredContent: { rows: ["patient-canary"] } });
    first.capture("personal_repository_get", {}, { structuredContent: { content: "stale-revision" } });
    first.capture("template_build_oet", {}, { isError: true, structuredContent: { content: "failed-output" } });
    const second = new Checkpoints(c, "alice", "one"),
        summary = second.summary();
    assert.equal(summary.durable, true);
    assert.equal(summary.drafts.length, 1);
    assert.equal(summary.steps.length, 1);
    const id = summary.drafts[0].id;
    assert.equal(second.getDraft(id).content, "exact private OET");
    assert(!JSON.stringify(summary).includes("exact private OET"));
    for (const [owner, chat] of [
        ["bob", "one"],
        ["alice", "two"],
    ])
        assert.throws(() => new Checkpoints(c, owner, chat).getDraft(id), /unavailable/);
    const file = join(c.dataDir, "checkpoints", readdirSync(join(c.dataDir, "checkpoints"))[0]);
    assert(!readFileSync(file, "utf8").includes("exact private OET"));
    second.delete();
    assert.equal(new Checkpoints(c, "alice", "one").summary().drafts.length, 0);
});
test("checkpoint reads are paginated, drafts deduplicate and retention is bounded", (t) => {
    const c = config(t),
        journal = new Checkpoints(c, "alice", "chat");
    const id = journal.draft("x".repeat(25000), "query.aql");
    assert.equal(journal.draft("x".repeat(25000), "query.aql"), id);
    assert.equal(journal.read({ id }).nextOffset, 24000);
    assert.equal(journal.read({ id, offset: 24000 }).content.length, 1000);
    assert.throws(() => journal.read({ id, offset: -1 }));
    assert.equal(journal.draft("x".repeat(2 * 1024 * 1024 + 1)), null);
    for (let i = 0; i < 25; i++) journal.draft("draft " + i);
    assert.equal(journal.summary().drafts.length, 16);
});
test("organisation sessions survive restart, renew without changing authentication age, and revoke durably", (t) => {
    const c = config(t),
        auth = new Auth(c),
        started = Date.now() - 1800000;
    const session = {
        identity: "issuer\nalice",
        csrf: "csrf",
        started,
        expires: Date.now() + 10000,
        reviewIdentity: { started: Math.floor(started / 1000) },
    };
    auth.sessionStore.set("private-session-token", "session", session);
    const req = {
        headers: { cookie: "ModellingSession=private-session-token", origin: c.origin, "x-csrf-token": "csrf" },
    };
    const restarted = new Auth(c),
        headers = {},
        res = { setHeader: (key, value) => (headers[key] = value) };
    assert.equal(restarted.session(req).identity, session.identity);
    assert(restarted.renew(req, res).expires > session.expires);
    assert.equal(restarted.session(req).reviewIdentity.started, session.reviewIdentity.started);
    assert.match(headers["Set-Cookie"], /HttpOnly; SameSite=Lax/);
    assert.throws(() => restarted.renew({ headers: { ...req.headers, "x-csrf-token": "wrong" } }, res));
    assert.equal(new Auth(c).session(req).identity, session.identity);
    restarted.logout(req, res);
    assert.equal(new Auth(c).session(req), undefined);
    auth.sessionStore.set("private-session-token", "session", { ...session, expires: Date.now() - 1 });
    assert.equal(new Auth(c).session(req), undefined);
    auth.sessionStore.set("private-session-token", "session", { ...session, started: Date.now() - 9 * 3600000 });
    assert.throws(() => new Auth(c).renew(req, res), /sign in again/);
});

test("failed draft calls retain encrypted arguments and readable diagnostics across restart", (t) => {
    const c = config(t),
        first = new Checkpoints(c, "alice", "failed-build");
    const id = first.capture(
        "template_build_oet",
        {
            composition: "openEHR-EHR-COMPOSITION.encounter.v1",
            title: "Synthetic private draft",
            content: "private-model-source-canary",
        },
        {
            isError: true,
            structuredContent: {
                success: false,
                failure: { code: "MCP_INVALID_ARGUMENTS", message: "Read the current schema." },
            },
        },
    );
    const second = new Checkpoints(c, "alice", "failed-build"),
        summary = second.summary();
    assert.equal(summary.steps[0].failure.code, "MCP_INVALID_ARGUMENTS");
    assert.ok(!JSON.stringify(summary).includes("private-model-source-canary"));
    const retained = JSON.parse(second.read({ id }).content);
    assert.equal(retained.arguments.composition, "openEHR-EHR-COMPOSITION.encounter.v1");
    assert.equal(retained.failure.code, "MCP_INVALID_ARGUMENTS");
    assert.equal(summary.drafts.length, 0);
    assert.throws(() => new Checkpoints(c, "bob", "failed-build").read({ id }), /not found/);
});

test("retained generated outputs have a bounded budget distinct from authoring sources", (t) => {
    const c = config(t),
        journal = new Checkpoints(c, "alice", "large-model");
    const content = "x".repeat(3 * 1048576);
    assert.equal(journal.draft(content, "source.oet"), null);
    const id = journal.draft(content, "templates/opt/model.opt");
    assert.ok(id);
    assert.equal(new Checkpoints(c, "alice", "large-model").getDraft(id).content, content);
    assert.equal(journal.draft("x".repeat(8 * 1048576 + 1), "large.opt"), null);
});

test("session idle expiry defaults to thirty minutes and accepts bounded operator configuration", () => {
    assert.equal(loadConfig({}).sessionSeconds, 1800);
    assert.equal(loadConfig({ CHAT_SESSION_IDLE_SECONDS: "2400" }).sessionSeconds, 2400);
    assert.throws(() => loadConfig({ CHAT_SESSION_IDLE_SECONDS: "0" }), /CHAT_SESSION_IDLE_SECONDS/);
    assert.throws(() => loadConfig({ CHAT_SESSION_IDLE_SECONDS: "28801" }), /CHAT_SESSION_IDLE_SECONDS/);
});
