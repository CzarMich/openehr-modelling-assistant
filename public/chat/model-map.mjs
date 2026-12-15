export const RM_TYPES = Object.freeze({
    COMPOSITION: { label: "Composition", icon: "document", colour: "composition" },
    SECTION: { label: "Section", icon: "folder", colour: "section" },
    OBSERVATION: { label: "Observation", icon: "pulse", colour: "observation" },
    EVALUATION: { label: "Evaluation", icon: "assessment", colour: "evaluation" },
    INSTRUCTION: { label: "Instruction", icon: "instruction", colour: "instruction" },
    ACTION: { label: "Action", icon: "action", colour: "action" },
    ADMIN_ENTRY: { label: "Administrative entry", icon: "identity", colour: "admin" },
    CLUSTER: { label: "Cluster", icon: "blocks", colour: "cluster" },
    ELEMENT: { label: "Element", icon: "field", colour: "element" },
    HISTORY: { label: "History", icon: "timeline", colour: "structure" },
    EVENT_CONTEXT: { label: "Context", icon: "context", colour: "structure" },
    POINT_EVENT: { label: "Point event", icon: "clock", colour: "structure" },
    INTERVAL_EVENT: { label: "Interval event", icon: "clock", colour: "structure" },
    ITEM_TREE: { label: "Item tree", icon: "tree", colour: "structure" },
    ITEM_LIST: { label: "Item list", icon: "list", colour: "structure" },
    ITEM_TABLE: { label: "Item table", icon: "table", colour: "structure" },
    ITEM_SINGLE: { label: "Single item", icon: "field", colour: "structure" },
});
export const clinicalTypes = new Set([
    "COMPOSITION",
    "SECTION",
    "OBSERVATION",
    "EVALUATION",
    "INSTRUCTION",
    "ACTION",
    "ADMIN_ENTRY",
    "CLUSTER",
    "ELEMENT",
]);
export function typeInfo(type) {
    if (RM_TYPES[type]) return RM_TYPES[type];
    const label = {
        DV_TEXT: "Text",
        DV_CODED_TEXT: "Coded text",
        DV_QUANTITY: "Quantity",
        DV_COUNT: "Count",
        DV_BOOLEAN: "Yes / no",
        DV_DATE_TIME: "Date and time",
        DV_DATE: "Date",
        DV_TIME: "Time",
        DV_DURATION: "Duration",
        DV_ORDINAL: "Ordinal",
        DV_PROPORTION: "Proportion",
        DV_MULTIMEDIA: "Multimedia",
        DV_IDENTIFIER: "Identifier",
        DV_URI: "Link",
    }[type];
    return { label: label || type || "Unspecified type", icon: label ? "value" : "structure", colour: "value" };
}
export function interval(value) {
    if (typeof value !== "string") return null;
    const clean = value.replace(/[{}|\[\]\s]/g, "");
    const match = clean.match(/^(\d+)(?:\.\.(\d+|\*))?$/);
    if (!match) return null;
    const min = Number(match[1]),
        max = match[2] === "*" ? null : Number(match[2] ?? match[1]);
    return { min, max, label: min + ".." + (max === null ? "*" : max) };
}
export function buildModelTree(nodes) {
    if (!Array.isArray(nodes) || !nodes.length || nodes.length > 20000)
        throw Error("No complete native hierarchy is available.");
    const tree = nodes.map((node, index) => {
        if (
            node.index !== index ||
            typeof node.rm_type !== "string" ||
            (index === 0
                ? node.parent_index !== null
                : !Number.isInteger(node.parent_index) || node.parent_index < 0 || node.parent_index >= index)
        )
            throw Error("The native model hierarchy is incomplete. No parent relationships are guessed.");
        return {
            ...node,
            children: [],
            label: node.label || node.terminology?.text || node.node_id || typeInfo(node.rm_type).label,
        };
    });
    for (const node of tree.slice(1)) tree[node.parent_index].children.push(node);
    return { root: tree[0], nodes: tree };
}
export function summarizeModel(view) {
    const nodes = view.nodes || [],
        byType = {},
        archetypes = new Map();
    let locallyRequired = 0,
        optional = 0,
        excluded = 0,
        unknown = 0,
        conditionalRequired = 0;
    for (const node of nodes) {
        byType[node.rm_type] = (byType[node.rm_type] || 0) + 1;
        const bounds = interval(node.occurrences);
        if (!bounds) unknown++;
        else if (bounds.max === 0) excluded++;
        else if (bounds.min > 0) locallyRequired++;
        else optional++;
        if (node.locally_required === true && node.effective_required === false) conditionalRequired++;
        if (node.archetype && (node.constraint_kind === "C_ARCHETYPE_ROOT" || node.index === 0))
            archetypes.set(node.archetype, [...(archetypes.get(node.archetype) || []), node.path]);
    }
    const findings = view.validation?.findings || [];
    return {
        nodes: nodes.length,
        clinicalBlocks: nodes.filter((n) => clinicalTypes.has(n.rm_type)).length,
        byType,
        locallyRequired,
        optional,
        excluded,
        unknown,
        conditionalRequired,
        archetypes: [...archetypes].map(([identifier, paths]) => ({ identifier, placements: paths.length, paths })),
        errors: findings.filter((f) => f.severity === "error").length,
        warnings: findings.filter((f) => f.severity === "warning").length,
        findings: findings.length,
        bindings: (view.bindings || []).length,
    };
}
