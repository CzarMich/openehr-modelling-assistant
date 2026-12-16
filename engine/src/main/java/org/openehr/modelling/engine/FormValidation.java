package org.openehr.modelling.engine;

import java.util.*;
import java.util.regex.*;
import org.apache.xmlbeans.XmlOptions;
import org.openehr.schemas.v1.TemplateDocument;
import org.ehrbase.openehr.sdk.webtemplate.parser.OPTParser;
import org.ehrbase.openehr.sdk.webtemplate.filter.Filter;
import org.ehrbase.openehr.sdk.webtemplate.model.WebTemplateNode;
import org.ehrbase.openehr.sdk.serialisation.flatencoding.FlatJasonProvider;
import org.ehrbase.openehr.sdk.serialisation.flatencoding.FlatFormat;
import org.ehrbase.openehr.sdk.serialisation.jsonencoding.CanonicalJson;

/** Private, synthetic form testing. Never exposed as a general MCP composition tool. */
final class FormValidation {
    private record Allowed(Pattern pattern, List<Integer> maxima, String path, String inputPath, String inputType, List<String> allowedValues) {
        boolean accepts(String key) {
            var match=pattern.matcher(key);
            if(!match.matches()) return false;
            for(int i=0;i<maxima.size();i++) {
                String index=match.group(i+1);
                if(index==null) continue;
                try { if(Long.parseLong(index)>=maxima.get(i) && maxima.get(i)>=0) return false; }
                catch(NumberFormatException error) { return false; }
            }
            return true;
        }
    }
    private static void collect(WebTemplateNode node,String prefix,String displayPrefix,List<Integer> maxima,List<Allowed> rules,boolean root,int depth) {
        if(depth>64||rules.size()>20000) throw new EngineException("ENGINE_FORM_SCHEMA_LIMIT");
        if(node.getMax()==0) return;
        var bounds=new ArrayList<>(maxima);
        String segment=Pattern.quote(node.getId());
        if(!root) {
            segment+="(?::(0|[1-9][0-9]{0,8}))?";
            bounds.add(node.getMax());
        }
        String path=prefix.isEmpty()?segment:prefix+"/"+segment;
        String display=(displayPrefix.isEmpty()?node.getId():displayPrefix+"/"+node.getId())+(!root&&node.isMulti()?":0":"");
        for(var input:node.getInputs()) {
            String suffix=input.getSuffix()==null||input.getSuffix().isBlank()?"":"\\|"+Pattern.quote(input.getSuffix());
            rules.add(new Allowed(Pattern.compile("^"+path+suffix+"$"),List.copyOf(bounds),node.getAqlPath(),display+(input.getSuffix()==null||input.getSuffix().isBlank()?"":"|"+input.getSuffix()),input.getType(),!Boolean.TRUE.equals(input.getListOpen())?input.getList().stream().map(item->item.getValue()).toList():List.of()));
        }
        if("DV_CODED_TEXT".equals(node.getRmType())||"CODE_PHRASE".equals(node.getRmType()))
            rules.add(new Allowed(Pattern.compile("^"+path+"\\|terminology$"),List.copyOf(bounds),node.getAqlPath(),display+"|terminology","TEXT",node.getInputs().stream().map(input->input.getTerminology()).filter(Objects::nonNull).distinct().toList()));
        for(var child:node.getChildren()) collect(child,path,display,bounds,rules,false,depth+1);
    }
    private static int commonPrefix(String left,String right){int i=0;while(i<Math.min(left.length(),right.length())&&left.charAt(i)==right.charAt(i))i++;return i;}
    private static void setProfileRmRelease(com.fasterxml.jackson.databind.JsonNode node,String path,List<Map<String,String>> actions,int depth) {
        if(depth>128) throw new EngineException("ENGINE_FORM_SCHEMA_LIMIT");
        if(node.isObject()) {
            if(path.endsWith("/archetype_details") && node.has("archetype_id") && !LegacyTemplateCompiler.RM_RELEASE.equals(node.path("rm_version").asText())) {
                String original=node.path("rm_version").asText();
                ((com.fasterxml.jackson.databind.node.ObjectNode)node).put("rm_version",LegacyTemplateCompiler.RM_RELEASE);
                actions.add(Map.of("code","FORM_ARCHETYPED_RM_RELEASE","path",path+"/rm_version",
                    "from",original,"to",LegacyTemplateCompiler.RM_RELEASE,
                    "reason","Use the selected native OPT compatibility profile instead of the SDK skeleton default."));
            }
            var fields=node.fields();
            while(fields.hasNext()) {var field=fields.next();setProfileRmRelease(field.getValue(),path+"/"+field.getKey(),actions,depth+1);}
        } else if(node.isArray()) for(int i=0;i<node.size();i++)setProfileRmRelease(node.get(i),path+"/"+i,actions,depth+1);
    }
    static Map<String,Object> validate(Request request,Map<String,Object> result) {
        if(request.dependencies().size()!=1) throw new EngineException("ENGINE_EXACT_OPT_REQUIRED");
        var dependency=request.dependencies().getFirst();
        if(!NativeEngine.sha256(dependency.content()).equals(dependency.sha256())) throw new EngineException("ENGINE_DEPENDENCY_HASH_MISMATCH");
        try {
            var document=(TemplateDocument)TemplateDocument.type.getTypeSystem().parse(SafeXml.parse(dependency.content()),
                TemplateDocument.type,new XmlOptions().setLoadExternalDTD(false).setLoadDTDGrammar(false));
            if(!document.validate()) throw new EngineException("ENGINE_OPT_SCHEMA_INVALID");
            var original=OPTParser.parse(document.getTemplate());
            if(!original.getTemplateId().equals(dependency.identifier())) throw new EngineException("ENGINE_TEMPLATE_ID_MISMATCH");
            LegacyWebTemplate.preserveCodeConstraints(original,dependency.content());
            var form=new Filter().filter(original);
            var parser=Json.MAPPER.createParser(request.content());
            com.fasterxml.jackson.databind.JsonNode flat=Json.MAPPER.readTree(parser);
            if(flat==null||!flat.isObject()||parser.nextToken()!=null||flat.size()>10000) throw new EngineException("ENGINE_FORM_INPUT_INVALID");
            var rules=new ArrayList<Allowed>();
            collect(form.getTree(),"","",List.of(),rules,true,0);
            Set<String> context=Set.of("ctx/language","ctx/territory","ctx/composer_name","ctx/time");
            var findings=new ArrayList<Map<String,Object>>();
            var fields=flat.fields();
            while(fields.hasNext()) {
                var field=fields.next();
                if(!field.getValue().isValueNode()||field.getKey().length()>4096||
                    (!context.contains(field.getKey())&&rules.stream().noneMatch(rule->rule.accepts(field.getKey())))) {
                    if(findings.size()<100) {
                        var expected=rules.stream().sorted(Comparator.comparingInt((Allowed rule)->commonPrefix(rule.inputPath(),field.getKey())).reversed()).limit(5)
                            .map(rule->Map.of("path",rule.inputPath(),"type",rule.inputType())).distinct().toList();
                        findings.add(Map.of("severity","error","code","UNEXPECTED_FORM_PATH",
                            "path",field.getKey(),"message","This path or repetition is not permitted by the selected template.",
                            "remediation","Use a field and repeat count from this exact template's form schema.",
                            "expected_inputs",expected));
                    }
                }
            }
            var supplied=flat.fields();
            while(supplied.hasNext()){
                var field=supplied.next();if(field.getValue().isNull())continue;
                var matching=rules.stream().filter(rule->rule.accepts(field.getKey())).toList();
                if(!matching.isEmpty()&&matching.stream().allMatch(rule->!rule.allowedValues().isEmpty()&&!rule.allowedValues().contains(field.getValue().asText())))
                    findings.add(Map.of("severity","error","code","FORM_VALUE_NOT_ALLOWED","path",field.getKey(),
                        "message","This value is outside the template's permitted list.","expected_values",matching.stream().flatMap(rule->rule.allowedValues().stream()).distinct().toList(),
                        "remediation","Choose a value and terminology version permitted by the exact template."));
            }
            result.put("profile","SYNTHETIC_WEB_TEMPLATE_FLAT_OPT14");
            result.put("template_id",original.getTemplateId());
            result.put("template_sha256",dependency.sha256());
            result.put("values_persisted",false); result.put("sent_to_cdr",false);
            result.put("clinical_approval",false);
            if(!findings.isEmpty()) {
                result.put("valid",false);result.put("status","FAIL");result.put("findings",findings);
                result.put("completed_stage","form_path_validation");return result;
            }
            var format=new FlatJasonProvider(id->id.equals(original.getTemplateId())?Optional.of(document.getTemplate()):Optional.empty())
                .buildFlatJson(FlatFormat.SIM_SDT,original.getTemplateId());
            var composition=format.unmarshal(request.content(),com.nedap.archie.rm.composition.Composition.class);
            com.fasterxml.jackson.databind.JsonNode canonicalModel=Json.MAPPER.readTree(CanonicalJson.DEFAULT_INSTANCE.marshal(composition));
            var actions=new ArrayList<Map<String,String>>();
            setProfileRmRelease(canonicalModel,"",actions,0);
            String canonical=Json.MAPPER.writeValueAsString(canonicalModel);
            result.put("form_actions",actions);
            result.put("rm_release",LegacyTemplateCompiler.RM_RELEASE);
            CompositionValidation.validate(new Request("validate/composition",canonical,request.dependencies()),result);
            result.put("profile","SYNTHETIC_WEB_TEMPLATE_FLAT_OPT14");
            result.put("composition",Map.of("format","canonical_json","content",canonical,"sha256",NativeEngine.sha256(canonical)));
            result.put("completed_stage","form_composition_validation");
            return result;
        } catch(EngineException error) { throw error; }
        catch(Exception error) { throw new EngineException("ENGINE_FORM_INPUT_INVALID"); }
    }
}
