package org.openehr.modelling.engine;
import org.junit.jupiter.api.Test;
import java.util.*;
import static org.junit.jupiter.api.Assertions.*;
class ModelHierarchyTest {
    @Test void inspectionPreservesExplicitParentageForLegacyAndAdl2Models() throws Exception {
        for (var report : List.of(
                NativeEngineTest.run("compile/template", NativeEngineTest.fixture("legacy/nested.oet"), LegacyTemplateCompilerTest.dependencies()),
                NativeEngineTest.run("inspect/archetype", NativeEngineTest.fixture("cluster.adls"), List.of()))) {
            assertEquals(true, report.get("valid"));
            var paths = (List<Map<String, Object>>) ((Map<?, ?>) report.get("inspection")).get("paths");
            assertTrue(paths.size() >= 3);
            for (var node : paths) if ("DV_TEXT".equals(node.get("rm_type")) && ((String) node.get("path")).matches(".*/value(?:\\[.*\\])?"))
                assertEquals("ELEMENT", paths.get((Integer) node.get("parent_index")).get("rm_type"));
            assertNull(paths.getFirst().get("parent_index"));
            for (int i = 0; i < paths.size(); i++) {
                assertEquals(i, paths.get(i).get("index"));
                if (i > 0) {
                    int parent = (Integer) paths.get(i).get("parent_index");
                    assertTrue(parent >= 0 && parent < i);
                    assertTrue(paths.get(parent).containsKey("attributes"));
                }
            }
        }
    }
    @Test void rawOptInspectionExportsTheActualWebTemplateAndReportsTheExecutedCheck() throws Exception {
        var compiled = NativeEngineTest.run("compile/template", NativeEngineTest.fixture("legacy/nested.oet"), LegacyTemplateCompilerTest.dependencies());
        var output = (Map<?, ?>) compiled.get("output");
        var inspected = NativeEngineTest.run("inspect/opt", (String)output.get("content"), List.of());
        assertEquals("PASS", ((Map<?, ?>)inspected.get("checks")).get("web_template_generation"));
        assertEquals(compiled.get("web_template"), inspected.get("web_template"));
        assertEquals(false, inspected.get("clinical_approval"));
    }

}
