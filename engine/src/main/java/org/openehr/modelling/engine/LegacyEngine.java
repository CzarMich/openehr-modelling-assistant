package org.openehr.modelling.engine;

import java.util.*;

final class LegacyEngine {
    static boolean xml(String content) { return content.replaceFirst("^\\ufeff", "").stripLeading().startsWith("<"); }

    static boolean adl(String content) {
        // Select by successful grammar parsing, never by a declared version allowlist.
        try { LegacyArchetype.parse(content); return true; }
        catch (EngineException error) { return false; }
    }

    static Map<String, Object> archetype(Request request, Map<String, Object> result) {
        if (!request.operation().endsWith("/archetype")) throw new EngineException("ENGINE_DOCUMENT_KIND_MISMATCH");
        var source = LegacyArchetype.parse(request.content());
        var sources = new TreeMap<String, LegacyArchetype>(); sources.put(source.identifier(), source);
        if (source.model().getRmRelease() != null && !LegacyTemplateCompiler.RM_RELEASE.equals(source.model().getRmRelease()))
            throw new EngineException("ENGINE_DEPENDENCY_RM_MISMATCH");
        source.model().setRmRelease(LegacyTemplateCompiler.RM_RELEASE);
        for (var dependency : request.dependencies()) {
            var parsed = LegacyArchetype.parse(dependency.content());
            if (!parsed.identifier().equals(dependency.identifier())) throw new EngineException("ENGINE_DEPENDENCY_ID_MISMATCH");
            if (parsed.model().getRmRelease() != null && !LegacyTemplateCompiler.RM_RELEASE.equals(parsed.model().getRmRelease()))
                throw new EngineException("ENGINE_DEPENDENCY_RM_MISMATCH");
            parsed.model().setRmRelease(LegacyTemplateCompiler.RM_RELEASE);
            if (sources.putIfAbsent(parsed.identifier(), parsed) != null) throw new EngineException("ENGINE_DEPENDENCY_ID_DUPLICATE");
        }
        Set<String> used = new HashSet<>(); List<Map<String, String>> actions = new ArrayList<>();
        var flat = new LegacyInheritance(sources, used, actions).resolve(source.identifier());
        if (!used.equals(sources.keySet())) throw new EngineException("ENGINE_UNUSED_DEPENDENCY");
        var writer = new LegacyOptWriter(flat.model().getOriginalLanguage().getCodeString(),
                org.openehr.referencemodels.BuiltinReferenceModels.getMetaModelProvider().getMetaModel(flat.model()));
        var root = writer.root(flat, "definition");
        // Exercise faithful legacy domain constraints independently of a generated template.
        checkValues(root);
        result.put("profile", "ADL14_PARSE_RM_STRUCTURE");
        result.put("identifier", source.identifier()); result.put("adl_version", source.model().getAdlVersion());
        result.put("rm_release", LegacyTemplateCompiler.RM_RELEASE);
        result.put("rm_release_basis", "explicit_legacy_compatibility_profile");
        result.put("dependencies", request.dependencies().stream().map(d -> Map.of("identifier", d.identifier(), "sha256", d.sha256())).toList());
        result.put("inspection", NativeEngine.inspect(flat.model()));
        result.put("original_ontology", flat.ontology());
        result.put("primary_language", flat.model().getOriginalLanguage().getCodeString());
        result.put("compilation_actions", actions);
        result.put("valid", true); result.put("status", "PASS"); result.put("completed_stage", "legacy_profile");
        result.put("checks", Map.of("adl14_parse", "PASS", "rm_structure_profile", "PASS", "full_aom_semantics", "NOT_EXECUTED", "clinical_review", "NOT_EXECUTED", "declared_language_release_qualification", "NOT_EXECUTED"));
        result.put("limitations", List.of("Legacy grammar and RM 1.0.2 compatibility checks, not complete AOM conformance or historical-language qualification.",
                "Parser selection follows source grammar, not a declared-version allowlist; unsupported constructs fail."));
        return result;
    }

    private static void checkValues(org.w3c.dom.Element element) {
        if (element.hasAttributeNS(SafeXml.XSI, "type")) LegacyValueValidation.check(element, SafeXml.type(element));
        for (var child : SafeXml.children(element)) checkValues(child);
    }

    static Map<String, Object> execute(Request request, Map<String, Object> result) {
        boolean template = request.operation().endsWith("/template");
        if (!template && !request.operation().endsWith("/opt")) throw new EngineException("ENGINE_DOCUMENT_KIND_MISMATCH");
        String content = request.content();
        List<Map<String, String>> actions = List.of();
        List<Map<String, Object>> translationFindings = List.of();
        if (template) {
            LegacyTemplateCompiler.Result compiled;
            try { compiled = new LegacyTemplateCompiler().compile(content, request.dependencies()); }
            catch (EngineException error) {
                if (error.findings.isEmpty()) throw error;
                if ("ENGINE_OET_SCHEMA_INVALID".equals(error.code)) {
                    result.put("profile", "OET14_COMPILATION_RM_STRUCTURE");
                    result.put("valid", false); result.put("status", "FAIL");
                    result.put("completed_stage", "oet_schema_validation");
                    result.put("findings", error.findings);
                    result.put("checks", Map.of("oet_xml_schema","FAIL","clinical_review","NOT_EXECUTED","full_aom_semantics","NOT_EXECUTED"));
                    return result;
                }
                result.put("profile", "OET14_COMPILATION_RM_STRUCTURE");
                result.put("valid", false); result.put("status", "FAIL");
                result.put("completed_stage", "legacy_language_validation");
                result.put("findings", error.findings);
                result.put("checks", Map.of("primary_language_terms", "FAIL", "multilingual_terms", "FAIL", "clinical_review", "NOT_EXECUTED", "full_aom_semantics", "NOT_EXECUTED"));
                result.put("rm_release_basis", "explicit_legacy_compatibility_profile");
                result.put("limitations", List.of("Primary-language term validation failed; no OPT was generated. Secondary translation gaps alone do not block compilation."));
                return result;
            }
            content = compiled.content(); actions = compiled.actions();
            translationFindings = compiled.translationFindings();
            result.put("language_validation", Map.of("primary_language", compiled.primaryLanguage(), "primary_language_terms", "PASS",
                "secondary_translations", translationFindings.isEmpty() ? "NO_GAPS_DETECTED" : "OPEN_FINDINGS",
                "original_translations_preserved", true, "invented_translations", false));
            result.put("profile", "OET14_COMPILATION_RM_STRUCTURE");
        } else {
            if (!request.dependencies().isEmpty()) throw new EngineException("ENGINE_OPT_DEPENDENCIES_UNSUPPORTED");
            result.put("profile", "OPT14_XML_RM_STRUCTURE");
        }
        var inspected = LegacyOptProfile.inspect(content);
        result.put("identifier", inspected.identifier());
        result.put("rm_release", LegacyTemplateCompiler.RM_RELEASE);
        result.put("rm_release_basis", "explicit_legacy_compatibility_profile");
        result.put("dependencies", request.dependencies().stream().sorted(Comparator.comparing(Request.Dependency::identifier)).map(dependency -> Map.of(
                "identifier", dependency.identifier(), "sha256", dependency.sha256(), "rm_release", LegacyTemplateCompiler.RM_RELEASE,
                "adl_version", Objects.toString(LegacyArchetype.parse(dependency.content()).model().getAdlVersion(), "undeclared"),
                "selection", "explicit_hash_pinned_input")).toList());
        result.put("inspection", Map.of("paths", inspected.paths()));
        List<Map<String, Object>> findings = new ArrayList<>(translationFindings);
        for (var node : inspected.paths()) {
            if ("C_ARCHETYPE_ROOT".equals(node.get("constraint_kind")) && Boolean.TRUE.equals(node.get("locally_required"))
                    && Boolean.FALSE.equals(node.get("effective_required"))) {
                findings.add(Map.of("severity", "warning", "code", "MANDATORY_NODE_OPTIONAL_ANCESTOR",
                    "location", node.get("path"), "message", "This locally mandatory archetype is not guaranteed through its optional ancestors.",
                    "evidence", Map.of("optional_ancestors", node.get("optional_ancestors"), "archetype", node.get("archetype")),
                    "remediation", "If required by the design, constrain every ancestor attribute and object to be mandatory."));
            }
        }
        result.put("findings", findings);
        result.put("design_compliance", findings.isEmpty() ? "NOT_ASSESSED" : "OPEN_FINDINGS");
        if (template) result.put("oet_schema", Map.of("status","PASS","source","openEHR/specifications-ITS-XML","revision","2ecff13aa3b62fd9f47758d47b6293ddf45ea65a"));
        result.put("terminology_dependencies", inspected.bindings());
        if (!template && request.operation().equals("inspect/opt")) {
            try {
                result.put("web_template", LegacyWebTemplate.generate(content));
                result.put("web_template_export", Map.of("status", "PASS"));
            } catch (RuntimeException error) {
                String code = error instanceof EngineException engineError ? engineError.code : "ENGINE_WEB_TEMPLATE_EXPORT_UNAVAILABLE";
                result.put("web_template_export", Map.of("status", "NOT_AVAILABLE", "reason", code));
                findings.add(Map.of("severity", "warning", "code", "WEB_TEMPLATE_EXPORT_UNAVAILABLE",
                    "location", "/", "message", "The installed Web Template exporter could not represent this OPT.",
                    "evidence", Map.of("reason", code), "remediation", "Retain the original OPT and inspect the export compatibility finding."));
                result.put("design_compliance", "OPEN_FINDINGS");
            }
        }

        result.put("compilation_actions", actions);
        // Qualify generated OPTs with an independent downstream consumer before
        // calling compilation successful. Existing imported OPT validation keeps
        // its explicitly structural scope.
        if (template) {
            var webTemplate = LegacyWebTemplate.generate(content);
            if (request.operation().equals("compile/template")) result.put("web_template", webTemplate);
        }
        if (request.operation().equals("compile/template")) result.put("output", Map.of("format", "opt14_xml", "content", content, "sha256", NativeEngine.sha256(content)));
        if (result.containsKey("web_template")) {
            try { result.put("form_schema", LegacyWebTemplate.formSchema(content)); }
            catch (RuntimeException error) {
                findings.add(Map.of("severity","warning","code","FORM_SCHEMA_UNAVAILABLE","location","/",
                    "message","A form preview could not be generated for this exact OPT.",
                    "remediation","Keep the original source and review supported form types before entering test values."));
                result.put("design_compliance","OPEN_FINDINGS");
            }
        }
        result.put("valid", true); result.put("status", "PASS"); result.put("completed_stage", "legacy_profile");
        result.put("checks", Map.of("oet_application", template ? "PASS" : "NOT_EXECUTED", "adl14_parse", template ? "PASS" : "NOT_EXECUTED",
                "opt14_xml_schema", "PASS", "rm_structure_profile", "PASS", "full_aom_semantics", "NOT_EXECUTED",
                "web_template_generation", template || result.containsKey("web_template") ? "PASS" : result.containsKey("web_template_export") ? "NOT_AVAILABLE" : "NOT_EXECUTED",
                "multilingual_terms", template ? (translationFindings.isEmpty() ? "PASS" : "OPEN_FINDINGS") : "NOT_EXECUTED",
                "external_terminology", "NOT_EXECUTED", "clinical_review", "NOT_EXECUTED", "declared_language_release_qualification", "NOT_EXECUTED"));
        result.put("limitations", List.of("Explicit legacy compatibility profile; not complete AOM conformance.",
                "Unsupported OET/ADL constructs fail closed. No external modeller round-trip qualification is inferred."));
        return result;
    }
}
