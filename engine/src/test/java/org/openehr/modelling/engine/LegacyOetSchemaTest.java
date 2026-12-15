package org.openehr.modelling.engine;
import java.util.*;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;
class LegacyOetSchemaTest {
    @Test void rejectsExactFaultyExportsBeforeDependencyCompilation() throws Exception {
        for (String name : List.of("Schizophrenia_diagnosis_review","Wound_care_procedure","Hypertension_clinical_review","Hypertension_diagnosis_and_longitudinal_monitoring","AKI_longitudinal_observations")) {
            String content = NativeEngineTest.fixture("interoperability/"+name+".invalid.oet");
            var report = new NativeEngine().execute(new Request("compile/template",content,List.of()));
            assertEquals(false,report.get("valid"));
            assertEquals("oet_schema_validation",report.get("completed_stage"));
            assertFalse(report.containsKey("output"));
            String findings = report.get("findings").toString();
            assertTrue(findings.contains("OET_SCHEMA_INVALID"));
            assertTrue(findings.contains("use"));
        }
    }
    @Test void rejectsMissingMisuseAndNonIntegerUpperBound() throws Exception {
        String old = NativeEngineTest.fixture("interoperability/Wound_care_procedure.invalid.oet");
        assertThrows(EngineException.class,()->LegacyOetSchema.validate(old.replace("</purpose>","</purpose><use/>")));
        String complete = old.replace("</purpose>","</purpose><use/><misuse/>");
        LegacyOetSchema.validate(complete);
        assertThrows(EngineException.class,()->LegacyOetSchema.validate(complete.replace("path=\"/content\"","path=\"/content\" max=\"*\"")));
        LegacyOetSchema.validate(complete.replace("path=\"/content\"","path=\"/content\" max=\"-1\""));
    }
}
