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
const labelFor = (node, language) => node.localizedNames?.[language] || node.localizedName || node.name || node.id;
const numericTypes = new Set(["INTEGER", "DECIMAL", "DOUBLE", "REAL"]);
const scalarTypes = new Set([
    "TEXT",
    "BOOLEAN",
    "INTEGER",
    "DECIMAL",
    "DOUBLE",
    "REAL",
    "DATE",
    "TIME",
    "DATETIME",
    "DURATION",
]);
let active = null;

// This component retains synthetic input only in memory. It never writes to the model or AI context.
export function mountModelForm(host, { view, source, request, download } = {}) {
    active?.abort();
    active = new AbortController();
    const signal = active.signal;
    host.replaceChildren();
    if (!view?.form_schema) {
        host.append(
            el(
                "p",
                "A form preview is available when the native exporter supports this exact operational template.",
                "viewer-empty",
            ),
        );
        return;
    }
    let schema;
    try {
        schema = JSON.parse(view.form_schema.content);
    } catch {
        host.append(el("p", "The native form schema could not be read.", "viewer-empty"));
        return;
    }
    if (!schema.tree || !schema.templateId) {
        host.append(el("p", "The native form schema is incomplete.", "viewer-empty"));
        return;
    }
    const opt = view.compiled?.content || source.content;
    const optHash = view.compiled?.sha256 || view.source_sha256;
    const values = new Map(),
        controls = new Map(),
        counts = new Map(),
        fixedTerms = new Map();
    let language = schema.defaultLanguage || "en",
        fieldCounter = 0,
        result = null,
        testing = false;
    const header = el("div", undefined, "studio-form-heading"),
        title = el("div");
    title.append(el("p", "TEMPLATE FORM", "eyebrow"), el("h3", schema.templateId));
    const languageLabel = el("label", "Display language "),
        languageSelect = el("select");
    for (const code of [...new Set([language, ...(schema.languages || [])])])
        languageSelect.append(new Option(code, code));
    languageSelect.value = language;
    languageLabel.append(languageSelect);
    header.append(title, languageLabel);
    const note = el(
        "p",
        "Explore the template with synthetic values. Entries and fields follow its exact types, terminology options and repeat limits. Full form tests run privately; the service does not retain test values or submit them to a CDR.",
        "studio-form-intro",
    );
    const toolbar = el("div", undefined, "studio-form-toolbar"),
        confirmationLabel = el("label", undefined, "studio-synthetic-confirmation"),
        confirmation = el("input");
    confirmation.type = "checkbox";
    confirmationLabel.append(confirmation, document.createTextNode("I am using synthetic test values"));
    const test = button("Test form", () => submit()),
        reset = button("Clear test values", () => {
            values.clear();
            result = null;
            findings.replaceChildren();
            render();
        });
    const save = button("Download test evidence", () => {
        if (result)
            download(
                JSON.stringify(
                    {
                        schema: "modeller-synthetic-form-test/1",
                        template: { identifier: schema.templateId, sha256: optHash, source_sha256: view.source_sha256 },
                        values: payloadValues(),
                        report: result,
                        model_validation: view.validation,
                        terminology_bindings: view.bindings,
                    },
                    null,
                    2,
                ),
                "synthetic-form-test.json",
                "application/json",
            );
    });
    save.disabled = true;
    toolbar.append(confirmationLabel, test, reset, save);
    const status = el("p", "Not tested", "studio-form-status");
    status.setAttribute("role", "status");
    status.setAttribute("aria-live", "polite");
    const findings = el("div", undefined, "studio-form-errors"),
        body = el("div", undefined, "studio-form-body");
    const technical = el("details", undefined, "studio-form-technical");
    technical.append(el("summary", "Technical context"));
    const technicalBody = el("div", undefined, "studio-form-fields");
    technical.append(technicalBody);
    host.append(header, note, toolbar, status, findings, body, technical);
    languageSelect.onchange = () => {
        language = languageSelect.value;
        render();
    };
    function clearFieldErrors() {
        for (const { control, wrap } of controls.values()) {
            control.removeAttribute("aria-invalid");
            control.setAttribute("aria-describedby", control.id + "-help");
            wrap.querySelector(".studio-field-error")?.remove();
        }
    }
    function invalidate() {
        clearFieldErrors();
        result = null;
        save.disabled = true;
        status.textContent = "Values changed · test again";
        findings.replaceChildren();
    }
    function field(node, input, path, parent, required) {
        const suffix = input.suffix ? "|" + input.suffix : "",
            key = path + suffix;
        const wrap = el("div", undefined, "studio-form-field"),
            id = "studio-field-" + ++fieldCounter;
        const title = labelFor(node, language) + (input.suffix ? " · " + input.suffix.replaceAll("_", " ") : "");
        const label = el("label", title + (required ? " *" : ""));
        label.htmlFor = id;
        let control;
        if (input.list?.length && input.listOpen !== true) {
            control = el("select");
            control.append(new Option("Choose a value", ""));
            for (const item of input.list)
                control.append(new Option(item.localizedLabels?.[language] || item.label || item.value, item.value));
        } else if (input.type === "BOOLEAN") {
            control = el("select");
            control.append(new Option("Choose a value", ""), new Option("Yes", "true"), new Option("No", "false"));
        } else if (input.type === "TEXT" && !input.suffix && node.rmType === "DV_TEXT") {
            control = el("textarea");
            control.rows = 2;
        } else {
            control = el("input");
            control.type = numericTypes.has(input.type)
                ? "number"
                : input.type === "DATE"
                  ? "date"
                  : input.type === "TIME"
                    ? "time"
                    : input.type === "DATETIME"
                      ? "datetime-local"
                      : "text";
            if (numericTypes.has(input.type)) control.step = input.type === "INTEGER" ? "1" : "any";
            if (input.type === "DATETIME") control.step = "1";
            if (input.type === "DURATION") control.placeholder = "ISO 8601 duration, e.g. PT30M";
            if (input.list?.length) {
                const list = el("datalist");
                list.id = id + "-options";
                for (const item of input.list)
                    list.append(new Option(item.localizedLabels?.[language] || item.label || item.value, item.value));
                control.setAttribute("list", list.id);
                wrap.append(list);
            }
        }
        control.id = id;
        control.dataset.flatPath = key;
        control.dataset.aqlPath = node.aqlPath || "";
        control.setAttribute("aria-required", String(required));
        const initial = values.has(key) ? String(values.get(key)) : "";
        control.value = input.type === "DATETIME" ? initial.replace(/Z$/, "") : initial;
        if (input.type === "DATETIME") label.append(document.createTextNode(" (UTC)"));
        const description =
            node.localizedDescriptions?.[language] || node.localizedDescriptions?.[schema.defaultLanguage];
        const help = el("small", description || "", "studio-form-help");
        help.id = id + "-help";
        const detail = el("details", undefined, "studio-field-details");
        detail.append(el("summary", "Field details"));
        const details = el("dl");
        for (const [name, value] of [
            ["Type", node.rmType],
            ["Template path", node.aqlPath],
            ["Terminology", input.terminology],
            ["Constraints", input.validation ? JSON.stringify(input.validation) : null],
        ]) {
            if (value !== undefined && value !== null && value !== "") {
                details.append(el("dt", name), el("dd", String(value)));
            }
        }
        detail.append(details);
        if (!scalarTypes.has(input.type))
            help.textContent =
                (help.textContent ? help.textContent + " " : "") +
                "This input requires native validation for type " +
                input.type +
                ".";
        control.setAttribute("aria-describedby", help.id);
        controls.set(key, { control, node, input, required, wrap });
        control.oninput = control.onchange = () => {
            const raw = control.value;
            if (raw === "") values.delete(key);
            else
                values.set(
                    key,
                    input.type === "BOOLEAN"
                        ? raw === "true"
                        : numericTypes.has(input.type) && Number.isFinite(Number(raw))
                          ? Number(raw)
                          : input.type === "DATETIME"
                            ? raw + "Z"
                            : raw,
                );
            invalidate();
        };
        wrap.append(label, control, help, detail);
        parent.append(wrap);
    }
    function fields(node, path, parent) {
        const inputs = node.inputs || [];
        for (const input of inputs) field(node, input, path, parent, node.min > 0 && inputs.length === 1);
        if (node.rmType === "DV_CODED_TEXT" && !inputs.some((input) => input.suffix === "terminology")) {
            const fixed = inputs.find((input) => input.terminology)?.terminology;
            if (fixed) {
                fixedTerms.set(path, fixed);
                parent.append(el("small", "Terminology: " + fixed, "studio-form-binding"));
            } else field(node, { type: "TEXT", suffix: "terminology" }, path, parent, true);
        }
        const bindings = node.termBindings;
        if (bindings && Object.keys(bindings).length) {
            const details = el("details", undefined, "studio-field-bindings");
            details.append(el("summary", "Model terminology bindings"));
            details.append(el("pre", JSON.stringify(bindings, null, 2)));
            details.append(
                el(
                    "p",
                    "These bindings come from the model. Binding changes require a reviewed model revision and a rebuilt form; entering a value does not change a binding.",
                ),
            );
            parent.append(details);
        }
    }
    function payloadValues() {
        const payload = Object.fromEntries(values);
        for (const [path, terminology] of fixedTerms)
            if ([...values].some(([key, value]) => key.startsWith(path + "|") && value !== "" && value !== undefined))
                payload[path + "|terminology"] = terminology;
        return payload;
    }
    function removeInstance(path, index) {
        const prefix = path + ":";
        for (const map of [values, counts]) {
            const updates = [];
            for (const [key, value] of [...map]) {
                if (!key.startsWith(prefix)) continue;
                const match = key.slice(prefix.length).match(/^(\d+)(?=\/|\||$|-included)/);
                if (!match) continue;
                const position = Number(match[1]);
                if (position >= index) map.delete(key);
                if (position > index)
                    updates.push([prefix + (position - 1) + key.slice(prefix.length + match[1].length), value]);
            }
            for (const [key, value] of updates) map.set(key, value);
        }
    }
    function clearPrefix(prefix) {
        for (const key of values.keys())
            if (
                key === prefix ||
                key.startsWith(prefix + "/") ||
                key.startsWith(prefix + "|") ||
                key.startsWith(prefix + ":")
            )
                values.delete(key);
    }
    function group(node, path, parent, depth) {
        if (depth > 32 || fieldCounter > 600) {
            parent.append(
                el(
                    "p",
                    "This form is too large to show all fields at once. Open a smaller template section or inspect the native source.",
                    "studio-form-limitation",
                ),
            );
            return;
        }
        if (node.max === 0) return;
        if (node.inContext === true) {
            if (node.inputs?.length && ["composer", "category"].includes(node.id)) {
                const section = el("fieldset", undefined, "studio-form-context-block");
                section.append(el("legend", labelFor(node, language)));
                fields(node, path, section);
                technicalBody.append(section);
            }
            return;
        }
        const multiple = node.max < 0 || node.max > 1;
        const key = path;
        if (!counts.has(key)) counts.set(key, Math.min(100, Math.max(node.min || 0, multiple ? 0 : 1)));
        const count = counts.get(key);
        if (node.children?.length) {
            const box = el("section", undefined, "studio-form-group");
            box.dataset.type = node.rmType;
            const heading = el("div", undefined, "studio-form-group-heading");
            heading.append(
                el("h4", labelFor(node, language)),
                el("span", node.rmType + " · " + node.min + ".." + (node.max < 0 ? "*" : node.max), "studio-form-type"),
            );
            box.append(heading);
            parent.append(box);
            if (!multiple && node.min === 0 && depth > 0) {
                const inclusion = el("label", undefined, "studio-form-include"),
                    check = el("input");
                check.type = "checkbox";
                check.checked = counts.get(key + "-included") === 1;
                inclusion.append(check, document.createTextNode("Include " + labelFor(node, language)));
                box.append(inclusion);
                check.onchange = () => {
                    counts.set(key + "-included", check.checked ? 1 : 0);
                    if (!check.checked) clearPrefix(path);
                    invalidate();
                    render();
                };
                if (!check.checked) return;
            }
            for (let index = 0; index < count; index++) {
                const repeatedPath = multiple ? path + ":" + index : path,
                    section = el("div", undefined, "studio-form-instance");
                if (multiple) {
                    const row = el("div", undefined, "studio-form-repeat-heading");
                    row.append(el("strong", labelFor(node, language) + " " + (index + 1)));
                    if (count > node.min)
                        row.append(
                            button("Remove", () => {
                                removeInstance(path, index);
                                counts.set(key, count - 1);
                                invalidate();
                                render();
                            }),
                        );
                    section.append(row);
                }
                const children = el("div", undefined, "studio-form-fields");
                for (const child of node.children) group(child, repeatedPath + "/" + child.id, children, depth + 1);
                section.append(children);
                box.append(section);
            }
            if (multiple && (node.max < 0 || count < node.max)) {
                const add = button("Add " + labelFor(node, language), () => {
                    counts.set(key, count + 1);
                    invalidate();
                    render();
                });
                add.disabled = count >= 100;
                box.append(add);
                if (count >= 100)
                    box.append(
                        el(
                            "p",
                            "The interactive preview displays up to 100 repetitions per group. This is a preview limit, not a template constraint.",
                        ),
                    );
            }
        } else if (node.inputs?.length) {
            const block = el("div", undefined, "studio-form-value-block");
            parent.append(block);
            const repeats = multiple ? count : 1;
            for (let index = 0; index < repeats; index++) fields(node, multiple ? path + ":" + index : path, block);
            if (multiple) {
                if (node.max < 0 || count < node.max)
                    block.append(
                        button("Add " + labelFor(node, language), () => {
                            counts.set(key, count + 1);
                            invalidate();
                            render();
                        }),
                    );
                if (count > node.min)
                    block.append(
                        button("Remove last value", () => {
                            clearPrefix(path + ":" + (count - 1));
                            counts.set(key, count - 1);
                            invalidate();
                            render();
                        }),
                    );
            }
        } else
            parent.append(
                el(
                    "p",
                    labelFor(node, language) +
                        " · no interactive control is available for " +
                        node.rmType +
                        ". Native testing remains required.",
                    "studio-form-limitation",
                ),
            );
    }
    function render() {
        controls.clear();
        fixedTerms.clear();
        body.replaceChildren();
        technicalBody.replaceChildren();
        fieldCounter = 0;
        for (const [key, label, input] of [
            [
                "ctx/language",
                "Composition language",
                {
                    type: "TEXT",
                    list: (schema.languages || [schema.defaultLanguage]).map((value) => ({ value, label: value })),
                },
            ],
            ["ctx/territory", "Territory (ISO 3166-1 code)", { type: "TEXT" }],
        ]) {
            field({ name: label, id: key, rmType: "CODE_PHRASE", min: 1 }, input, key, technicalBody, true);
        }
        group(schema.tree, schema.tree.id, body, 0);
    }
    function showErrors(errors) {
        findings.replaceChildren();
        clearFieldErrors();
        if (!errors.length) return;
        const heading = el("h4", errors.length + " issue" + (errors.length === 1 ? "" : "s") + " to review"),
            list = el("ul");
        for (const error of errors) {
            const item = el("li"),
                path = error.path || error.location || "",
                matched = controls.get(path) || [...controls.values()].find((field) => field.node.aqlPath === path);
            if (matched) {
                matched.control.setAttribute("aria-invalid", "true");
                const inline = el("small", error.message || error.code, "studio-field-error");
                inline.id = matched.control.id + "-error";
                matched.wrap.append(inline);
                matched.control.setAttribute("aria-describedby", matched.control.id + "-help " + inline.id);
            }
            const action = button(error.message || error.code || "Check this field", () => {
                if (matched) {
                    matched.wrap.closest("details")?.setAttribute("open", "");
                    matched.control.focus();
                    matched.wrap.scrollIntoView({ block: "center" });
                }
            });
            item.append(action, el("small", (error.code ? error.code + " · " : "") + path));
            if (error.remediation) item.append(el("p", error.remediation));
            if (error.expected_values?.length)
                item.append(el("p", "Permitted values: " + error.expected_values.join(", ")));
            if (error.expected_inputs?.length)
                item.append(
                    el(
                        "p",
                        "Suggested fields: " +
                            error.expected_inputs.map((input) => input.path + " (" + input.type + ")").join(", "),
                    ),
                );
            list.append(item);
        }
        findings.append(heading, list);
        findings.scrollIntoView({ block: "nearest" });
    }
    async function submit() {
        if (testing) return;
        const errors = [];
        if (!confirmation.checked)
            errors.push({
                code: "SYNTHETIC_VALUES_REQUIRED",
                message: "Confirm that you are using synthetic test values.",
            });
        for (const [path, { control, node, input, required }] of controls) {
            const value = values.get(path);
            if (required && (value === undefined || value === ""))
                errors.push({
                    code: "MISSING_REQUIRED_VALUE",
                    path,
                    message: "Enter " + labelFor(node, language) + ".",
                });
            else if (control.validity.badInput)
                errors.push({ code: "INVALID_VALUE_TYPE", path, message: "Enter a value of type " + input.type + "." });
            if (numericTypes.has(input.type) && typeof value === "number") {
                const range = input.validation?.range;
                if (
                    range?.min !== undefined &&
                    (["GT", ">"].includes(String(range.minOp)) ? value <= Number(range.min) : value < Number(range.min))
                )
                    errors.push({
                        code: "VALUE_BELOW_RANGE",
                        path,
                        message: "The value is below the template's permitted range.",
                    });
                if (
                    range?.max !== undefined &&
                    (["LT", "<"].includes(String(range.maxOp)) ? value >= Number(range.max) : value > Number(range.max))
                )
                    errors.push({
                        code: "VALUE_ABOVE_RANGE",
                        path,
                        message: "The value is above the template's permitted range.",
                    });
            }
        }
        if (errors.length) {
            status.textContent = "Review the highlighted test inputs";
            showErrors(errors);
            return;
        }
        testing = true;
        test.disabled = true;
        status.textContent = "Testing the exact template and entered values…";
        try {
            const checked = await request(
                "studio/form-test",
                { templateId: schema.templateId, opt, optSha256: optHash, values: payloadValues(), synthetic: true },
                signal,
            );
            if (signal.aborted) return;
            if (checked.template_sha256 !== optHash || checked.template_id !== schema.templateId)
                throw Error("The form test does not match the selected template revision. Reload and retry.");
            result = checked;
            save.disabled = false;
            const errors = checked.findings || [];
            showErrors(errors);
            status.textContent =
                checked.valid === true
                    ? view.validation.findings?.length
                        ? "Structural form checks passed · the model has open findings; terminology and clinical review remain separate"
                        : "Structural form checks passed · external terminology and clinical review remain separate"
                    : "The form has validation issues · review the reported fields";
        } catch (error) {
            if (!signal.aborted) {
                status.textContent = "The form test could not complete";
                showErrors([{ code: "FORM_TEST_UNAVAILABLE", message: error.message }]);
            }
        } finally {
            testing = false;
            test.disabled = false;
        }
    }
    values.set("ctx/language", schema.defaultLanguage || "en");
    render();
}
