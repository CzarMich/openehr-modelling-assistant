const el = (tag, text, className) => {
    const node = document.createElement(tag);
    if (text !== undefined) node.textContent = text;
    if (className) node.className = className;
    return node;
};
const button = (text, action) => {
    const node = el("button", text, "secondary-button");
    node.type = "button";
    node.onclick = action;
    return node;
};
const hash = async (text) =>
    [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)))]
        .map((byte) => byte.toString(16).padStart(2, "0"))
        .join("");
const declaredId = (content) =>
    content?.match(
        /^\ufeff?(?:\s|--[^\r\n]*(?:\r?\n|$))*archetype\b(?:\s*\([^)]*\))?\s+(openEHR-[A-Za-z0-9_.-]+)/,
    )?.[1];
let controller = null;
export function mountModelEditor(
    host,
    {
        source = null,
        view = null,
        files = [],
        request,
        download,
        onApply,
        onSaved,
        getDependencies,
        projectOptions = [],
        userName = "",
    } = {},
) {
    controller?.abort();
    controller = new AbortController();
    const signal = controller.signal;
    host.replaceChildren();
    if (!request) {
        host.append(el("p", "Open a model source or create a new draft.", "viewer-empty"));
        return;
    }
    const state = el("p", "Source edits remain drafts until you explicitly save a revision.", "studio-editor-status");
    state.setAttribute("role", "status");
    state.setAttribute("aria-live", "polite");
    let busy = false;
    const run = async (action) => {
        if (busy) return;
        busy = true;
        host.setAttribute("aria-busy", "true");
        try {
            await action();
        } catch (error) {
            if (!signal.aborted) state.textContent = error.message;
        } finally {
            busy = false;
            host.setAttribute("aria-busy", "false");
        }
    };
    const heading = el("div", undefined, "studio-form-heading");
    heading.append(el("h3", "Authoring and review"));
    host.append(heading, state);
    const creators = el("div", undefined, "studio-creators");
    function input(parent, labelText, value = "", type = "text") {
        const label = el("label", labelText),
            control = el(type === "textarea" ? "textarea" : "input");
        if (type !== "textarea") control.type = type;
        control.value = value;
        label.append(control);
        parent.append(label);
        return control;
    }
    const archetype = el("details", undefined, "studio-editor-create");
    archetype.append(el("summary", "Create an archetype draft"));
    const aform = el("div", undefined, "studio-form-fields"),
        name = input(aform, "Archetype name"),
        concept = input(aform, "Concept identifier");
    name.oninput = () => {
        if (!concept.dataset.edited)
            concept.value = name.value
                .toLowerCase()
                .replace(/[^a-z0-9]+/g, "_")
                .replace(/^_|_$/g, "");
    };
    concept.oninput = () => (concept.dataset.edited = "true");
    const typeLabel = el("label", "RM type"),
        type = el("select");
    for (const rm of [
        "CLUSTER",
        "OBSERVATION",
        "EVALUATION",
        "INSTRUCTION",
        "ACTION",
        "ADMIN_ENTRY",
        "SECTION",
        "COMPOSITION",
        "ELEMENT",
    ])
        type.append(new Option(rm.replaceAll("_", " "), rm));
    typeLabel.append(type);
    aform.append(typeLabel);
    const author = input(aform, "Original author", userName),
        purpose = input(aform, "Concept description", "", "textarea");
    archetype.append(
        aform,
        el(
            "p",
            "The studio assigns a new UID, an openEHR v0 identifier and a SHA-256 source checksum. The initial shell is unconstrained; use the assistant and source editor to add clinical fields and initial bindings.",
            "studio-form-intro",
        ),
    );
    archetype.append(
        button("Create archetype draft", () =>
            run(async () => {
                state.textContent = "Creating and checking the new source…";
                const created = await request(
                    "studio/archetype-draft",
                    {
                        name: name.value,
                        conceptId: concept.value,
                        rmType: type.value,
                        description: purpose.value,
                        author: author.value,
                        language: "en",
                        knownIdentifiers: files.map((file) => declaredId(file.content)).filter(Boolean),
                    },
                    signal,
                );
                if (signal.aborted) return;
                await onApply({
                    content: created.content,
                    filename: created.filename,
                    newSource: true,
                    notice: created.notice,
                });
            }),
        ),
    );
    const template = el("details", undefined, "studio-editor-create");
    template.append(el("summary", "Create a template draft"));
    const tform = el("div", undefined, "studio-form-fields"),
        tname = input(tform, "Template name");
    const rootLabel = el("label", "Composition archetype"),
        root = el("select");
    root.append(new Option("Choose a loaded composition source", ""));
    const available = new Map();
    let ambiguous = false;
    for (const file of files) {
        const id = declaredId(file.content);
        if (!id) continue;
        if (available.has(id) && available.get(id).content !== file.content) ambiguous = true;
        else available.set(id, file);
    }
    for (const id of available.keys()) if (id.includes("-COMPOSITION.")) root.append(new Option(id, id));
    rootLabel.append(root);
    tform.append(rootLabel);
    const entries = el("fieldset", undefined, "studio-template-entries");
    entries.append(el("legend", "Entry archetypes"));
    const selectedEntries = [];
    for (const id of available.keys())
        if (/-(OBSERVATION|EVALUATION|INSTRUCTION|ACTION|ADMIN_ENTRY)\./.test(id)) {
            const label = el("label"),
                check = el("input");
            check.type = "checkbox";
            label.append(check, document.createTextNode(id));
            entries.append(label);
            selectedEntries.push({ id, check });
        }
    template.append(
        tform,
        entries,
        el(
            "p",
            "Load the exact composition and entry ADL sources first. The native compiler checks their constraints and inherited dependencies. Nested placements can be edited in the OET source.",
            "studio-form-intro",
        ),
    );
    template.append(
        button("Create template draft", () =>
            run(async () => {
                if (ambiguous)
                    throw Error(
                        "Different loaded files declare the same archetype identifier. Resolve their revisions first.",
                    );
                state.textContent = "Building an OET from exact loaded sources…";
                const created = await request(
                    "studio/template-draft",
                    {
                        name: tname.value,
                        composition: root.value,
                        entries: selectedEntries.filter((item) => item.check.checked).map((item) => item.id),
                        archetypes: [...available].map(([identifier, file]) => ({ identifier, content: file.content })),
                    },
                    signal,
                );
                if (signal.aborted) return;
                await onApply({ content: created.content, filename: created.filename, newSource: true });
            }),
        ),
    );
    creators.append(archetype, template);
    host.append(creators);
    if (!source?.content) return;
    const original = source.content,
        base = source.editorBase || {
            project: source.project,
            path: source.path,
            revision: source.revision,
            sha256: source.sha256 || view?.source_sha256,
        };
    const areaLabel = el("label", "Model source"),
        area = el("textarea");
    area.id = "studio-source-editor";
    area.spellcheck = false;
    area.value = original;
    const initial = area.value;
    const content = () =>
        area.value === initial
            ? original
            : original.includes("\r\n") && !original.replaceAll("\r\n", "").includes("\n")
              ? area.value.replaceAll("\n", "\r\n")
              : area.value;
    areaLabel.htmlFor = area.id;
    const actions = el("div", undefined, "studio-form-toolbar");
    const preview = button("Validate and preview changes", () =>
        run(async () => {
            state.textContent = "Checking the edited source and rebuilding its model…";
            await onApply({ content: content(), filename: source.name || source.path.split("/").at(-1) });
        }),
    );
    const downloadSource = button("Download source draft", () =>
        download(content(), source.name || source.path.split("/").at(-1), "application/octet-stream"),
    );
    actions.append(preview, downloadSource);
    host.append(actions, areaLabel, area);
    const baseNote = el(
        "p",
        base.revision ? "Based on revision " + base.revision : "Unsaved source · no repository revision",
        "studio-form-intro",
    );
    host.append(baseNote);
    const savePanel = el("details", undefined, "studio-editor-save");
    savePanel.append(el("summary", "Save a versioned source draft"));
    const fields = el("div", undefined, "studio-form-fields"),
        projectLabel = el("label", "Enterprise project"),
        project = el("select");
    project.append(new Option("Choose the enterprise project", ""));
    for (const item of projectOptions) if (item.value) project.append(new Option(item.text, item.value));
    project.value = base.project || "";
    projectLabel.append(project);
    fields.append(projectLabel);
    const suggested = base.path?.includes("/")
        ? base.path
        : (view?.compiled
              ? "templates/oet/"
              : original.trimStart().startsWith("<")
                ? "templates/opt/"
                : "archetypes/") + (source.name || source.path.split("/").at(-1));
    const path = input(fields, "Source path", suggested);
    const acknowledgementLabel = el("label", undefined, "studio-synthetic-confirmation"),
        acknowledgement = el("input");
    acknowledgement.type = "checkbox";
    acknowledgementLabel.append(
        acknowledgement,
        document.createTextNode("I reviewed this source change and destination"),
    );
    const save = button("Save source revision", () =>
        run(async () => {
            if (area.value !== initial) throw Error("Preview the edited source before saving its revision.");
            if (!view?.validation.valid)
                throw Error(
                    "The source must pass its structural checks before an enterprise save. You can still download the draft.",
                );
            if (!project.value) throw Error("Choose the enterprise project for this save.");
            if (!acknowledgement.checked) throw Error("Review and confirm the exact source change and destination.");
            const deps = await getDependencies(content());
            const sourceFormat =
                source.format ||
                (/^\ufeff?\s*</.test(content())
                    ? view.compiled
                        ? "oet"
                        : "opt14"
                    : /^\ufeff?\s*template\b/.test(content())
                      ? "adlt"
                      : /^\ufeff?\s*operational_template\b/.test(content())
                        ? "opt2"
                        : "adl2");
            state.textContent = "Saving the checked source as a new draft revision…";
            const saved = await request(
                "studio/save-source",
                {
                    project: project.value,
                    path: path.value,
                    expectedRevision: base.revision || null,
                    baseSha256: base.sha256 || (await hash(original)),
                    content: content(),
                    format: sourceFormat,
                    dependencies: deps,
                    confirmed: true,
                    sourceSha256: await hash(content()),
                },
                signal,
            );
            if (!saved.saved)
                throw Error("The fresh source validation did not pass. Review its findings before saving.");
            if (signal.aborted) return;
            state.textContent =
                "Source draft saved as revision " +
                saved.artifact.revision +
                ". Rebuild saved outputs before publication.";
            await onSaved({ artifact: saved.artifact, project: project.value });
        }),
    );
    area.oninput = () => {
        acknowledgement.checked = false;
        save.disabled = area.value !== initial;
    };
    project.onchange = path.oninput = () => (acknowledgement.checked = false);
    savePanel.append(
        fields,
        acknowledgementLabel,
        save,
        el(
            "p",
            "This saves the source to the enterprise project you choose. It does not publish or approve the model. The assistant’s confirmed save workflow continues to use your selected Git repository when configured.",
            "studio-form-intro",
        ),
    );
    host.append(savePanel);
    if (view?.source_ontology) {
        const ontology = view.source_ontology,
            primary = view.primary_language || "en";
        const terms = ontology.termDefinitions?.[primary]?.items || {};
        const rows = [];
        for (const [group, bindings] of Object.entries(ontology.termBindings || {}))
            for (const [localCode, value] of Object.entries(bindings.items || {}))
                rows.push({
                    group,
                    system: value.terminologyId || group,
                    version: value.terminologyVersion || "",
                    localCode,
                    code: value.codeString || "",
                    uri: value.uri,
                });
        const panel = el("details", undefined, "studio-editor-bindings");
        panel.append(el("summary", "Review concept terminology bindings"));
        panel.append(
            el(
                "p",
                "The agent prepares initial bindings during modelling. Review changes here when needed. These describe concept meaning; permitted answers and value-set constraints remain in the model source.",
                "studio-form-intro",
            ),
        );
        const list = el("div", undefined, "studio-binding-list"),
            controls = [];
        function addBinding(value = {}) {
            const row = el("fieldset", undefined, "studio-binding-row"),
                legend = el("legend", "Concept binding"),
                grid = el("div", undefined, "studio-form-fields");
            row.append(legend, grid);
            const localLabel = el("label", "Local concept"),
                local = el("select");
            for (const [code, term] of Object.entries(terms))
                local.append(new Option((term.text || code) + " · " + code, code));
            local.value = value.localCode || Object.keys(terms)[0] || "";
            localLabel.append(local);
            grid.append(localLabel);
            const system = input(grid, "Code system", value.system || ""),
                version = input(grid, "Code system version", value.version || ""),
                code = input(grid, "External code", value.code || "");
            const status = el("p", "Not checked against a terminology server", "studio-binding-status");
            const check = button("Check code", () =>
                run(async () => {
                    status.textContent = "Checking the code with the configured terminology server…";
                    const checked = await request(
                        "studio/code-check",
                        {
                            system: system.value,
                            code: code.value,
                            ...(version.value ? { codeSystemVersion: version.value } : {}),
                        },
                        signal,
                    );
                    status.textContent =
                        checked.valid === true
                            ? "Code accepted by the terminology server. " +
                              (checked.version_confirmed ? "Version confirmed." : "Review the returned version.")
                            : checked.valid === false
                              ? "The terminology server rejected this code."
                              : "Terminology verification is incomplete.";
                    const evidence = el("pre", JSON.stringify(checked, null, 2));
                    status.replaceChildren(document.createTextNode(status.textContent), evidence);
                }),
            );
            const item = {
                row,
                local,
                system,
                version,
                code,
                group: value.group,
                originalSystem: value.system,
                uri: value.uri,
            };
            for (const field of [local, system, version, code])
                field.oninput = () => (status.textContent = "Binding changed · check this code again");
            row.append(
                status,
                check,
                button("Remove binding", () => {
                    row.remove();
                    controls.splice(controls.indexOf(item), 1);
                }),
            );
            list.append(row);
            controls.push(item);
        }
        for (const row of rows) addBinding(row);
        panel.append(
            list,
            button("Add concept binding", () => addBinding()),
            button("Preview binding changes", () =>
                run(async () => {
                    if (area.value !== initial)
                        throw Error("Preview the source edits first, then review its current binding table.");
                    if (controls.some((item) => item.uri))
                        throw Error("This binding representation requires the advanced source editor.");
                    const bindings = controls.map((item) => ({
                        group:
                            item.system.value === item.originalSystem
                                ? item.group || item.system.value
                                : item.system.value,
                        system: item.system.value,
                        version: item.version.value,
                        localCode: item.local.value,
                        code: item.code.value,
                    }));
                    state.textContent = "Preparing and validating the binding changes…";
                    const proposed = await request(
                        "studio/binding-patch",
                        {
                            content: original,
                            format: "adl2",
                            dependencies: await getDependencies(original),
                            sourceSha256: await hash(original),
                            bindings,
                        },
                        signal,
                    );
                    if (proposed.report?.valid !== true)
                        throw Error("The binding patch did not pass native validation.");
                    await onApply({
                        content: proposed.content,
                        filename: source.name || source.path.split("/").at(-1),
                    });
                }),
            ),
        );
        host.append(panel);
    }
}
