// A bounded, source-free view of deterministic modelling results. Full reports
// remain in the existing private checkpoint/result readers, never in process logs.
const text = (value, limit = 300) => (typeof value === "string" ? value.slice(0, limit) : undefined);
export function validationDiagnostics(response) {
    const envelope = response?.structuredContent;
    const data = envelope?.result || envelope;
    const report = data?.native_compile_check || data?.report || data;
    if (!report || (typeof report.valid !== "boolean" && !Array.isArray(report.findings))) return null;
    const findings = Array.isArray(report.findings) ? report.findings : [];
    const groups = new Map();
    for (const finding of findings) {
        if (!finding || typeof finding !== "object") continue;
        const evidence = finding.evidence || {};
        const group = {
            severity: text(finding.severity, 20),
            code: text(finding.code, 100),
            source: text(evidence.source),
            termCode: text(evidence.code, 100),
            missingFields: Array.isArray(finding.missing_fields)
                ? finding.missing_fields
                      .slice(0, 8)
                      .map((field) => text(field, 80))
                      .filter(Boolean)
                : undefined,
            ...(!evidence.language
                ? { location: text(finding.location, 500), message: text(finding.message, 500) }
                : {}),
        };
        const key = JSON.stringify(group);
        if (!groups.has(key)) groups.set(key, { ...group, ...(evidence.language ? { languages: [] } : {}) });
        const languages = groups.get(key).languages;
        if (languages && typeof evidence.language === "string" && !languages.includes(evidence.language))
            languages.push(evidence.language.slice(0, 40));
    }
    const all = [...groups.values()].sort(
        (a, b) =>
            Number(b.severity === "error") - Number(a.severity === "error") ||
            (a.missingFields?.length ?? 3) - (b.missingFields?.length ?? 3),
    );
    const selected = [];
    // Leave room for normal tool/context envelopes, even for small result budgets.
    for (const group of all.slice(0, 12)) {
        const candidate = [
            ...selected,
            {
                ...group,
                ...(group.languages
                    ? {
                          languages: group.languages.slice(0, 40),
                          omittedLanguages: Math.max(0, group.languages.length - 40),
                      }
                    : {}),
            },
        ];
        if (Buffer.byteLength(JSON.stringify(candidate)) > 2400) break;
        selected.push(candidate.at(-1));
    }
    return {
        valid: typeof report.valid === "boolean" ? report.valid : undefined,
        status: text(report.status, 80),
        scope: text(report.profile || report.scope || report.validation_scope),
        designCompliance: text(report.design_compliance),
        primaryLanguage: text(report.language_validation?.primary_language, 40),
        findingCount: findings.length,
        findings: selected,
        omittedGroups: all.length - selected.length,
        evidenceOnly: true,
        clinicalApproval: false,
    };
}
