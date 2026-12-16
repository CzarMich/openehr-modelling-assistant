import { createHash } from "node:crypto";
import { problem } from "./personal-http.mjs";
const hash = (content) => createHash("sha256").update(content).digest("hex");
function result(response) {
    let envelope = response?.structuredContent;
    if (!envelope) {
        try {
            envelope = JSON.parse(response?.content?.find((item) => item.type === "text")?.text);
        } catch {
            throw problem("The native model service returned an incomplete response. Retry inspection.", 503);
        }
    }
    if (response.isError || envelope?.success === false) {
        const code = envelope?.error?.code || "MODEL_INSPECTION_UNAVAILABLE";
        throw problem(
            "Native model inspection could not complete (" +
                code +
                "). Check the source files and exact archetype dependencies. No model was saved.",
            422,
        );
    }
    return envelope?.result || envelope;
}
export async function inspectModel(client, input) {
    const { content, dependencies = [], format = "adl2" } = input;
    if (
        !["oet", "adlt", "opt14", "opt2", "adl2"].includes(format) ||
        typeof content !== "string" ||
        !content.trim() ||
        Buffer.byteLength(content) > 2097152 ||
        !Array.isArray(dependencies) ||
        dependencies.length > 64 ||
        dependencies.some(
            (dep) =>
                !dep ||
                typeof dep.content !== "string" ||
                !/^openEHR-[A-Za-z0-9_.-]+$/.test(dep.identifier || "") ||
                !dep.content.trim() ||
                Buffer.byteLength(dep.content) > 1048576,
        ) ||
        new Set(dependencies.map((dep) => dep.identifier)).size !== dependencies.length ||
        Buffer.byteLength(JSON.stringify(dependencies)) > 6291456
    )
        throw problem("Choose a model up to 2 MiB and up to 64 distinct, exact archetype sources (6 MiB total).", 413);
    const compile = ["oet", "adlt"].includes(format);
    if (!compile && ["opt14", "opt2"].includes(format) && dependencies.length)
        throw problem(
            "An operational template already contains its archetypes. Inspect the OPT without additional dependencies.",
        );
    const operation = compile ? "template_compile" : "model_inspect";
    const catalogue = await client.tools();
    if (!catalogue.some((tool) => tool.name === operation))
        throw problem(
            "Native model inspection is not configured on this modeller. Your source file has not been saved.",
            503,
        );
    const report = result(
        await client.call(operation, {
            content,
            dependencies: dependencies.map(({ identifier, content }) => ({ identifier, content })),
            ...(!compile ? { format } : {}),
        }),
    );
    if (!report || report.content_sha256 !== hash(content))
        throw problem("The inspection does not match the selected source bytes. Reload the model and retry.", 503);
    if (report.valid === true && dependencies.length) {
        const returned = report.dependencies;
        if (
            !Array.isArray(returned) ||
            returned.length !== dependencies.length ||
            dependencies.some(
                (dep) =>
                    returned.filter(
                        (actual) => actual.identifier === dep.identifier && actual.sha256 === hash(dep.content),
                    ).length !== 1,
            )
        )
            throw problem(
                "The inspection does not match the exact archetype dependency revisions. Reload the sources and retry.",
                503,
            );
    }
    const nodes = report.valid === true ? report.inspection?.paths : [];
    if (
        !Array.isArray(nodes) ||
        nodes.length > 20000 ||
        nodes.some(
            (node, index) =>
                !node ||
                node.index !== index ||
                typeof node.path !== "string" ||
                typeof node.rm_type !== "string" ||
                (index === 0
                    ? node.parent_index !== null
                    : !Number.isInteger(node.parent_index) || node.parent_index < 0 || node.parent_index >= index),
        )
    )
        throw problem(
            "The native engine did not provide a complete, reliable model hierarchy. Update the engine and retry.",
            503,
        );
    if (report.valid === true && !nodes.length)
        throw problem("The native engine returned no model nodes. No structure is inferred.", 503);
    if (
        report.output &&
        (typeof report.output.content !== "string" || hash(report.output.content) !== report.output.sha256)
    )
        throw problem("The compiled model failed its output integrity check.", 503);
    if (
        report.web_template &&
        (typeof report.web_template.content !== "string" ||
            hash(report.web_template.content) !== report.web_template.sha256)
    )
        throw problem("The Web Template failed its output integrity check.", 503);
    if (
        report.form_schema &&
        (typeof report.form_schema.content !== "string" ||
            hash(report.form_schema.content) !== report.form_schema.sha256)
    )
        throw problem("The form schema failed its output integrity check.", 503);
    return {
        schema: "modeller-model-view/1",
        source_sha256: hash(content),
        ...(report.form_schema ? { form_schema: report.form_schema } : {}),
        identifier: report.identifier || null,
        rm_release: report.rm_release || null,
        nodes,
        ...(report.web_template ? { web_template: report.web_template } : {}),
        ...(report.web_template_export ? { web_template_export: report.web_template_export } : {}),
        bindings: report.terminology_dependencies || [],
        ...(report.original_ontology
            ? { source_ontology: report.original_ontology, primary_language: report.primary_language }
            : {}),
        validation: Object.fromEntries(
            [
                "valid",
                "status",
                "profile",
                "engine",
                "checks",
                "findings",
                "limitations",
                "unexecuted",
                "language_validation",
                "design_compliance",
                "rm_release_basis",
            ]
                .filter((key) => report[key] !== undefined)
                .map((key) => [key, report[key]]),
        ),
        dependency_hashes: report.dependencies || [],
        compilation_actions: report.compilation_actions || [],
        source_schema: report.oet_schema || null,
        ...(report.output ? { compiled: report.output } : {}),
        clinical_approval: false,
        requirements_coverage: "NOT_ASSESSED",
    };
}
