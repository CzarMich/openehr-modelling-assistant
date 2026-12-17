import { modellingError } from "./tool-failures.mjs";
export const WRITE_TOOLS = new Set([
    "model_traceability_save",
    "governance_prepare",
    "governance_validate",
    "governance_request_review",
    "governance_reopen_draft",
    "model_project_create",
    "model_artifact_save",
    "model_artifact_import",
    "template_compile_project",
    "model_branch_create",
    "model_review_request",
    "terminology_catalogue_save",
    "terminology_binding_plan_save",
]);
export const READ_TOOLS = new Set([
    "model_traceability_get",
    "model_traceability_explain",
    "model_traceability_requirement",
    "governance_get",
    "governance_list",
    "ckm_sources",
    "ckm_archetype_search",
    "ckm_federated_search",
    "ckm_archetype_get",
    "ckm_template_search",
    "ckm_template_get",
    "guide_search",
    "guide_get",
    "guide_adl_idiom_lookup",
    "examples_search",
    "examples_get",
    "type_specification_search",
    "type_specification_get",
    "terminology_resolve",
    "model_repository_info",
    "model_repository_branches",
    "model_repository_diff",
    "model_review_get",
    "model_projects",
    "model_project_get",
    "model_artifact_get",
    "model_import_inspect",
    "model_artifact_provenance",
    "model_artifact_history",
    "model_requirements_coverage",
    "model_validate",
    "model_diff",
    "template_build_oet",
    "archetype_draft",
    "model_draft_revise",
    "model_qa",
    "archetype_validate",
    "template_validate",
    "template_compile",
    "opt_validate",
    "model_inspect",
    "aql_validate",
    "aql_explain",
    "model_generate_aql",
    "cdr_connection_list",
    "cdr_connection_test",
    "cdr_capabilities",
    "aql_execute",
    "aql_history",
    "aql_saved_list",
    "aql_saved_get",
    "aql_saved_save",
    "model_project_qa",
    "terminology_capabilities",
    "terminology_lookup",
    "terminology_validate_code",
    "terminology_expand",
    "terminology_translate",
    "terminology_resource_search",
    "terminology_resource_get",
    "terminology_binding_validate",
    "terminology_diff",
    "terminology_manifest",
    "model_terminology_inspect",
    "terminology_binding_plan",
    "terminology_binding_plan_get",
    "terminology_catalogue_get",
    "terminology_catalogue_search",
    "terminology_catalogue_lookup",
    "terminology_catalogue_validate",
    "terminology_catalogue_expand",
    "terminology_catalogue_translate",
]);
export class McpClient {
    constructor(config, signal) {
        this.config = config;
        this.signal = signal;
        this.sequence = 0;
        this.session = null;
        this.protocolVersion = "2025-03-26";
        this.initialized = false;
    }
    async rpc(method, params, notification = false) {
        const id = ++this.sequence,
            headers = { "Content-Type": "application/json", Accept: "application/json, text/event-stream" };
        if (this.config.mcpKey) headers[this.config.mcpKeyHeader] = this.config.mcpKey;
        if (this.session) headers["Mcp-Session-Id"] = this.session;
        if (this.initialized) headers["MCP-Protocol-Version"] = this.protocolVersion;
        const response = await fetch(this.config.mcpUrl, {
            method: "POST",
            headers,
            body: JSON.stringify({ jsonrpc: "2.0", ...(notification ? {} : { id }), method, params }),
            signal: AbortSignal.any([
                this.signal,
                AbortSignal.timeout(
                    method === "tools/call" &&
                        [
                            "modelling_engine",
                            "template_build_oet",
                            "template_compile",
                            "template_validate",
                            "archetype_validate",
                            "opt_validate",
                        ].includes(params?.name)
                        ? 650000
                        : 60000,
                ),
            ]),
            redirect: "error",
        });
        if (!response.ok)
            throw modellingError(
                "MCP_HTTP_" + response.status,
                "The modelling service returned HTTP " + response.status + ". No successful tool result was received.",
                { status: response.status },
            );
        this.session = response.headers.get("mcp-session-id") || this.session;
        if (!response.body) {
            if (notification && response.status === 202) return {};
            throw modellingError(
                "MCP_EMPTY_RESPONSE",
                "The modelling service returned an empty response. Inspect retained drafts before retrying.",
            );
        }
        const modelReport =
            method === "tools/call" &&
            [
                "template_build_oet",
                "template_compile",
                "template_validate",
                "archetype_validate",
                "opt_validate",
                "model_inspect",
            ].includes(params?.name);
        const responseLimit = (modelReport ? 64 : 16) * 1024 * 1024;
        const reader = response.body.getReader();
        let size = 0,
            parts = [];
        while (true) {
            let chunk;
            try {
                chunk = await reader.read();
            } catch (error) {
                if (this.signal?.aborted || error.name === "TimeoutError") throw error;
                throw modellingError(
                    "MCP_RESPONSE_INTERRUPTED",
                    "The modelling connection ended before the complete result arrived. Retain the exact source and inspect service diagnostics; no successful build is confirmed.",
                    { stage: "transport", status: 502 },
                );
            }
            const { done, value } = chunk;
            if (done) break;
            size += value.length;
            if (size > responseLimit) {
                await reader.cancel();
                throw modellingError(
                    "MCP_RESPONSE_LIMIT",
                    "The modelling response exceeded its bounded transport budget. Retain the exact source and choose a recovery option; do not remove required model entries to reduce its size.",
                    { stage: "transport", status: 413 },
                );
            }
            parts.push(value);
        }
        if (notification) return {};
        const text = Buffer.concat(parts).toString("utf8");
        const result = text.trim().startsWith("{")
            ? JSON.parse(text)
            : text
                  .split("\n")
                  .filter((line) => line.startsWith("data:") && line.slice(5).trim())
                  .map((line) => JSON.parse(line.slice(5)))
                  .find((item) => item.id === id);
        if (!result || result.jsonrpc !== "2.0" || result.id !== id)
            throw modellingError(
                "MCP_INVALID_RESPONSE",
                "The modelling service returned an invalid protocol response. Its tool outcome is unconfirmed.",
                { stage: "protocol" },
            );
        if (result.error) {
            const invalid = result.error.code === -32602,
                missing = result.error.code === -32601,
                internal = result.error.code === -32603;
            throw modellingError(
                invalid
                    ? "MCP_INVALID_ARGUMENTS"
                    : missing
                      ? "MCP_TOOL_UNAVAILABLE"
                      : internal
                        ? "MCP_SERVER_INTERNAL_ERROR"
                        : "MCP_TOOL_REQUEST_FAILED",
                invalid
                    ? "The modelling tool rejected its arguments. Read its current schema, correct the inputs and rebuild."
                    : missing
                      ? "The requested modelling tool is unavailable. Refresh the tool catalogue and check the configured service."
                      : internal
                        ? "The modelling service failed internally before returning a confirmed result. Retain the full source and inspect service diagnostics and resource budgets; this is not a compiler finding."
                        : "The modelling service rejected the tool request. Inspect the retained failure checkpoint and service status.",
                { status: invalid ? 400 : missing ? 404 : internal ? 500 : 503, stage: "protocol" },
            );
        }
        return result.result;
    }
    async tools() {
        if (this.catalogue) return this.catalogue;
        const initialized = await this.rpc("initialize", {
            protocolVersion: "2025-11-25",
            capabilities: {},
            clientInfo: { name: "openehr-browser-chat", version: "1.0" },
        });
        if (!["2025-03-26", "2025-06-18", "2025-11-25"].includes(initialized.protocolVersion))
            throw new Error("Unsupported modelling protocol version");
        this.protocolVersion = initialized.protocolVersion;
        this.initialized = true;
        await this.rpc("notifications/initialized", {}, true);
        const tools = [];
        const cursors = new Set();
        let cursor;
        do {
            const result = await this.rpc("tools/list", cursor ? { cursor } : {});
            tools.push(...result.tools);
            cursor = result.nextCursor;
            if (tools.length > 100 || cursors.size >= 100 || (cursor && cursors.has(cursor)))
                throw new Error("Tool catalogue too large or pagination did not advance");
            if (cursor) cursors.add(cursor);
        } while (cursor);
        this.catalogue = tools.filter(
            (tool) => READ_TOOLS.has(tool.name) || (this.config.allowWrites && WRITE_TOOLS.has(tool.name)),
        );
        return this.catalogue;
    }
    async close() {
        if (!this.session) return;
        const session = this.session;
        this.session = null;
        try {
            const response = await fetch(this.config.mcpUrl, {
                method: "DELETE",
                headers: {
                    "Mcp-Session-Id": session,
                    "MCP-Protocol-Version": this.protocolVersion,
                    ...(this.config.mcpKey ? { [this.config.mcpKeyHeader]: this.config.mcpKey } : {}),
                },
                signal: AbortSignal.timeout(3000),
                redirect: "error",
            });
            await response.body?.cancel();
        } catch {
            // Expiry remains the fallback if the server is unreachable during cleanup.
        }
    }
    async call(name, args) {
        if (!READ_TOOLS.has(name) && !(this.config.allowWrites && WRITE_TOOLS.has(name)))
            throw new Error("Tool is not available");
        await this.tools();
        try {
            return await this.rpc("tools/call", { name, arguments: args });
        } catch (error) {
            const interrupted =
                error.code === "MCP_RESPONSE_INTERRUPTED" ||
                ["UND_ERR_SOCKET", "ECONNRESET", "EPIPE"].includes(error.cause?.code);
            const readOnly =
                READ_TOOLS.has(name) && !WRITE_TOOLS.has(name) && !/_(save|create|run|execute|import)$/.test(name);
            if (!interrupted || !readOnly || this.signal?.aborted) throw error;
            // A single replay of a pure read can recover a broken connection.
            // Writes, cancellations, timeouts and server errors are never replayed.
            const response = await this.rpc("tools/call", { name, arguments: args });
            return {
                ...response,
                _meta: {
                    ...response._meta,
                    modivaraTransportRecovery: { attempts: 2, code: "MCP_RESPONSE_INTERRUPTED" },
                },
            };
        }
    }
}
