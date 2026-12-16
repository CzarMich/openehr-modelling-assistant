import assert from "node:assert/strict";
import { mkdtempSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { once } from "node:events";
import test from "node:test";
import { loadConfig } from "../src/config.mjs";
import { Auth } from "../src/auth.mjs";
import { createApplication } from "../src/server.mjs";

test("configured OIDC is authoritative and does not initialize or accept local accounts", async (t) => {
    const directory = mkdtempSync(join(tmpdir(), "oidc-authoritative-"));
    const config = {
        ...loadConfig({
            CHAT_ENABLED: "true",
            CHAT_PROVIDER_ENCRYPTION_KEY: "cd".repeat(32),
            CHAT_PUBLIC_URL: "http://localhost:8350",
            CHAT_LOCAL_IDENTITY_ENABLED: "true",
            CHAT_OIDC_ISSUER: "https://identity.example.invalid/realms/modeller",
            CHAT_OIDC_CLIENT_ID: "modeller",
            CHAT_OIDC_CLIENT_SECRET: "synthetic-client-secret",
            CHAT_DATA_DIR: directory,
        }),
    };
    assert.equal(config.identityEnabled, false);
    const auth = new Auth(config);
    assert.equal(auth.identityStore, null);
    assert.equal(existsSync(join(directory, "identity")), false, "No local account files are created or reset");
    const server = createApplication(config, { auth });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    config.origin = "http://127.0.0.1:" + server.address().port;
    t.after(async () => {
        server.closeAllConnections();
        await new Promise((resolve) => server.close(resolve));
        rmSync(directory, { recursive: true, force: true });
    });
    const session = await (await fetch(config.origin + "/chat/api/session")).json();
    assert.equal(session.identityEnabled, false);
    assert.equal(session.oidcEnabled, true);
    assert.equal(session.signupEnabled, false);
    assert.equal(session.identitySetupRequired, false);
    const response = await fetch(config.origin + "/chat/auth/local", {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: config.origin },
        body: JSON.stringify({ username: "synthetic@example.invalid", password: "Unused-synthetic-password" }),
    });
    assert.equal(response.status, 503);
    assert.equal(auth.sessions.size, 0);
});
test("standalone mode retains local identity and incomplete OIDC never silently falls back", () => {
    const directory = mkdtempSync(join(tmpdir(), "local-authoritative-"));
    try {
        const config = loadConfig({
            CHAT_ENABLED: "true",
            CHAT_PROVIDER_ENCRYPTION_KEY: "cd".repeat(32),
            CHAT_PUBLIC_URL: "http://localhost:8350",
            CHAT_LOCAL_IDENTITY_ENABLED: "true",
            CHAT_LOCAL_IDENTITY_ENCRYPTION_KEY: "ab".repeat(32),
            CHAT_DATA_DIR: directory,
        });
        assert.equal(config.identityEnabled, true);
        assert.equal(config.issuer, "");
        const auth = new Auth(config);
        assert.ok(auth.identityStore);
        assert.throws(
            () =>
                loadConfig({
                    CHAT_LOCAL_IDENTITY_ENABLED: "true",
                    CHAT_OIDC_ISSUER: "https://identity.example.invalid",
                }),
            /Configure all OIDC/,
        );
    } finally {
        rmSync(directory, { recursive: true, force: true });
    }
});
