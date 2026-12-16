package org.openehr.modelling.engine;

import com.nedap.archie.rm.composition.Composition;
import java.util.*;
import org.apache.xmlbeans.XmlOptions;
import org.ehrbase.openehr.sdk.serialisation.jsonencoding.CanonicalJson;
import com.nedap.archie.rminfo.ArchieRMInfoLookup;
import com.nedap.archie.rmobjectvalidator.RMObjectValidator;
import com.nedap.archie.rmobjectvalidator.RMObjectValidationMessageType;
import com.nedap.archie.rmobjectvalidator.ValidationConfiguration;
import org.ehrbase.openehr.sdk.validation.ConstraintViolation;
import org.ehrbase.openehr.sdk.validation.webtemplate.ValidationWalker;
import org.ehrbase.openehr.sdk.webtemplate.parser.OPTParser;
import org.openehr.schemas.v1.TemplateDocument;

/** Private runtime validation of canonical RM compositions against a hash-pinned OPT 1.4. */
final class CompositionValidation {
    private static void closedCodes(Composition composition,LegacyOptProfile.Result inspected,List<Map<String,String>> findings) {
        var groups=new LinkedHashMap<String,List<Map<?,?>>>();
        for(var node:inspected.paths()) if("C_CODE_PHRASE".equals(node.get("constraint_kind"))&&node.get("value_constraints") instanceof Map<?,?> constraint)
            groups.computeIfAbsent((String)node.get("path"),key->new ArrayList<>()).add(constraint);
        for(var group:groups.entrySet()) for(var object:composition.itemsAtPath(group.getKey())) {
            if(!(object instanceof com.nedap.archie.rm.datatypes.CodePhrase phrase))continue;
            boolean allowed=false;
            var expected=new ArrayList<String>();
            for(var constraint:group.getValue()) {
                var codes=constraint.get("code_list") instanceof List<?> list?list:List.of();
                String system="";
                if(constraint.get("terminology_id") instanceof List<?> systems&&!systems.isEmpty()&&systems.getFirst() instanceof Map<?,?> identifier
                    &&identifier.get("value") instanceof List<?> values&&!values.isEmpty())system=values.getFirst().toString();
                String actual=phrase.getTerminologyId()==null?"":phrase.getTerminologyId().getValue();
                if((system.isEmpty()||system.equals(actual))&&(codes.isEmpty()||codes.contains(phrase.getCodeString())))allowed=true;
                expected.add(system+"::"+(codes.isEmpty()?"any code":codes.toString()));
            }
            if(!allowed&&findings.size()<100)findings.add(Map.of("code","COMPOSITION_CODE_NOT_ALLOWED","path",group.getKey(),
                "message","The code or terminology is outside the exact template constraint. Expected "+String.join(" or ",expected)+".",
                "remediation","Choose a permitted code from the template's terminology and version."));
        }
    }
    static Map<String, Object> validate(Request request, Map<String, Object> result) {
        if (request.dependencies().size() != 1) throw new EngineException("ENGINE_EXACT_OPT_REQUIRED");
        var dependency = request.dependencies().getFirst();
        if (!NativeEngine.sha256(dependency.content()).equals(dependency.sha256())) throw new EngineException("ENGINE_DEPENDENCY_HASH_MISMATCH");
        var inspected = LegacyOptProfile.inspect(dependency.content());
        try {
            var document = (TemplateDocument) TemplateDocument.type.getTypeSystem().parse(SafeXml.parse(dependency.content()),
                    TemplateDocument.type, new XmlOptions().setLoadExternalDTD(false).setLoadDTDGrammar(false));
            if (!document.validate()) throw new EngineException("ENGINE_OPT_SCHEMA_INVALID");
            var template = OPTParser.parse(document.getTemplate());
            LegacyWebTemplate.preserveCodeConstraints(template,dependency.content());
            if (!template.getTemplateId().equals(dependency.identifier())) throw new EngineException("ENGINE_TEMPLATE_ID_MISMATCH");
            // Apply the existing bounded, duplicate-rejecting JSON parser before RM deserialization.
            var parser = Json.MAPPER.createParser(request.content());
            com.fasterxml.jackson.databind.JsonNode node = Json.MAPPER.readTree(parser);
            if (parser.nextToken() != null || node == null || !node.isObject() || !"COMPOSITION".equals(node.path("_type").asText())) throw new EngineException("ENGINE_COMPOSITION_REQUIRED");
            var composition = CanonicalJson.DEFAULT_INSTANCE.unmarshal(request.content(), Composition.class);
            var findings = new ArrayList<Map<String, String>>();
            if (composition.getArchetypeDetails() == null || composition.getArchetypeDetails().getTemplateId() == null
                    || !template.getTemplateId().equals(composition.getArchetypeDetails().getTemplateId().getValue())) {
                findings.add(Map.of("code", "COMPOSITION_TEMPLATE_ID_MISMATCH", "path", "/archetype_details/template_id"));
            } else {
                // Use public lower-level validators: SDK 2.35's fast wrapper passes
                // null metadata to a constructor rejected by Archie 3.20.
                var validator = new RMObjectValidator(ArchieRMInfoLookup.getInstance(), id -> null,
                        new ValidationConfiguration.Builder().validateInvariants(true).failOnUnknownTerminologyId(false).build());
                var messages = validator.validate(composition).stream()
                        .filter(message -> message.getType() != RMObjectValidationMessageType.ARCHETYPE_NOT_FOUND).toList();
                for (var message : messages) findings.add(Map.of("code", "COMPOSITION_RM_CONSTRAINT", "path", message.getPath(), "message", message.getMessage()));
                closedCodes(composition,inspected,findings);
                var violations = new ArrayList<ConstraintViolation>();
                if (messages.isEmpty()) new ValidationWalker(null, true).walk(composition, violations, template.getTree(), template.getTemplateId());
                for (var violation : violations) {
                    if (findings.size() >= 100) break;
                    findings.add(Map.of("code", "COMPOSITION_CONSTRAINT", "path", violation.getAqlPath(), "message", violation.getMessage()));
                }
            }
            boolean valid = findings.isEmpty();
            result.put("profile", "CANONICAL_RM_JSON_OPT_1_4");
            result.put("valid", valid); result.put("status", valid ? "PASS" : "FAIL");
            result.put("findings", findings);
            result.put("template_sha256", dependency.sha256());
            result.put("template_id", template.getTemplateId());
            result.put("scope", "Reference-model invariants and exact OPT 1.4 web-template constraints; external terminology and clinical approval are separate.");
            result.put("terminology", inspected.bindings().isEmpty() ? "LOCAL_RM_ONLY" : "EXTERNAL_NOT_EXECUTED");
            return result;
        } catch (EngineException error) { throw error; }
        catch (Exception error) { throw new EngineException("ENGINE_COMPOSITION_VALIDATION_FAILED"); }
    }
}
