import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import XLSX from "xlsx";
import { inspectModel } from "../src/model-viewer.mjs";
import { exportModel } from "../src/model-exports.mjs";
const hash = (content) => createHash("sha256").update(content).digest("hex");
async function fixture() {
    const f = JSON.parse(readFileSync(new URL("./fixtures/model-viewer/native.json", import.meta.url), "utf8"));
    const input = {
        content: f.source,
        format: "oet",
        dependencies: ["composition", "section", "evaluation", "cluster"].map((name) => {
            const content = readFileSync(
                new URL("../../engine/src/test/resources/legacy/" + name + ".adl", import.meta.url),
                "utf8",
            );
            return { identifier: content.match(/openEHR-[A-Za-z0-9_.-]+/)[0], content };
        }),
    };
    const view = await inspectModel(
        { tools: async () => [{ name: "template_compile" }], call: async () => ({ structuredContent: f.compilation }) },
        input,
    );
    return { input, view };
}
test("dependency ZIP preserves exact source, real generated outputs and independent file hashes", async () => {
    const { input, view } = await fixture();
    const exported = exportModel(input, view, "package"),
        bytes = Buffer.from(exported.content_base64, "base64");
    assert.equal(hash(bytes), exported.sha256);
    const decoded = JSON.parse(
        execFileSync(
            "python3",
            [
                "-c",
                "import sys,zipfile,io,json,base64; z=zipfile.ZipFile(io.BytesIO(sys.stdin.buffer.read())); assert z.testzip() is None; print(json.dumps({n:base64.b64encode(z.read(n)).decode() for n in z.namelist()}))",
            ],
            { input: bytes, maxBuffer: 2097152 },
        ),
    );
    const entries = Object.fromEntries(
        Object.entries(decoded).map(([name, value]) => [name, Buffer.from(value, "base64")]),
    );
    const manifest = JSON.parse(entries["manifest.json"]);
    assert.equal(Object.keys(entries).length, manifest.files.length + 1);
    assert.equal(manifest.clinical_approval, false);
    assert.equal(manifest.requirements_coverage, "NOT_ASSESSED");
    assert.deepEqual(manifest.source_normalizations, []);
    assert.deepEqual(manifest.compilation_actions, view.compilation_actions);
    for (const file of manifest.files) {
        assert.equal(hash(entries[file.path]), file.sha256, file.path);
        assert.equal(entries[file.path].length, file.bytes);
        assert.ok(!file.path.split("/").includes(".."));
    }
    assert.equal(entries[manifest.files.find((f) => f.role === "original-source").path].toString(), input.content);
    for (const dep of input.dependencies)
        assert.equal(entries[manifest.files.find((f) => f.identifier === dep.identifier).path].toString(), dep.content);
    assert.equal(
        entries[manifest.files.find((f) => f.role === "web-template").path].toString(),
        view.web_template.content,
    );
    assert.equal(
        entries[manifest.files.find((f) => f.role === "compiled-operational-template").path].toString(),
        view.compiled.content,
    );
});
test("Excel and CSV catalogues preserve native paths, exclusions, reasons and inert text", async () => {
    const { input, view } = await fixture();
    view.nodes[0].label = '=HYPERLINK("https://example.test")';
    view.validation.findings.push({
        severity: "warning",
        code: "EXAMPLE_OPEN_FINDING",
        location: "/content",
        message: "Review the optional ancestor.",
    });
    const exported = exportModel(input, view, "catalogue_xlsx");
    const workbook = XLSX.read(Buffer.from(exported.content_base64, "base64"), { type: "buffer" });
    assert.deepEqual(workbook.SheetNames, ["Model nodes", "Provenance", "Findings"]);
    const rows = XLSX.utils.sheet_to_json(workbook.Sheets["Model nodes"], { header: 1 });
    assert.equal(rows[1][2], view.nodes[0].path);
    assert.equal(rows[1][3], "'" + view.nodes[0].label);
    for (const sheet of Object.values(workbook.Sheets))
        for (const [key, value] of Object.entries(sheet)) if (!key.startsWith("!")) assert.equal(value.f, undefined);
    assert.ok(XLSX.utils.sheet_to_csv(workbook.Sheets.Findings).includes("EXAMPLE_OPEN_FINDING"));
    const csv = Buffer.from(exportModel(input, view, "catalogue_csv").content_base64, "base64").toString();
    assert.ok(csv.includes("\"'=HYPERLINK("));
    assert.ok(csv.includes(view.nodes.at(-1).path));
    assert.throws(() => exportModel({ ...input, content: "changed" }, view, "package"), /does not match/);
    assert.throws(() => exportModel(input, view, "invented-format"), /Choose/);
});
test("invalid models export their original evidence without presenting generated outputs as validated", async () => {
    const { input, view } = await fixture();
    view.validation.valid = false;
    const exported = exportModel(input, view, "package");
    const archive = XLSX.CFB.read(Buffer.from(exported.content_base64, "base64"), { type: "buffer" });
    assert.ok(archive.FullPaths.some((path) => path.includes("inspection.json")));
    assert.ok(!archive.FullPaths.some((path) => path.includes("/compiled/") || path.includes("/webtemplates/")));
});
