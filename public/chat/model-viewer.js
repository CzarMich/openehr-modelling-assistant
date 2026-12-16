import { mountModelEditor } from "./model-editor.js";
import { mountModelForm } from "./model-form.js";
import { RM_TYPES, clinicalTypes, typeInfo, interval, buildModelTree, summarizeModel } from "./model-map.mjs";
const $ = (id) => document.getElementById(id);
const el = (tag, text, className) => {
    const node = document.createElement(tag);
    if (text !== undefined) node.textContent = text;
    if (className) node.className = className;
    return node;
};
const controls = ["viewer-open-files", "viewer-add-files", "viewer-file", "viewer-create-model"];
let session = null,
    source = null,
    view = null,
    graph = null,
    localFiles = [],
    selectedIndex = 0;
let inspectedInput = null;
let epoch = 0,
    controller = null,
    busy = false,
    zoom = 1,
    sourceMode = "original";
const collapsed = new Set();
const iconPaths = {
    document: ["M7 3h7l4 4v14H5V3h2", "M14 3v5h5", "M8 12h7M8 16h7"],
    folder: ["M3 6h7l2 3h9v11H3V6Z", "M3 6V4h7l2 2"],
    pulse: ["M3 12h4l3-7 4 14 3-7h4"],
    assessment: ["M8 4H5v17h14V4h-3", "M9 3h6v4H9Z", "m8 14 2 2 5-5"],
    instruction: ["M5 5h9M5 10h9M5 15h5", "m16 13 5 4-5 4", "M12 17h9"],
    action: ["m13 3-9 12h7l-1 6 10-13h-7l1-5Z"],
    identity: ["M3 5h18v15H3Z", "M8 9a2 2 0 1 0 0 4 2 2 0 0 0 0-4", "M5 17c0-3 6-3 6 0M14 10h4M14 14h4"],
    blocks: ["M3 3h7v7H3ZM14 3h7v7h-7ZM3 14h7v7H3ZM14 14h7v7h-7Z"],
    field: ["M3 5h18v14H3Z", "M7 10h2M12 10h5M7 14h10"],
    timeline: ["M5 3v18M5 6h14M5 12h10M5 18h14"],
    context: ["M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18", "m16 8-3 5-5 3 3-5 5-3Z"],
    clock: ["M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18", "M12 7v5l4 2"],
    tree: ["M12 3v7M4 10h16M4 10v6M12 10v6M20 10v6", "M2 16h4v5H2ZM10 16h4v5h-4ZM18 16h4v5h-4Z"],
    list: ["M8 6h13M8 12h13M8 18h13M3 6h1M3 12h1M3 18h1"],
    table: ["M3 4h18v16H3ZM3 10h18M10 4v16"],
    value: ["M4 5h16v14H4Z", "m8 12 3 3 5-6"],
    structure: ["M4 4h16v16H4Z", "M8 8h8M8 12h8M8 16h5"],
};
function icon(type, className = "block-icon") {
    const box = el("span", undefined, className),
        svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("fill", "none");
    svg.setAttribute("stroke", "currentColor");
    svg.setAttribute("stroke-width", "1.65");
    svg.setAttribute("stroke-linecap", "round");
    svg.setAttribute("stroke-linejoin", "round");
    svg.setAttribute("aria-hidden", "true");
    for (const d of iconPaths[typeInfo(type).icon] || iconPaths.structure) {
        const path = document.createElementNS(svg.namespaceURI, "path");
        path.setAttribute("d", d);
        svg.append(path);
    }
    box.append(svg);
    return box;
}
function button(text, action, className) {
    const node = el("button", text, className);
    node.type = "button";
    node.onclick = action;
    return node;
}
function notice(message) {
    $("viewer-notice").textContent = message;
}
function status(text, state = "") {
    $("viewer-status").textContent = text;
    $("viewer-status").dataset.state = state;
}
function selectTab(name) {
    for (const tab of document.querySelectorAll(".viewer-tabs [data-view]")) {
        const active = tab.dataset.view === name;
        tab.setAttribute("aria-selected", String(active));
        tab.tabIndex = active ? 0 : -1;
        $("viewer-" + tab.dataset.view + "-panel").hidden = !active;
    }
}
for (const tab of document.querySelectorAll(".viewer-tabs [data-view]")) {
    tab.onclick = () => selectTab(tab.dataset.view);
    tab.onkeydown = (event) => {
        if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
        event.preventDefault();
        const tabs = [...document.querySelectorAll(".viewer-tabs [data-view]")],
            index = tabs.indexOf(tab);
        const next =
            event.key === "Home"
                ? 0
                : event.key === "End"
                  ? tabs.length - 1
                  : (index + (event.key === "ArrowRight" ? 1 : -1) + tabs.length) % tabs.length;
        tabs[next].focus();
        selectTab(tabs[next].dataset.view);
    };
}
async function request(path, input, signal) {
    const response = await fetch(
        "/chat/api/" + path,
        input === undefined
            ? { signal }
            : {
                  method: "POST",
                  headers: { "Content-Type": "application/json", "X-CSRF-Token": session.csrf },
                  body: JSON.stringify(input),
                  signal,
              },
    );
    if (response.status === 401) document.dispatchEvent(new Event("workspace:session-expired"));
    let data;
    try {
        data = await response.json();
    } catch {
        throw Error("The model service returned an incomplete response. Retry inspection.");
    }
    if (!response.ok) throw Error(data.error || "Model inspection could not complete.");
    return data;
}
function setBusy(value) {
    busy = value;
    $("native-model-viewer").setAttribute("aria-busy", String(value));
    for (const id of controls)
        $(id).disabled = value || !session?.authenticated || (id === "viewer-file" && !localFiles.length);
}
async function work(action) {
    if (!session?.authenticated) {
        notice("Sign in to inspect your model files.");
        return;
    }
    controller?.abort();
    controller = new AbortController();
    const id = ++epoch,
        signal = controller.signal;
    setBusy(true);
    try {
        await action(signal, id);
    } catch (error) {
        if (id === epoch && error.name !== "AbortError") {
            notice(error.message);
            status("Inspection needs attention", "error");
            if (!graph) selectTab("source");
        }
    } finally {
        if (id === epoch) setBusy(false);
    }
}
function formatOf(file) {
    const text = file.content.trimStart();
    if (/<!DOCTYPE/i.test(text)) throw Error("Model files with document type declarations are not supported.");
    if (text.startsWith("<")) {
        const document = new DOMParser().parseFromString(text, "application/xml");
        if (document.querySelector("parsererror"))
            throw Error("This XML could not be parsed. Check the original source.");
        return document.documentElement.namespaceURI === "openEHR/v1/Template" ? "oet" : "opt14";
    }
    if (/^\s*template\b/i.test(text)) return "adlt";
    if (/^\s*operational_template\b/i.test(text)) return "opt2";
    return "adl2";
}
function declaredId(content) {
    return content.match(
        /^\ufeff?(?:\s|--[^\r\n]*(?:\r?\n|$))*(?:archetype|template|operational_template)\b(?:\s*\([^)]*\))?\s+(openEHR-[^\s;]+)/,
    )?.[1];
}
function parentId(content) {
    return content.match(/\bspeciali[sz]e\s+(openEHR-[A-Za-z0-9_.-]+)/)?.[1];
}
function requiredIds(file) {
    const format = formatOf(file);
    if (format === "oet") {
        const document = new DOMParser().parseFromString(file.content, "application/xml");
        return [
            ...new Set([...document.querySelectorAll("[archetype_id]")].map((n) => n.getAttribute("archetype_id"))),
        ];
    }
    if (format === "adlt")
        return [...new Set(file.content.match(/openEHR-[A-Za-z0-9_.-]+/g) || [])].filter(
            (id) => id !== declaredId(file.content),
        );
    return parentId(file.content) ? [parentId(file.content)] : [];
}
function exactDependencies(file, pool) {
    const pending = new Set(requiredIds(file)),
        result = [],
        used = new Set();
    for (const identifier of pending) {
        if (pending.size > 64) throw Error("The model needs more than 64 archetype dependencies.");
        const candidates = pool.filter((item) => item !== file && declaredId(item.content) === identifier);
        if (!candidates.length)
            throw Error("Missing archetype source: " + identifier + ". Add its exact ADL file and retry.");
        if (new Set(candidates.map((item) => item.content)).size > 1)
            throw Error(
                "Different source files declare " + identifier + ". Keep one exact revision before inspection.",
            );
        const content = candidates[0].content;
        if (!used.has(identifier)) {
            result.push({ identifier, content });
            used.add(identifier);
        }
        const parent = parentId(content);
        if (parent) pending.add(parent);
    }
    return result;
}
function reveal(file, local) {
    source = file;
    mountModelForm($("viewer-form"));
    view = null;
    graph = null;
    inspectedInput = null;
    sourceMode = "original";
    collapsed.clear();
    selectedIndex = 0;
    $("model-detail").hidden = false;
    $("model-title").textContent = file.path || file.name;
    $("model-state").textContent = file.status || "LOCAL FILE";
    $("model-revision").textContent = local
        ? "Private inspection · source files are not saved to a repository."
        : "Exact enterprise revision " + (file.revision || "");
    document.querySelector(".model-layout").classList.toggle("viewer-local", local);
    document.querySelector("#model-detail .model-actions").hidden = local;
    $("model-source").textContent = file.content;
    $("viewer-map").replaceChildren(el("div", "Preparing the native model structure…", "viewer-empty"));
    $("viewer-inspector").replaceChildren(el("p", "Select a block after inspection.", "viewer-empty"));
    $("viewer-overview").replaceChildren();
    $("viewer-findings").replaceChildren();
    $("viewer-fingerprint").textContent = "";
    $("viewer-export").disabled = true;
    $("viewer-json").disabled = true;
    $("viewer-source-compiled").disabled = true;
    $("viewer-download-web").disabled = true;
    for (const id of ["viewer-package", "viewer-xlsx", "viewer-csv"]) $(id).disabled = true;
    selectTab("map");
    renderEditor();
    status("Inspecting exact source");
    notice("Reading the source and its exact archetype dependencies…");
}
function renderEditor() {
    const files = [...localFiles];
    for (const dependency of source?.dependencyFiles || [])
        if (!files.some((file) => file.content === dependency.content)) files.push(dependency);
    for (const dependency of inspectedInput?.dependencies || [])
        if (!files.some((file) => declaredId(file.content) === dependency.identifier))
            files.push({
                name: dependency.identifier + ".adl",
                path: dependency.identifier + ".adl",
                content: dependency.content,
            });
    if (source?.content && !files.some((file) => file.content === source.content)) files.push(source);
    mountModelEditor($("viewer-editor"), {
        source,
        view,
        files,
        request,
        download,
        userName: session?.user?.name || "",
        projectOptions: [...$("model-project").options].map((option) => ({ value: option.value, text: option.text })),
        getDependencies: async (content) => {
            const file = { ...source, content };
            return exactDependencies(file, files).map((dependency) => {
                const item = files.find(
                    (file) => declaredId(file.content) === dependency.identifier && file.content === dependency.content,
                );
                const reference = item?.editorBase || item;
                return {
                    ...dependency,
                    ...(reference?.revision
                        ? {
                              path: reference.path,
                              revision: reference.revision,
                              project: reference.project || $("model-project").value,
                          }
                        : {}),
                };
            });
        },
        onApply: async (proposed) => {
            const previous = proposed.newSource ? null : source;
            const name = proposed.filename || previous?.name || "draft.adl";
            const next = {
                ...(previous || {}),
                name,
                path: previous?.path || name,
                content: proposed.content,
                status: "DRAFT",
                enterprise: false,
                editorBase:
                    previous?.editorBase ||
                    (previous?.revision
                        ? {
                              path: previous.path,
                              revision: previous.revision,
                              sha256: previous.sha256 || view?.source_sha256,
                              project: previous.project || $("model-project").value,
                          }
                        : null),
            };
            delete next.revision;
            delete next.sha256;
            delete next.format;
            const existing = localFiles.findIndex((file) => file.path === next.path || file.name === name);
            if (proposed.newSource && existing >= 0)
                throw Error("A loaded source already uses that file name. Choose a distinct identifier.");
            if (existing >= 0) localFiles.splice(existing, 1, next);
            else localFiles.push(next);
            $("viewer-file").replaceChildren(...localFiles.map((file, index) => new Option(file.name, String(index))));
            $("viewer-file").value = String(localFiles.indexOf(next));
            await loadLocal(next);
            if (proposed.notice) notice(proposed.notice);
        },
        onSaved: async (saved) => {
            document.dispatchEvent(new CustomEvent("workspace:studio-source-saved", { detail: saved }));
        },
    });
}
async function inspect(file, dependencies, signal, id) {
    const format = formatOf(file);
    notice(
        ["oet", "adlt"].includes(format)
            ? "Compiling with " + dependencies.length + " exact archetype sources…"
            : "Inspecting the native model structure…",
    );
    const result = await request("model-viewer", { content: file.content, format, dependencies }, signal);
    if (id !== epoch) return;
    view = result;
    inspectedInput = { content: file.content, format, dependencies };
    if (result.validation.valid === true) graph = buildModelTree(result.nodes);
    selectedIndex = 0;
    for (const node of graph?.nodes || []) if (["CLUSTER", "ELEMENT"].includes(node.rm_type)) collapsed.add(node.index);
    const findings = view.validation.findings || [];
    status(
        result.validation.valid === true
            ? findings.length
                ? "Checked · open findings"
                : "Structural checks passed"
            : "Inspection failed",
        result.validation.valid === true ? (findings.length ? "findings" : "pass") : "error",
    );
    notice(
        result.validation.valid === true
            ? "Explore the connected blocks. Requiredness and exclusions come from this exact model; clinical review is separate."
            : "This model did not pass native inspection. Open Findings for the reported reasons; the original source is available.",
    );
    $("viewer-finding-count").textContent = String(findings.length);
    $("viewer-fingerprint").textContent =
        "Source SHA-256 " +
        result.source_sha256 +
        (file.revision ? " · Revision " + file.revision : "") +
        (result.rm_release ? " · RM " + result.rm_release : "");
    $("viewer-export").disabled = false;
    $("viewer-json").disabled = false;
    $("viewer-source-compiled").disabled = !view.compiled;
    $("viewer-download-web").disabled = !view.web_template;
    for (const id of ["viewer-package", "viewer-xlsx", "viewer-csv"]) $(id).disabled = false;
    renderMap();
    renderOverview();
    renderFindings();
    mountModelForm($("viewer-form"), { view, source, request, download });
    renderEditor();
    if (graph) renderInspector(graph.root);
    if (!result.validation.valid) selectTab("findings");
}
async function loadLocal(file) {
    await work(async (signal, id) => {
        document.dispatchEvent(new Event("workspace:viewer-local"));
        reveal(file, true);
        await inspect(file, exactDependencies(file, localFiles), signal, id);
    });
}
async function loadEnterprise({ model, project, artifacts }) {
    await work(async (signal, id) => {
        if (typeof model.content !== "string") {
            source = view = graph = inspectedInput = null;
            mountModelForm($("viewer-form"));
            $("viewer-map").replaceChildren();
            $("viewer-inspector").replaceChildren();
            $("viewer-overview").replaceChildren();
            $("viewer-findings").replaceChildren();
            $("viewer-export").disabled = true;
            $("viewer-json").disabled = true;
            $("viewer-source-compiled").disabled = true;
            $("viewer-download-web").disabled = true;
            for (const id of ["viewer-package", "viewer-xlsx", "viewer-csv"]) $(id).disabled = true;
            status("Original binary file");
            notice("Download this binary artifact to view it in its original application.");
            selectTab("source");
            return;
        }
        const file = { ...model, project, enterprise: true, name: model.path.split("/").at(-1) };
        reveal(file, false);
        const pool = [],
            pending = new Set(requiredIds(file));
        for (const identifier of pending) {
            if (pending.size > 64) throw Error("This model needs more than 64 archetype sources.");
            const candidates = artifacts.filter(
                (item) =>
                    item.path
                        .split("/")
                        .at(-1)
                        .replace(/\.(adl|adls|adlf)$/i, "") === identifier,
            );
            if (candidates.length !== 1)
                throw Error(
                    (candidates.length ? "Ambiguous" : "Missing") +
                        " archetype in this project: " +
                        identifier +
                        ". Open the model with its exact ADL files.",
                );
            const item = candidates[0];
            const data = await request(
                "models/artifact?project=" +
                    encodeURIComponent(project) +
                    "&path=" +
                    encodeURIComponent(item.path) +
                    "&revision=" +
                    encodeURIComponent(item.revision),
                undefined,
                signal,
            );
            if (id !== epoch) return;
            pool.push({ ...data, project, enterprise: true });
            const parent = parentId(data.content);
            if (parent) pending.add(parent);
        }
        file.dependencyFiles = pool;
        await inspect(file, exactDependencies(file, pool), signal, id);
    });
}
function visibleChildren(node) {
    const detailed = $("viewer-rm").checked,
        excluded = $("viewer-excluded").checked,
        result = [],
        pending = [...node.children];
    while (pending.length) {
        const child = pending.shift();
        if (!excluded && interval(child.occurrences)?.max === 0) continue;
        if (detailed || clinicalTypes.has(child.rm_type)) result.push(child);
        else pending.unshift(...child.children);
    }
    return result;
}
function matches(node, query) {
    return [node.label, node.rm_type, node.node_id, node.path, node.archetype].some((value) =>
        String(value || "")
            .toLowerCase()
            .includes(query),
    );
}
function renderMap() {
    const host = $("viewer-map");
    host.replaceChildren();
    if (!graph) {
        host.append(
            el(
                "p",
                "A model map appears after native inspection succeeds. See Findings or open another file.",
                "viewer-empty",
            ),
        );
        return;
    }
    const query = $("viewer-search").value.trim().toLowerCase(),
        included = new Set();
    if (query)
        for (const node of graph.nodes)
            if (matches(node, query)) {
                let current = node;
                while (current && !included.has(current.index)) {
                    included.add(current.index);
                    current = current.parent_index === null ? null : graph.nodes[current.parent_index];
                }
            }
    let rendered = 0,
        limited = false;
    function draw(node, level) {
        if (query && !included.has(node.index)) return null;
        if (++rendered > 600 || level > 64) {
            limited = true;
            return null;
        }
        const branch = el("div", undefined, "model-block"),
            shell = el("div", undefined, "block-shell"),
            header = el("div", undefined, "block-header");
        branch.dataset.type = node.rm_type;
        branch.dataset.selected = String(node.index === selectedIndex);
        branch.dataset.excluded = String(interval(node.occurrences)?.max === 0);
        const choose = button("", () => selectNode(node.index), "block-select"),
            copy = el("span", undefined, "block-copy");
        choose.dataset.nodeIndex = String(node.index);
        choose.id = "viewer-node-" + node.index;
        branch.setAttribute("role", "treeitem");
        branch.setAttribute("aria-labelledby", choose.id);
        branch.setAttribute("aria-level", String(level));
        branch.setAttribute("aria-selected", String(node.index === selectedIndex));
        choose.tabIndex = node.index === selectedIndex ? 0 : -1;
        copy.append(el("span", typeInfo(node.rm_type).label, "block-type"), el("span", node.label, "block-label"));
        choose.append(icon(node.rm_type), copy);
        header.append(choose);
        const children = visibleChildren(node),
            expanded = query ? true : !collapsed.has(node.index);
        if (children.length) {
            branch.setAttribute("aria-expanded", String(expanded));
            choose.setAttribute("aria-expanded", String(expanded));
            const toggle = button(
                expanded ? "−" : "+",
                () => {
                    if (expanded) collapsed.add(node.index);
                    else collapsed.delete(node.index);
                    renderMap();
                },
                "block-toggle",
            );
            toggle.setAttribute("aria-label", (expanded ? "Collapse " : "Expand ") + node.label);
            header.append(toggle);
        }
        shell.append(header);
        const chips = el("div", undefined, "block-chips"),
            limits = interval(node.occurrences);
        if (limits)
            chips.append(
                el(
                    "span",
                    limits.max === 0 ? "Not permitted · 0..0" : limits.label,
                    "block-chip" + (limits.max === 0 ? " excluded" : ""),
                ),
            );
        if (node.locally_required && node.effective_required === false)
            chips.append(el("span", "Conditional", "block-chip conditional"));
        const data = node.children.filter((child) => child.rm_type.startsWith("DV_"));
        for (const value of data) chips.append(el("span", typeInfo(value.rm_type).label, "block-chip"));
        if (chips.childNodes.length) shell.append(chips);
        branch.append(shell);
        if (expanded && children.length) {
            const group = el(
                "div",
                undefined,
                "block-children" + (children.every((child) => child.rm_type === "ELEMENT") ? " block-fields" : ""),
            );
            group.setAttribute("role", "group");
            for (const child of children) {
                const built = draw(child, level + 1);
                if (built) group.append(built);
            }
            branch.append(group);
        }
        return branch;
    }
    const root = draw(graph.root, 1);
    if (root) host.append(root);
    if (!root) host.append(el("p", "No blocks match this search.", "viewer-empty"));
    if (!host.querySelector('.block-select[tabindex="0"]'))
        host.querySelector(".block-select")?.setAttribute("tabindex", "0");
    host.style.zoom = String(zoom);
    $("viewer-map-note").textContent = limited
        ? "The canvas shows up to 600 blocks at once. Collapse groups or search to explore the complete model; the report retains all " +
          graph.nodes.length +
          " nodes."
        : "Connected containers show model structure. Occurrences are local constraints; Conditional marks a required node beneath an optional ancestor.";
    const legend = $("viewer-legend");
    legend.replaceChildren();
    for (const type of Object.keys(RM_TYPES).filter(
        (type) => graph.nodes.some((node) => node.rm_type === type) && clinicalTypes.has(type),
    )) {
        const item = el("span");
        item.append(icon(type, "legend-icon"), document.createTextNode(typeInfo(type).label));
        legend.append(item);
    }
}
function selectNode(index) {
    selectedIndex = index;
    renderMap();
    renderInspector(graph.nodes[index]);
}
function definitionList(values) {
    const list = el("dl");
    for (const [label, value] of values)
        if (value !== undefined && value !== null && value !== "")
            list.append(el("dt", label), el("dd", String(value)));
    return list;
}
function renderInspector(node) {
    const host = $("viewer-inspector");
    host.replaceChildren(icon(node.rm_type), el("h4", node.label));
    host.append(el("p", typeInfo(node.rm_type).label + " · " + node.rm_type));
    if (node.description || node.terminology?.description)
        host.append(el("p", node.description || node.terminology.description));
    host.append(
        definitionList([
            ["Occurrences", interval(node.occurrences)?.label || node.occurrences || "Not declared"],
            [
                "Requiredness",
                node.effective_required === true
                    ? "Required through inspected ancestors"
                    : node.locally_required === true && node.effective_required === false
                      ? "Required only when its optional ancestors are present"
                      : interval(node.occurrences)?.max === 0
                        ? "Excluded by this model"
                        : node.locally_required === false
                          ? "Optional"
                          : "Local constraint; inherited requiredness not reported",
            ],
            ["Node code", node.node_id],
            ["Archetype", node.archetype],
            ["Constraint", node.constraint_kind],
        ]),
    );
    if (node.optional_ancestors?.length) {
        host.append(el("h5", "Optional ancestors"));
        const list = el("ul");
        for (const path of node.optional_ancestors) list.append(el("li", path));
        host.append(list);
    }
    host.append(
        el("h5", "Model path"),
        el("pre", node.path, "viewer-path"),
        button("Copy path", () =>
            navigator.clipboard
                .writeText(node.path)
                .catch(() => notice("Path copying is unavailable in this browser.")),
        ),
    );
    const constraints = [node, ...node.children.filter((child) => child.rm_type.startsWith("DV_"))];
    for (const value of constraints)
        if (value.value_constraints) {
            host.append(el("h5", "Value constraints" + (value !== node ? " · " + typeInfo(value.rm_type).label : "")));
            const entries = [];
            function collect(data, prefix = "") {
                for (const [key, values] of Object.entries(data))
                    for (const item of Array.isArray(values) ? values : [values])
                        if (item && typeof item === "object") collect(item, prefix + key.replaceAll("_", " ") + " / ");
                        else entries.push([prefix + key.replaceAll("_", " "), item]);
            }
            collect(value.value_constraints);
            host.append(definitionList(entries.slice(0, 100)));
            if (entries.length > 100)
                host.append(el("p", "First 100 entries shown. The JSON report retains all inspected constraints."));
        }
    if (node.attributes?.length) {
        host.append(el("h5", "RM attributes"));
        host.append(
            definitionList(
                node.attributes.map((attribute) => [
                    attribute.name,
                    "Existence " +
                        (attribute.existence || "not declared") +
                        (attribute.cardinality ? " · Cardinality " + attribute.cardinality : ""),
                ]),
            ),
        );
    }
    const related = (view.validation.findings || []).filter(
        (finding) => finding.location === node.path || finding.path === node.path,
    );
    if (related.length) {
        host.append(el("h5", "Findings"));
        for (const finding of related) host.append(el("p", finding.message || finding.code));
    }
}
function renderOverview() {
    const host = $("viewer-overview");
    host.replaceChildren();
    if (!view) return;
    const summary = summarizeModel(view),
        metrics = el("div", undefined, "viewer-metrics");
    for (const [value, label] of [
        [summary.clinicalBlocks, "Clinical blocks"],
        [summary.locallyRequired, "Locally required"],
        [summary.optional, "Optional nodes"],
        [summary.excluded, "Excluded nodes"],
        [summary.conditionalRequired, "Conditional required"],
        [summary.findings, "Open findings"],
    ]) {
        const card = el("div", undefined, "viewer-metric");
        card.append(el("strong", String(value)), el("span", label));
        metrics.append(card);
    }
    host.append(metrics);
    const grid = el("div", undefined, "viewer-dashboard-grid"),
        types = el("section", undefined, "viewer-dashboard-card"),
        evidence = el("section", undefined, "viewer-dashboard-card");
    types.append(el("h4", "Model building blocks"));
    const counts = Object.entries(summary.byType).filter(([type]) => clinicalTypes.has(type)),
        maximum = Math.max(1, ...counts.map(([, count]) => count));
    for (const [type, count] of counts) {
        const row = el("div", undefined, "viewer-bar-row"),
            track = el("div", undefined, "viewer-bar-track"),
            bar = el("div", undefined, "viewer-bar");
        bar.style.width = (count / maximum) * 100 + "%";
        track.append(bar);
        row.append(el("span", typeInfo(type).label), track, el("strong", String(count)));
        types.append(row);
    }
    types.append(
        el(
            "p",
            summary.nodes +
                " inspected RM nodes in total. Local occurrence counts do not guarantee presence through optional ancestors.",
        ),
    );
    evidence.append(el("h4", "Validation and review"));
    evidence.append(
        definitionList([
            ["Structural inspection", view.validation.valid ? "Passed within the reported profile" : "Failed"],
            ["Profile", view.validation.profile],
            ["Errors", summary.errors],
            ["Warnings", summary.warnings],
            ["Terminology bindings", summary.bindings],
            ["Requirements coverage", "Not assessed"],
            ["Clinical approval", "Not established by this viewer"],
        ]),
    );
    for (const limitation of view.validation.limitations || []) evidence.append(el("p", limitation));
    grid.append(types, evidence);
    host.append(grid);
    const reuse = el("section", undefined, "viewer-dashboard-card");
    reuse.append(el("h4", "Archetype reuse"));
    const table = el("table", undefined, "viewer-small-table"),
        head = el("tr");
    head.append(el("th", "Archetype"), el("th", "Placements"));
    table.append(head);
    for (const item of summary.archetypes) {
        const row = el("tr");
        row.append(el("td", item.identifier), el("td", String(item.placements)));
        table.append(row);
    }
    reuse.append(table);
    host.append(reuse);
    if (view.validation.checks) {
        const checks = el("section", undefined, "viewer-dashboard-card");
        checks.append(
            el("h4", "Reported checks"),
            definitionList(
                Object.entries(view.validation.checks).map(([name, value]) => [name.replaceAll("_", " "), value]),
            ),
        );
        host.append(checks);
    }
}
function renderFindings() {
    const host = $("viewer-findings");
    host.replaceChildren();
    const findings = view?.validation.findings || [];
    if (!findings.length)
        host.append(
            el(
                "p",
                view?.validation.valid
                    ? "No findings were reported within this inspection profile. Clinical approval and requirements coverage are separate."
                    : "No native findings are available. See the inspection notice and original source.",
                "viewer-notice",
            ),
        );
    for (const finding of findings) {
        const card = el("article", undefined, "viewer-finding");
        card.dataset.severity = finding.severity || "information";
        card.append(
            el("strong", (finding.severity || "Information") + " · " + (finding.code || "Model finding")),
            el("p", finding.message || "See native evidence."),
        );
        const path = finding.location || finding.path;
        if (path) {
            card.append(el("code", path));
            const match = graph?.nodes.find((node) => node.path === path);
            if (match)
                card.append(
                    button("Show block", () => {
                        let current = match;
                        while (current) {
                            collapsed.delete(current.index);
                            current = current.parent_index === null ? null : graph.nodes[current.parent_index];
                        }
                        $("viewer-search").value = "";
                        $("viewer-rm").checked = true;
                        selectTab("map");
                        selectNode(match.index);
                        $("viewer-map")
                            .querySelector('[data-node-index="' + match.index + '"]')
                            ?.scrollIntoView({ block: "nearest" });
                    }),
                );
        }
        if (finding.remediation) card.append(el("p", finding.remediation));
        if (finding.evidence) {
            const details = el("details");
            details.append(el("summary", "Evidence"), el("pre", JSON.stringify(finding.evidence, null, 2)));
            card.append(details);
        }
        host.append(card);
    }
}
function download(content, name, mime) {
    const url = URL.createObjectURL(new Blob([content], { type: mime })),
        link = el("a");
    link.href = url;
    link.download = name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
}
function report() {
    return {
        schema: "modeller-inspection-report/1",
        generated_at: new Date().toISOString(),
        source: { name: source.path || source.name, revision: source.revision || null, sha256: view.source_sha256 },
        summary: summarizeModel(view),
        inspection: view,
    };
}
for (const [id, kind] of [
    ["viewer-package", "package"],
    ["viewer-xlsx", "catalogue_xlsx"],
    ["viewer-csv", "catalogue_csv"],
]) {
    $(id).onclick = async () => {
        if (!inspectedInput || busy) return;
        const expected = view.source_sha256;
        await work(async (signal, requestEpoch) => {
            notice("Rechecking the exact source before preparing your export…");
            const exported = await request("model-export", { ...inspectedInput, export_kind: kind }, signal);
            if (requestEpoch !== epoch || view?.source_sha256 !== expected) return;
            const bytes = Uint8Array.from(atob(exported.content_base64), (character) => character.charCodeAt(0));
            const digest = [...new Uint8Array(await crypto.subtle.digest("SHA-256", bytes))]
                .map((byte) => byte.toString(16).padStart(2, "0"))
                .join("");
            if (digest !== exported.sha256 || bytes.length !== exported.bytes)
                throw Error("The downloaded export failed its integrity check. Retry.");
            download(bytes, exported.filename, exported.mime);
            notice("Export prepared from the exact source. Review Findings for any open validation issues.");
        });
    };
}
$("viewer-download-web").onclick = () => {
    if (view?.web_template)
        download(
            view.web_template.content,
            (view.identifier || "template").replace(/[^A-Za-z0-9_.-]/g, "_") + ".webtemplate.json",
            "application/json",
        );
};
$("viewer-json").onclick = () => {
    if (view) download(JSON.stringify(report(), null, 2), "model-inspection-report.json", "application/json");
};
$("viewer-export").onclick = () => {
    if (!view) return;
    const document = window.document.implementation.createHTMLDocument("Model inspection report");
    const style = document.createElement("style");
    style.textContent =
        "body{font:15px/1.6 system-ui;color:#203647;max-width:1000px;margin:3rem auto;padding:1rem}h1{letter-spacing:-.04em}h2,h3,h4{color:#335d71}dl{display:grid;grid-template-columns:1fr 2fr;gap:.5rem}dd{margin:0;overflow-wrap:anywhere}table{width:100%;border-collapse:collapse;font-size:.85rem}td,th{padding:.5rem;border-bottom:1px solid #dce5eb;text-align:left;overflow-wrap:anywhere}.viewer-metrics{display:flex;flex-wrap:wrap;gap:1rem}.viewer-metric{padding:1rem;background:#f2f6f8;border-radius:10px}.viewer-metric strong{display:block;font-size:2rem}.viewer-metric span{font-size:.8rem}pre{white-space:pre-wrap;overflow-wrap:anywhere}.viewer-bar-track{display:none}button{display:none}.viewer-finding{border-left:3px solid #b5863c;padding:.5rem 1rem;margin:1rem 0}";
    document.head.append(style);
    const title = document.createElement("h1");
    title.textContent = "Model inspection report";
    const name = document.createElement("p");
    name.textContent = source.path || source.name;
    const provenance = document.createElement("p");
    provenance.textContent = $("viewer-fingerprint").textContent + " · Generated " + new Date().toISOString();
    document.body.append(title, name, provenance, $("viewer-overview").cloneNode(true));
    const heading = document.createElement("h2");
    heading.textContent = "Findings";
    document.body.append(heading, $("viewer-findings").cloneNode(true));
    download("<!doctype html>\n" + document.documentElement.outerHTML, "model-inspection-report.html", "text/html");
};
function showSource(mode) {
    sourceMode = mode;
    $("model-source").textContent = mode === "compiled" ? view?.compiled?.content || "" : source?.content || "";
    $("viewer-source-title").textContent =
        mode === "compiled" ? "Compiled OPT · exact generated bytes" : "Original source";
    $("viewer-source-original").setAttribute("aria-pressed", String(mode === "original"));
    $("viewer-source-compiled").setAttribute("aria-pressed", String(mode === "compiled"));
}
$("viewer-source-original").onclick = () => showSource("original");
$("viewer-source-compiled").onclick = () => showSource("compiled");
$("viewer-download-source").onclick = () => {
    if (!source) return;
    download(
        sourceMode === "compiled" ? view.compiled.content : source.content,
        sourceMode === "compiled"
            ? (view.identifier || "compiled-template").replace(/[^A-Za-z0-9_.-]/g, "_") +
                  (view.compiled.format === "opt2_adl" ? ".opt2.adl" : ".opt")
            : source.name || source.path.split("/").at(-1),
        "application/octet-stream",
    );
};
for (const id of ["viewer-search", "viewer-rm", "viewer-excluded"])
    $(id).addEventListener(id === "viewer-search" ? "input" : "change", renderMap);
$("viewer-expand").onclick = () => {
    collapsed.clear();
    renderMap();
};
$("viewer-collapse").onclick = () => {
    for (const node of graph?.nodes || []) if (node.index > 0) collapsed.add(node.index);
    renderMap();
};
function setZoom(value) {
    zoom = Math.min(1.6, Math.max(0.6, value));
    $("viewer-zoom-reset").textContent = Math.round(zoom * 100) + "%";
    $("viewer-map").style.zoom = String(zoom);
}
$("viewer-zoom-out").onclick = () => setZoom(zoom - 0.1);
$("viewer-zoom-in").onclick = () => setZoom(zoom + 0.1);
$("viewer-zoom-reset").onclick = () => setZoom(1);
$("viewer-map").onkeydown = (event) => {
    if (!graph || !["ArrowDown", "ArrowUp", "ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
    const rows = [...$("viewer-map").querySelectorAll(".block-select")],
        current = rows.indexOf(event.target);
    if (current < 0) return;
    event.preventDefault();
    let next = current;
    if (event.key === "ArrowDown") next = Math.min(rows.length - 1, current + 1);
    if (event.key === "ArrowUp") next = Math.max(0, current - 1);
    if (event.key === "Home") next = 0;
    if (event.key === "End") next = rows.length - 1;
    const node = graph.nodes[Number(event.target.dataset.nodeIndex)];
    if (event.key === "ArrowRight") {
        collapsed.delete(node.index);
        renderMap();
        $("viewer-map")
            .querySelector('.block-select[data-node-index="' + node.index + '"]')
            ?.focus();
    } else if (event.key === "ArrowLeft") {
        collapsed.add(node.index);
        renderMap();
        $("viewer-map")
            .querySelector('.block-select[data-node-index="' + node.index + '"]')
            ?.focus();
    } else {
        rows[next].focus();
        selectNode(Number(rows[next].dataset.nodeIndex));
        $("viewer-map")
            .querySelector('[data-node-index="' + selectedIndex + '"]')
            ?.focus();
    }
};
$("viewer-open-files").onclick = $("viewer-add-files").onclick = () => $("viewer-upload").click();
$("viewer-upload").onchange = async () => {
    const uploadEpoch = epoch;
    const uploads = [...$("viewer-upload").files];
    $("viewer-upload").value = "";
    if (!uploads.length) return;
    try {
        const next = [...localFiles];
        for (const file of uploads) {
            if (file.size > 2097152) throw Error("A model file exceeds the 2 MiB limit: " + file.name);
            let content;
            try {
                content = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(await file.arrayBuffer());
            } catch {
                throw Error(
                    "This model is not valid UTF-8: " +
                        file.name +
                        ". Export a UTF-8 source file; the studio will not silently convert its bytes.",
                );
            }
            if (content.includes("\0")) throw Error("Choose text ADL, OET or OPT model files.");
            const old = next.find((item) => item.name === file.name);
            if (old && old.content !== content)
                throw Error(
                    "Two files have the same name but different contents: " + file.name + ". Choose distinct names.",
                );
            if (!old) next.push({ name: file.name, path: file.name, content });
        }
        if (
            next.length > 65 ||
            next.reduce((sum, file) => sum + new TextEncoder().encode(file.content).length, 0) > 8388608
        )
            throw Error("Open up to 65 model files with an 8 MiB total limit.");
        if (uploadEpoch !== epoch || !session?.authenticated)
            throw Error("The sign-in session changed. Choose the files again.");
        localFiles = next;
        $("viewer-file").replaceChildren(...localFiles.map((file, index) => new Option(file.name, String(index))));
        const target = localFiles.findIndex((file) => /\.(oet|opt|adlt)$/i.test(file.name));
        $("viewer-file").value = String(target < 0 ? 0 : target);
        setBusy(false);
        await loadLocal(localFiles[Number($("viewer-file").value)]);
    } catch (error) {
        $("model-detail").hidden = false;
        notice(error.message);
        status("Files need attention", "error");
    }
};
$("viewer-file").onchange = () => loadLocal(localFiles[Number($("viewer-file").value)]);
$("viewer-create-model").onclick = () => {
    if (!session?.authenticated) {
        notice("Sign in to create a model draft.");
        return;
    }
    controller?.abort();
    ++epoch;
    source = view = graph = inspectedInput = null;
    $("model-detail").hidden = false;
    $("model-title").textContent = "New model draft";
    $("model-state").textContent = "DRAFT";
    $("model-revision").textContent = "Create a source locally; choose a save destination when it is ready.";
    document.querySelector(".model-layout").classList.add("viewer-local");
    document.querySelector("#model-detail .model-actions").hidden = true;
    mountModelForm($("viewer-form"));
    renderEditor();
    selectTab("edit");
    setBusy(false);
};
document.addEventListener("workspace:model-selected", (event) => loadEnterprise(event.detail));
let suspendedModelPrincipal = null;
let suspendedModelHidden = true;
function clearPrivateModelState() {
    ++epoch;
    busy = false;
    controller?.abort();
    localFiles = [];
    source = view = graph = inspectedInput = null;
    $("model-source").textContent = "";
    $("viewer-map").replaceChildren();
    $("viewer-inspector").replaceChildren();
    $("viewer-overview").replaceChildren();
    $("viewer-findings").replaceChildren();
    mountModelForm($("viewer-form"));
    $("model-detail").hidden = true;
    $("viewer-file").replaceChildren(new Option("No local files loaded", ""));
    status("Choose a model");
    notice("");
    $("viewer-editor").replaceChildren();
    $("viewer-upload").value = "";
    $("model-metadata").textContent = "";
    suspendedModelPrincipal = null;
}
document.addEventListener("workspace:session", (event) => {
    const previous = session;
    session = event.detail;
    if (previous?.authenticated && !session?.authenticated) {
        if (previous.user?.id) {
            suspendedModelPrincipal = previous.user.id;
            suspendedModelHidden = $("model-detail").hidden;
            ++epoch;
            busy = false;
            controller?.abort();
            $("model-detail").hidden = true;
        } else clearPrivateModelState();
    } else if (session?.authenticated && suspendedModelPrincipal) {
        if (session.user?.id === suspendedModelPrincipal) $("model-detail").hidden = suspendedModelHidden;
        else clearPrivateModelState();
        suspendedModelPrincipal = null;
    } else if (previous?.authenticated && session?.authenticated && previous.user?.id !== session.user?.id) {
        clearPrivateModelState();
    }
    setBusy(busy);
});
fetch("/chat/api/session")
    .then((response) => response.json())
    .then((value) => {
        if (!session) {
            session = value;
            setBusy(false);
        }
    })
    .catch(() => {
        setBusy(false);
    });
