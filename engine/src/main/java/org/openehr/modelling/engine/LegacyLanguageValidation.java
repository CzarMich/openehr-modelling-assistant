package org.openehr.modelling.engine;

import java.util.*;

/** No language intersection, fallback translation or invented term definitions. */
final class LegacyLanguageValidation {
    static void check(Collection<LegacyArchetype> sources) {
        check(sources, Set.of());
    }
    static void check(Collection<LegacyArchetype> sources, Collection<String> requiredLanguages) {
        Set<String> languages = new TreeSet<>(requiredLanguages);
        for (var source : sources) {
            languages.add(source.model().getOriginalLanguage().getCodeString());
            languages.addAll(source.ontology().getTermDefinitions().keySet());
            if (source.model().getTranslations() != null) languages.addAll(source.model().getTranslations().keySet());
        }
        List<Map<String, Object>> findings = new ArrayList<>();
        for (var source : sources) {
            var terms = source.ontology().getTermDefinitions();
            Set<String> codes = new TreeSet<>();
            for (var definitions : terms.values()) if (definitions.getItems() != null) codes.addAll(definitions.getItems().keySet());
            for (String language : languages) for (String code : codes) {
                var definitions = terms.get(language);
                var term = definitions == null || definitions.getItems() == null ? null : definitions.getItems().get(code);
                if (term == null || term.getText() == null || term.getText().isBlank() || term.getDescription() == null || term.getDescription().isBlank()) {
                    findings.add(Map.of("severity", "error", "code", "ENGINE_TEMPLATE_TERM_MISSING",
                        "location", "/ontology/term_definitions/" + language + "/" + code,
                        "message", "Missing term definition: language=" + language + ", code=" + code,
                        "evidence", Map.of("source", source.identifier(), "language", language, "code", code),
                        "remediation", "Supply an authored translation for this exact archetype and code."));
                    if (findings.size() >= 1000) throw new EngineException("ENGINE_FINDING_LIMIT");
                }
            }
        }
        if (!findings.isEmpty()) throw new EngineException("ENGINE_TEMPLATE_TERM_MISSING", findings);
    }
}
