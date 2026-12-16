import JSZip from "jszip";
import { DOMParser } from "@xmldom/xmldom";
import { createHash } from "node:crypto";

export const DOCX_EXTRACTION_VERSION = "docx-structure-1";
const W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const children = (node) => Array.from(node?.childNodes || []).filter((n) => n.nodeType === 1);
const is = (node, name) => node.namespaceURI === W && node.localName === name;
const direct = (node, name) => children(node).find((n) => is(n, name));
const attr = (node, name) => node?.getAttributeNS(W, name) || "";
const pad = (n) => String(n).padStart(4, "0");

// Parse document data only: never render imported markup or execute external relationships.
export async function extractDocx(bytes, limit = 240000) {
    const zip = await JSZip.loadAsync(bytes);
    const entry = zip.file("word/document.xml");
    if (!entry || entry._data?.uncompressedSize > 12 * 1024 * 1024) throw new Error("Missing/oversized DOCX body");
    const xml = await entry.async("string");
    if (Buffer.byteLength(xml) > 12 * 1024 * 1024 || /<!DOCTYPE|<!ENTITY/i.test(xml))
        throw new Error("Unsupported DOCX declarations");
    const parse = (xml) => {
        if (Buffer.byteLength(xml) > 12 * 1024 * 1024 || /<!DOCTYPE|<!ENTITY/i.test(xml))
            throw new Error("Unsupported DOCX part");
        let invalid = false;
        const doc = new DOMParser({
            errorHandler: {
                warning: () => {},
                error: () => {
                    invalid = true;
                },
                fatalError: () => {
                    invalid = true;
                },
            },
        }).parseFromString(xml, "text/xml");
        if (invalid) throw new Error("Invalid DOCX part");
        return doc;
    };
    const doc = parse(xml),
        body = doc.getElementsByTagNameNS(W, "body")[0];
    if (!body) throw new Error("Missing DOCX body");
    let text = "",
        paragraphs = 0,
        tables = 0,
        cells = 0,
        nodes = 0,
        truncated = false;
    const append = (line) => {
        if (text.length >= limit) {
            truncated = true;
            return;
        }
        const value = line + "\n";
        if (value.length > limit - text.length) truncated = true;
        text += value.slice(0, limit - text.length);
    };
    const inline = (node) => {
        if (is(node, "t")) return node.textContent;
        if (is(node, "footnoteReference") || is(node, "endnoteReference"))
            return "[" + node.localName + ":" + attr(node, "id") + "]";
        if (is(node, "tab")) return "\t";
        if (is(node, "br") || is(node, "cr")) return "\n";
        if (is(node, "del") || is(node, "moveFrom")) return "";
        return children(node).map(inline).join("");
    };
    const walk = (node, location = "") => {
        if (++nodes > 12000 || text.length >= limit) {
            truncated = true;
            return;
        }
        if (is(node, "p")) {
            const value = inline(node);
            if (value.trim()) {
                const style = attr(direct(direct(node, "pPr"), "pStyle"), "val");
                append(
                    "[" +
                        (location ? location + ":" : "") +
                        "P" +
                        pad(++paragraphs) +
                        (style ? " style=" + style : "") +
                        "] " +
                        value,
                );
            }
        } else if (is(node, "tbl")) {
            const id = "T" + pad(++tables);
            append("[" + id + (location ? " parent=" + location : "") + " BEGIN]");
            children(node)
                .filter((n) => is(n, "tr"))
                .forEach((row, r) => {
                    let col = Number(attr(direct(direct(row, "trPr"), "gridBefore"), "val")) || 0;
                    children(row)
                        .filter((n) => is(n, "tc"))
                        .forEach((cell) => {
                            const properties = direct(cell, "tcPr");
                            const span = Math.max(
                                1,
                                Math.min(1000, Number(attr(direct(properties, "gridSpan"), "val")) || 1),
                            );
                            const merge = direct(properties, "vMerge");
                            const loc = id + ":R" + pad(r + 1) + ":C" + pad(col + 1);
                            cells++;
                            append(
                                "[" +
                                    loc +
                                    " colspan=" +
                                    span +
                                    (merge ? " vmerge=" + (attr(merge, "val") || "continue") : "") +
                                    "]",
                            );
                            children(cell)
                                .filter((n) => !is(n, "tcPr"))
                                .forEach((n) => walk(n, loc));
                            col += span;
                        });
                });
            append("[" + id + " END]");
        } else children(node).forEach((n) => walk(n, location));
    };
    walk(body);
    const parts = [];
    let omittedImages = doc.getElementsByTagNameNS(W, "drawing").length + doc.getElementsByTagNameNS(W, "pict").length;
    let omittedEmbedded = doc.getElementsByTagNameNS(W, "altChunk").length;
    for (const name of Object.keys(zip.files)
        .filter((p) => /^word\/(?:footnotes|endnotes|header\d+|footer\d+)\.xml$/.test(p))
        .sort()) {
        const part = zip.file(name);
        if (!part || part._data?.uncompressedSize > 12 * 1024 * 1024) throw new Error("Oversized DOCX part");
        const parsed = parse(await part.async("string"));
        const root = parsed.documentElement;
        const blocks = /(?:footnotes|endnotes)\.xml$/.test(name)
            ? children(root).filter(
                  (n) =>
                      !["separator", "continuationSeparator", "continuationNotice"].includes(attr(n, "type")) &&
                      n.textContent.trim(),
              )
            : children(root);
        if (!blocks.length) continue;
        parts.push(name);
        append("[PART " + name + " BEGIN]");
        for (const block of blocks) walk(block, name + (attr(block, "id") ? ":id=" + attr(block, "id") : ""));
        append("[PART " + name + " END]");
        omittedImages +=
            parsed.getElementsByTagNameNS(W, "drawing").length + parsed.getElementsByTagNameNS(W, "pict").length;
        omittedEmbedded += parsed.getElementsByTagNameNS(W, "altChunk").length;
    }
    const omitted = [];
    if (omittedImages) omitted.push("images/diagrams");
    if (omittedEmbedded) omitted.push("embedded alternative content");
    const structure = { version: DOCX_EXTRACTION_VERSION, paragraphs, tables, cells, parts, omitted, truncated };
    const note =
        "DOCX logical body and available notes/headers/footers extracted in document order with paragraph and table/row/cell locators; " +
        tables +
        " tables, " +
        cells +
        " cells. Merged cells are identified. Visual pagination/styling is not assessed." +
        (truncated ? " Extraction limit reached; remaining content is unavailable." : "") +
        (omitted.length ? " Not extracted: " + omitted.join(", ") + ". Review those source parts separately." : "");
    return {
        text,
        status: truncated || omitted.length ? "partial" : text.trim() ? "ready" : "no_text",
        note,
        structure,
        extractionVersion: DOCX_EXTRACTION_VERSION,
        textSha256: createHash("sha256").update(text).digest("hex"),
    };
}
