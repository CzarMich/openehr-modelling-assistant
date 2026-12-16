package org.openehr.modelling.engine;
import org.junit.jupiter.api.Test;
import java.util.*;
import static org.junit.jupiter.api.Assertions.*;

class FormValidationTest {
    static String opt() throws Exception {
        var compiled=NativeEngineTest.run("compile/template",NativeEngineTest.fixture("legacy/nested.oet"),LegacyTemplateCompilerTest.dependencies());
        return (String)((Map<?,?>)compiled.get("output")).get("content");
    }
    static Map<String,Object> run(Map<String,Object> values) throws Exception {
        String opt=opt();
        return NativeEngineTest.run("validate/form",Json.MAPPER.writeValueAsString(values),
            List.of(new Request.Dependency("Synthetic Legacy Compiler Test",opt,NativeEngine.sha256(opt))));
    }
    static Map<String,Object> values() {
        var map=new LinkedHashMap<String,Object>();
        map.put("ctx/language","en");map.put("ctx/territory","UG");map.put("ctx/composer_name","Synthetic studio tester");
        map.put("fixture/category|terminology","openehr");map.put("fixture/category|code","431");map.put("fixture/category|value","persistent");
        map.put("fixture/synthetic_section/fixture/fixture/text_element","Synthetic value");
        return map;
    }
    @Test void buildsAndValidatesSyntheticCanonicalContentAgainstTheExactOpt() throws Exception {
        var report=run(values());
        assertEquals(true,report.get("valid"),report.toString());
        assertEquals(false,report.get("values_persisted"));
        assertEquals(false,report.get("sent_to_cdr"));
        assertEquals(false,report.get("clinical_approval"));
        var composition=(Map<?,?>)report.get("composition");
        assertEquals(NativeEngine.sha256((String)composition.get("content")),composition.get("sha256"));
        assertEquals(NativeEngine.sha256(opt()),report.get("template_sha256"));
        assertTrue(report.get("form_actions").toString().contains("FORM_ARCHETYPED_RM_RELEASE"));
        assertTrue(((String)composition.get("content")).contains("\"rm_version\":\""+LegacyTemplateCompiler.RM_RELEASE+"\""));
        assertFalse(((String)composition.get("content")).contains("\"rm_version\":\"1.0.4\""));
    }
    @Test void reportsMissingValuesAndRejectsUnknownPathsAndExcessRepetitions() throws Exception {
        var missing=values();missing.remove("fixture/synthetic_section/fixture/fixture/text_element");
        assertEquals(false,run(missing).get("valid"));
        for(String bad:List.of("fixture/unexpected_field","fixture/synthetic_section/fixture/fixture/text_element:1","ctx/unexpected_context")) {
            var values=values();values.put(bad,"Synthetic value");
            var report=run(values);
            assertEquals(false,report.get("valid"));
            assertEquals("form_path_validation",report.get("completed_stage"));
            assertFalse(report.containsKey("composition"));
            assertTrue(report.get("findings").toString().contains("UNEXPECTED_FORM_PATH"));
        }
    }
    @Test void nativeFormChecksRespectQuantityUnitsCountsBooleansAndConstrainedCodes() throws Exception {
        record ValueCase(String constraint,String suffix,Object good,Object bad,Map<String,Object> companions) {}
        for(var value:List.of(
                new ValueCase("DV_COUNT matches { magnitude matches {|0..10|} }","",5,11,Map.of()),
                new ValueCase("DV_BOOLEAN matches { value matches {False} }","",false,true,Map.of()),
                new ValueCase("C_DV_QUANTITY <list = <[\"1\"] = <units = <\"mm[Hg]\"> magnitude = <|0.0..300.0|>>>>","|magnitude",120,500,Map.of("|unit","mm[Hg]")),
                new ValueCase("DV_CODED_TEXT matches { defining_code matches {[fixture(2026)::EXAMPLE]} }","|code","EXAMPLE","WRONG",Map.of("|value","Synthetic coded value","|terminology","fixture(2026)")))) {
            var dependencies=new ArrayList<Request.Dependency>();
            for(var original:LegacyTemplateCompilerTest.dependencies()){
                String content=original.content();
                if(original.identifier().contains("-CLUSTER."))content=content.replace("DV_TEXT matches {*}",value.constraint());
                dependencies.add(new Request.Dependency(original.identifier(),content,NativeEngine.sha256(content)));
            }
            var compiled=NativeEngineTest.run("compile/template",NativeEngineTest.fixture("legacy/nested.oet"),dependencies);
            assertEquals(true,compiled.get("valid"),compiled.toString());
            String opt=(String)((Map<?,?>)compiled.get("output")).get("content");
            if(value.constraint().startsWith("DV_CODED_TEXT")) {
                for(String projection:List.of("web_template","form_schema")) {
                    var exported=(Map<?,?>)compiled.get(projection);
                    var tree=Json.MAPPER.readTree((String)exported.get("content"));
                    assertTrue(tree.toString().contains("\"value\":\"EXAMPLE\""),projection+" must retain the exact OPT code list");
                    assertTrue(tree.toString().contains("\"listOpen\":false"),projection+" must retain the closed constraint");
                    assertTrue(exported.get("adapter").toString().contains("source OPT unchanged"));
                }
            }
            var exact=List.of(new Request.Dependency("Synthetic Legacy Compiler Test",opt,NativeEngine.sha256(opt)));
            var inputs=values();String path="fixture/synthetic_section/fixture/fixture/text_element";
            inputs.remove(path);inputs.put(path+value.suffix(),value.good());
            for(var companion:value.companions().entrySet())inputs.put(path+companion.getKey(),companion.getValue());
            var good=NativeEngineTest.run("validate/form",Json.MAPPER.writeValueAsString(inputs),exact);
            assertEquals(true,good.get("valid"),value.constraint()+" "+good);
            if(value.constraint().startsWith("DV_CODED_TEXT")) {
                String canonical=(String)((Map<?,?>)good.get("composition")).get("content");
                String wrong=canonical.replace("\"code_string\":\"EXAMPLE\"","\"code_string\":\"WRONG\"");
                assertNotEquals(canonical,wrong);
                var canonicalReport=CompositionValidation.validate(new Request("validate/composition",wrong,exact),new LinkedHashMap<>());
                assertEquals(false,canonicalReport.get("valid"),"Canonical validation must retain the same closed code constraint");
            }
            inputs.put(path+value.suffix(),value.bad());
            var bad=NativeEngineTest.run("validate/form",Json.MAPPER.writeValueAsString(inputs),exact);
            assertEquals(false,bad.get("valid"),value.constraint()+" must reject "+value.bad());
        }
    }

}
