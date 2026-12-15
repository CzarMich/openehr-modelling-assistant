package org.openehr.modelling.engine;

import java.util.*;

/** Primary-language terms are required; incomplete translations remain visible without substitution. */
final class LegacyLanguageValidation {
    static void require(Collection<LegacyArchetype> sources, String language) {
        var findings = findings(sources, Set.of(language), true);
        if (!findings.isEmpty()) throw new EngineException("ENGINE_TEMPLATE_TERM_MISSING", findings);
    }

    static List<Map<String, Object>> translations(Collection<LegacyArchetype> sources, String primaryLanguage) {
        Set<String> languages = new TreeSet<>();
        for (var source : sources) {
            languages.add(source.model().getOriginalLanguage().getCodeString());
            languages.addAll(source.ontology().getTermDefinitions().keySet());
            if (source.model().getTranslations() != null) languages.addAll(source.model().getTranslations().keySet());
        }
        languages.remove(primaryLanguage);
        return findings(sources, languages, false);
    }

    private static List<Map<String, Object>> findings(Collection<LegacyArchetype> sources, Set<String> languages, boolean required) {
        List<Map<String, Object>> findings = new ArrayList<>();
        int omitted = 0;
        for (var source : sources) {
            var terms = source.ontology().getTermDefinitions();
            Set<String> codes = new TreeSet<>();
            for (var definitions : terms.values()) if (definitions.getItems() != null) codes.addAll(definitions.getItems().keySet());
            for (String language : languages) for (String code : codes) {
                var definitions = terms.get(language);
                var term = definitions == null || definitions.getItems() == null ? null : definitions.getItems().get(code);
                List<String> missing = new ArrayList<>();
                if (term == null || term.getText() == null || term.getText().isBlank()) missing.add("text");
                if (term == null || term.getDescription() == null || term.getDescription().isBlank()) missing.add("description");
                if (missing.isEmpty()) continue;
                if (findings.size() >= 1000) {
                    if (required) throw new EngineException("ENGINE_FINDING_LIMIT");
                    omitted++; continue;
                }
                findings.add(Map.of("severity", required ? "error" : "warning",
                    "code", required ? "ENGINE_TEMPLATE_TERM_MISSING" : "ENGINE_TEMPLATE_TRANSLATION_INCOMPLETE",
                    "location", "/ontology/term_definitions/" + language + "/" + code,
                    "message", "Incomplete " + (required ? "primary-language term definition" : "secondary translation") + ": language=" + language + ", code=" + code + ", missing=" + String.join(",", missing),
                    "evidence", Map.of("source", source.identifier(), "language", language, "code", code),
                    "missing_fields", missing,
                    "remediation", required ? "Supply an authored primary-language definition for this exact archetype and code."
                        : "Complete this translation if it is needed. Primary-language compilation is not blocked; original translations are preserved without invented text."));
            }
        }
        if (omitted > 0) findings.add(Map.of("severity", "warning", "code", "ENGINE_TRANSLATION_FINDINGS_TRUNCATED",
            "location", "/ontology", "message", "Additional secondary translation gaps were not enumerated.", "omitted_findings", omitted));
        return List.copyOf(findings);
    }
}
