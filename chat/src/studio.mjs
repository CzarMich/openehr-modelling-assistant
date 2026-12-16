import { createHash, createHmac, randomBytes } from "node:crypto";
import { problem } from "./personal-http.mjs";

// Entered form values stay on the private browser transport, outside general MCP and AI context.
export class StudioClient {
    constructor(config, fetcher = fetch) {
        this.config = config;
        this.fetcher = fetcher;
    }
    async request(session, operation, input) {
        if (
            !["form-test", "code-check", "archetype-draft", "template-draft", "binding-patch", "save-source"].includes(
                operation,
            )
        )
            throw problem("Choose a supported studio operation.", 404);
        if (!this.config.reviewEnabled)
            throw problem(
                "The private studio service is not configured. Your test values have not been submitted.",
                503,
            );
        const identity = session.reviewIdentity,
            now = Math.floor(Date.now() / 1000);
        if (
            !identity ||
            now - identity.started >
                (operation === "save-source" ? this.config.reviewSessionSeconds || 900 : this.config.sessionSeconds)
        )
            throw problem("Refresh sign-in before using the studio.", 401);
        const target = "/api/v1/studio/" + operation,
            body = JSON.stringify(input);
        const claims = {
            iss: this.config.origin,
            aud: "openehr-modelling-studio",
            identity_issuer: identity.issuer,
            authentication_issuer: identity.authenticationIssuer || identity.issuer,
            identity_method: identity.method || "interactive_oidc",
            sub: identity.subject,
            tenant: identity.tenant,
            roles: identity.roles,
            project_scopes: identity.projectScopes || [],
            session_started: identity.started,
            iat: now,
            exp: now + 60,
            jti: randomBytes(32).toString("hex"),
            method: "POST",
            target,
            body_sha256: createHash("sha256").update(body).digest("hex"),
        };
        const signing = [{ alg: "HS256", typ: "openehr-studio+jwt", kid: this.config.reviewKeyId }, claims]
            .map((value) => Buffer.from(JSON.stringify(value)).toString("base64url"))
            .join(".");
        const signature = createHmac("sha256", this.config.reviewSigningKey).update(signing).digest("base64url");
        const response = await this.fetcher(new URL(target, this.config.reviewApiOrigin), {
            method: "POST",
            headers: { Authorization: "Bearer " + signing + "." + signature, "Content-Type": "application/json" },
            body,
            redirect: "error",
            signal: AbortSignal.timeout(150000),
        });
        const chunks = [];
        let length = 0;
        for await (const chunk of response.body) {
            length += chunk.length;
            if (length > 8388608) throw problem("The studio response exceeds its limit.", 503);
            chunks.push(chunk);
        }
        let result;
        try {
            result = JSON.parse(Buffer.concat(chunks).toString("utf8"));
        } catch {
            throw problem("The studio service returned an incomplete response. Retry the test.", 503);
        }
        if (!response.ok) {
            const code = /^[A-Z_]{1,100}$/.test(result?.error?.code || "")
                ? result.error.code
                : "STUDIO_SERVICE_FAILED";
            const messages = {
                REVISION_CONFLICT:
                    "This source changed after it was opened. Reload its current revision before saving.",
                STUDIO_UNSAVED_DEPENDENCIES:
                    "Save the exact archetype sources in the selected enterprise project first, or download a complete dependency package.",
                STUDIO_EDIT_AUTHORING_SOURCE_REQUIRED:
                    "Open the authoring source recorded in this build before making changes.",
                STUDIO_ARCHETYPE_ALREADY_EXISTS:
                    "This archetype identifier already exists. Open the existing source or choose a distinct concept identifier.",
                STUDIO_DUPLICATE_ARCHETYPE_ID:
                    "This project already has a source with that archetype identifier. Update its existing path.",
                STUDIO_EXACT_ARCHETYPES_REQUIRED:
                    "Add the exact composition, entry and specialization source files before building this template.",
                STUDIO_MODELLER_PERMISSION_REQUIRED:
                    "Source editing requires a modeller or reviewer role with write access to this project.",
                STUDIO_SAVE_CONFIRMATION_REQUIRED: "Review the exact source change and confirm the draft save.",
                STUDIO_MODEL_IDENTITY_CHANGED:
                    "Existing model identifiers and UIDs are preserved during revision saves. Create a distinct source for a new identity.",
                STUDIO_BINDING_FIELDS_INVALID:
                    "Choose an existing local concept and valid system, version and code values. Remove duplicate bindings for the same concept and terminology.",
                STUDIO_BINDING_PROFILE_UNSUPPORTED:
                    "This binding representation requires the advanced source editor; the source has not been changed.",
                STUDIO_DEPENDENCY_CHANGED:
                    "An archetype source changed after it was loaded. Reload its current revision and preview the template again.",
                STUDIO_SOURCE_FORMAT_REQUIRED: "Choose a source path and extension that match its model format.",
                STUDIO_SYNTHETIC_CONFIRMATION_REQUIRED: "Confirm that these are synthetic test values.",
                STUDIO_TEMPLATE_CHANGED: "The test template changed. Reload the exact model and retry.",
                ENGINE_FORM_INPUT_INVALID:
                    "The test values could not be interpreted by the native form parser. Check field types and required context.",
                INTERACTIVE_REVIEW_AUTHENTICATION_REQUIRED: "Refresh sign-in before using the studio.",
                ENGINE_NOT_CONFIGURED: "The native form validator is not configured on this modeller.",
            };
            throw problem(
                (messages[code] || "The studio could not complete this operation.") + " (" + code + ")",
                [400, 401, 403, 404, 409, 413, 503].includes(response.status) ? response.status : 502,
            );
        }
        return result;
    }
}
