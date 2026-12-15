import { createHash } from "node:crypto";
import XLSX from "xlsx";
import { problem } from "./personal-http.mjs";
const hash = (value) => createHash("sha256").update(value).digest("hex");
const safe = (value) =>
    String(value || "model")
        .replace(/[^A-Za-z0-9_.-]/g, "_")
        .slice(0, 180);
const cell = (value) => {
    const text = value == null ? "" : typeof value === "object" ? JSON.stringify(value) : String(value);
    return /^[=+\-@\t\r\n]/.test(text) ? "'" + text : text;
};
export function nodeCatalogue(view) {
    return [
        [
            "Index",
            "Parent index",
            "Path",
            "Label",
            "RM type",
            "Node code",
            "Archetype",
            "Occurrences",
            "Locally required",
            "Effectively required",
            "Optional ancestors",
            "Value constraints",
        ],
        ...view.nodes.map((n) =>
            [
                n.index,
                n.parent_index,
                n.path,
                n.label,
                n.rm_type,
                n.node_id,
                n.archetype,
                n.occurrences,
                n.locally_required,
                n.effective_required,
                n.optional_ancestors,
                n.value_constraints,
            ].map(cell),
        ),
    ];
}
export function catalogueCsv(view) {
    return (
        "\ufeff" +
        nodeCatalogue(view)
            .map((row) => row.map((v) => '"' + String(v).replaceAll('"', '""') + '"').join(","))
            .join("\r\n") +
        "\r\n"
    );
}
export function exportModel(input, view, kind) {
    if (!["package", "catalogue_xlsx", "catalogue_csv"].includes(kind))
        throw problem("Choose a dependency package, Excel catalogue or CSV catalogue.");
    if (hash(input.content) !== view.source_sha256)
        throw problem("The export does not match the inspected model.", 409);
    const basename = safe(view.identifier);
    let bytes, filename, mime;
    if (kind === "catalogue_csv") {
        bytes = Buffer.from(catalogueCsv(view));
        filename = basename + ".nodes.csv";
        mime = "text/csv";
    } else if (kind === "catalogue_xlsx") {
        const workbook = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet(nodeCatalogue(view)), "Model nodes");
        XLSX.utils.book_append_sheet(
            workbook,
            XLSX.utils.aoa_to_sheet(
                [
                    ["Source SHA-256", view.source_sha256],
                    ["RM release", view.rm_release || "Not reported"],
                    ["Structural validation", String(view.validation.valid)],
                    ["Design compliance", view.validation.design_compliance || "Not established"],
                    ["Clinical approval", "Not established"],
                    ["Requirements coverage", "Not assessed"],
                ].map((row) => row.map(cell)),
            ),
            "Provenance",
        );
        XLSX.utils.book_append_sheet(
            workbook,
            XLSX.utils.aoa_to_sheet([
                ["Severity", "Code", "Location", "Message"],
                ...(view.validation.findings || []).map((f) => [f.severity, f.code, f.location, f.message].map(cell)),
            ]),
            "Findings",
        );
        bytes = XLSX.write(workbook, { type: "buffer", bookType: "xlsx" });
        filename = basename + ".catalogue.xlsx";
        mime = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
    } else {
        const files = [];
        const add = (path, content, role, metadata = {}) => {
            if (files.some((f) => f.path === path)) throw problem("The package has conflicting file names.", 409);
            files.push({ path, content: Buffer.from(content), role, ...metadata });
        };
        const extension = { oet: "oet", adlt: "adlt", opt14: "opt", opt2: "opt2", adl2: "adl" }[input.format || "adl2"];
        add("source/" + basename + "." + extension, input.content, "original-source");
        for (const dep of input.dependencies || [])
            add("archetypes/" + safe(dep.identifier) + ".adl", dep.content, "exact-dependency", {
                identifier: dep.identifier,
            });
        if (view.validation.valid === true && view.compiled)
            add(
                "compiled/" + basename + (view.compiled.format === "opt2_adl" ? ".opt2.adl" : ".opt"),
                view.compiled.content,
                "compiled-operational-template",
                {
                    sha256_expected: view.compiled.sha256,
                },
            );
        if (view.validation.valid === true && view.web_template)
            add("webtemplates/" + basename + ".webtemplate.json", view.web_template.content, "web-template", {
                sha256_expected: view.web_template.sha256,
            });
        add("reports/inspection.json", JSON.stringify(view, null, 2), "inspection-report");
        add("reports/nodes.csv", catalogueCsv(view), "node-catalogue");
        add(
            "README.txt",
            "Model studio export\n\nOriginal source and archetype dependencies retain their exact inspected bytes.\nGenerated exports are included only when available from a valid native build.\nRead reports/inspection.json for open findings, engine/profile details and unexecuted checks.\nStructural validation is not clinical approval or a claim of full design compliance.\nSHA-256 hashes in manifest.json cover every other file in this package.\n",
            "package-instructions",
        );
        for (const f of files)
            if (f.sha256_expected && hash(f.content) !== f.sha256_expected)
                throw problem("A generated export failed its integrity check.", 503);
        const manifest = {
            schema: "modeller-studio-export/1",
            generated_at: new Date().toISOString(),
            source_sha256: view.source_sha256,
            identifier: view.identifier,
            engine: view.validation.engine,
            profile: view.validation.profile,
            rm_release: view.rm_release,
            valid: view.validation.valid,
            design_compliance: view.validation.design_compliance || "NOT_ESTABLISHED",
            clinical_approval: false,
            requirements_coverage: "NOT_ASSESSED",
            source_normalizations: [],
            compilation_actions: view.compilation_actions || [],
            files: files.map(({ content, sha256_expected, ...f }) => ({
                ...f,
                bytes: content.length,
                sha256: hash(content),
            })),
        };
        add("manifest.json", JSON.stringify(manifest, null, 2), "manifest");
        const archive = XLSX.CFB.utils.cfb_new();
        XLSX.CFB.utils.cfb_del(archive, "\u0001Sh33tJ5");
        for (const f of files) XLSX.CFB.utils.cfb_add(archive, f.path, f.content);
        bytes = XLSX.CFB.write(archive, { type: "buffer", fileType: "zip" });
        filename = basename + ".modelling-package.zip";
        mime = "application/zip";
    }
    return { filename, mime, content_base64: bytes.toString("base64"), sha256: hash(bytes), bytes: bytes.length };
}
