package org.openehr.modelling.engine;

import java.util.Map;
import org.apache.xmlbeans.XmlOptions;
import org.openehr.schemas.v1.TemplateDocument;
import org.ehrbase.openehr.sdk.webtemplate.parser.OPTParser;

/** Independent consumer check: an XML-valid OPT must also be usable by a form schema parser. */
final class LegacyWebTemplate {
    /** Preserve hard OPT code lists that the SDK omits for external terminologies. */
    static void preserveCodeConstraints(org.ehrbase.openehr.sdk.webtemplate.model.WebTemplate model,String content) {
        var exact=new java.util.HashMap<String,java.util.List<java.util.Map<String,Object>>>();
        for(var path:LegacyOptProfile.inspect(content).paths()) if("C_CODE_PHRASE".equals(path.get("constraint_kind")))
            exact.computeIfAbsent((String)path.get("path"),key->new java.util.ArrayList<>()).add(path);
        preserveNodeCodes(model.getTree(),exact);
    }
    private static String identityPath(org.ehrbase.openehr.sdk.webtemplate.model.WebTemplateNode node) {
        var path=node.getAqlPathDto();
        if(path==null||path.getNodes().isEmpty())return "/";
        var result=new StringBuilder();
        for(var segment:path.getNodes()) {
            result.append('/').append(segment.getName());
            if(segment.getAtCode()!=null&&!segment.getAtCode().isBlank())result.append('[').append(segment.getAtCode()).append(']');
        }
        return result.toString();
    }
    private static void preserveNodeCodes(org.ehrbase.openehr.sdk.webtemplate.model.WebTemplateNode node,java.util.Map<String,java.util.List<java.util.Map<String,Object>>> exact) {
        var path=identityPath(node);
        var candidates=exact.get("CODE_PHRASE".equals(node.getRmType())?path:path+"/defining_code");
        if(candidates!=null) {
            if(candidates.size()!=1)throw new EngineException("ENGINE_WEB_TEMPLATE_CODE_ALTERNATIVES_UNSUPPORTED");
            var values=(java.util.Map<?,?>)candidates.getFirst().get("value_constraints");
            if(values!=null&&values.get("code_list") instanceof java.util.List<?> codes&&!codes.isEmpty()) {
                for(var input:node.getInputs()) if("code".equals(input.getSuffix())||"CODE_PHRASE".equals(node.getRmType())&&input.getSuffix()==null) {
                    var existing=new java.util.HashMap<String,org.ehrbase.openehr.sdk.webtemplate.model.WebTemplateInputValue>();
                    for(var item:input.getList())existing.put(item.getValue(),item);
                    input.getList().clear();
                    for(var code:codes) {
                        String value=(String)code;
                        var item=existing.get(value);
                        if(item==null){item=new org.ehrbase.openehr.sdk.webtemplate.model.WebTemplateInputValue();item.setValue(value);item.setLabel(value);}
                        input.getList().add(item);
                    }
                    input.setListOpen(false);
                }
            }
        }
        for(var child:node.getChildren())preserveNodeCodes(child,exact);
    }
    static Map<String, String> formSchema(String content) {
        try {
            var document = (TemplateDocument) TemplateDocument.type.getTypeSystem().parse(SafeXml.parse(content),
                TemplateDocument.type, new XmlOptions().setLoadExternalDTD(false).setLoadDTDGrammar(false));
            var original = OPTParser.parse(document.getTemplate());
            preserveCodeConstraints(original,content);
            var filtered = new org.ehrbase.openehr.sdk.webtemplate.filter.Filter().filter(original);
            String json = Json.MAPPER.writeValueAsString(filtered);
            return Map.of("format", "studio_form_schema_json", "content", json, "sha256", NativeEngine.sha256(json), "adapter", "SDK form projection with closed code lists restored from exact OPT constraints; source OPT unchanged");
        } catch (Exception error) { throw new EngineException("ENGINE_FORM_SCHEMA_UNAVAILABLE"); }
    }

    static Map<String, String> generate(String content) {
        try {
            var document = (TemplateDocument) TemplateDocument.type.getTypeSystem().parse(SafeXml.parse(content),
                    TemplateDocument.type, new XmlOptions().setLoadExternalDTD(false).setLoadDTDGrammar(false));
            var model = OPTParser.parse(document.getTemplate());
            preserveCodeConstraints(model,content);
            if (model.getTree() == null || !model.getLanguages().contains(model.getDefaultLanguage()))
                throw new EngineException("ENGINE_WEB_TEMPLATE_INVALID");
            String json = Json.MAPPER.writeValueAsString(model);
            return Map.of("format", "web_template_json", "content", json, "sha256", NativeEngine.sha256(json), "adapter", "SDK form projection with closed code lists restored from exact OPT constraints; source OPT unchanged");
        } catch (Exception error) {
            throw new EngineException("ENGINE_WEB_TEMPLATE_GENERATION_FAILED");
        }
    }
}
