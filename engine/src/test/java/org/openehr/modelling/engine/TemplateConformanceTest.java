package org.openehr.modelling.engine;

import java.util.*;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;
import static org.openehr.modelling.engine.SafeXml.*;
import static org.openehr.modelling.engine.LegacyTemplateCompilerTest.*;

class TemplateConformanceTest {
    @Test void exportsCanonicalPrimitiveNamesWithoutTestAdaptation() throws Exception {
        String source = NativeEngineTest.fixture("legacy/cluster.adl");
        for (String domain : List.of("DV_TEXT matches { value matches {\"hello\"} }",
                "DV_BOOLEAN matches { value matches {True} }", "DV_COUNT matches { magnitude matches {|0..10|} }",
                "DV_QUANTITY matches { magnitude matches {|0.0..10.0|} units matches {\"g\"} }",
                "DV_DATE matches { value matches {2025-01-01} }", "DV_TIME matches { value matches {09:00:00} }",
                "DV_DATE_TIME matches { value matches {2025-01-01T09:00:00} }", "DV_DURATION matches { value matches {PT1H} }")) {
            String xml = LegacyOptWriterTest.write(source.replace("DV_TEXT matches {*}", domain));
            LegacyOptWriterTest.schema(xml);
            var nodes = parse(xml).getElementsByTagNameNS(OPT, "children");
            for (int i = 0; i < nodes.getLength(); i++) {
                var node = (org.w3c.dom.Element) nodes.item(i);
                if (type(node).equals("C_PRIMITIVE_OBJECT"))
                    assertEquals(text(node, "rm_type_name").toUpperCase(Locale.ROOT), text(node, "rm_type_name"));
            }
        }
    }
    @Test void acceptsQualifiedLocalCodesAndPreservesCodeSystem() throws Exception {
        String oet = NativeEngineTest.fixture("legacy/nested.oet");
        var deps = replace(dependencies(), 3, "DV_TEXT matches {*}" , "DV_CODED_TEXT matches { defining_code matches {[local::at0000, at0001]} }");
        String marker = "annotation=\"Synthetic annotation; not clinical advice.\"/>";
        String rule = "><constraint xsi:type=\"textConstraint\"><includedValues>local::at0001</includedValues></constraint></Rule>";
        String xml = new LegacyTemplateCompiler().compile(oet.replace(marker, rule), deps).content();
        assertTrue(xml.contains("<code_list>at0001</code_list>"));
        assertFalse(xml.contains("<code_list>at0000</code_list>"));
        rejected("ENGINE_TERMINOLOGY_SYSTEM_MISMATCH", oet.replace(marker, rule.replace("local::", "SNOMED-CT::")), deps);
    }
    @Test void acceptsNameConstraintAndAuthorWithoutSourceSubstitution() throws Exception {
        String oet = NativeEngineTest.fixture("legacy/nested.oet").replace("<definition ",
            "<description><original_author><item><key>name</key><value>Synthetic author</value></item></original_author><lifecycle_state>Initial</lifecycle_state></description><definition ");
        String marker = "annotation=\"Synthetic annotation; not clinical advice.\"/>";
        oet = oet.replace(marker, marker + "<nameConstraint><includedValues>Synthetic cluster</includedValues></nameConstraint>");
        String xml = new LegacyTemplateCompiler().compile(oet, dependencies()).content();
        assertTrue(xml.contains("<original_author id=\"name\">Synthetic author</original_author>"));
        assertTrue(xml.contains("<list>Synthetic cluster</list>"));
        assertTrue(xml.contains("<rm_type_name>STRING</rm_type_name>"));
    }
    @Test void emptyContextAndUnboundedPlacementRemainValid() throws Exception {
        String oet = NativeEngineTest.fixture("legacy/nested.oet");
        String xml = new LegacyTemplateCompiler().compile(oet.replace("</definition>", "<Context/></definition>")
                .replace(" max=\"1\"", " max=\"-1\""), dependencies()).content();
        LegacyOptWriterTest.schema(xml);
        assertFalse(xml.contains("<upper>-1</upper>"));
        assertTrue(xml.contains("<upper_unbounded>true</upper_unbounded>"));
    }
    @Test void omittedExistenceUsesAdlDefaultAndExplicitOptionalIsPreserved() throws Exception {
        String source = NativeEngineTest.fixture("legacy/cluster.adl");
        String xml = LegacyOptWriterTest.write(source.replace("value matches", "value existence matches {0..1} matches"));
        var root = one(parse(xml).getDocumentElement(), "definition", true);
        var value = LegacyTemplateCompiler.resolve(root, "/items[at0001]/value");
        assertEquals(0, LegacyTemplateCompiler.lower(one(value, "existence", true)));
        xml = LegacyOptWriterTest.write(source);
        root = one(parse(xml).getDocumentElement(), "definition", true);
        value = LegacyTemplateCompiler.resolve(root, "/items[at0001]/value");
        assertEquals(1, LegacyTemplateCompiler.lower(one(value, "existence", true)));
    }
    @Test void reportsMissingSecondaryLanguagesWithoutBlockingCompletePrimaryLanguage() throws Exception {
        var deps = replace(dependencies(), 3, "[\"de\"] = <items", "[\"fr\"] = <items");
        var report = new NativeEngine().execute(new Request("compile/template", NativeEngineTest.fixture("legacy/nested.oet"), deps));
        assertEquals(true, report.get("valid"));
        assertEquals("OPEN_FINDINGS", report.get("design_compliance"));
        String findings = report.get("findings").toString();
        assertTrue(findings.contains("de")); assertTrue(findings.contains("at0001"));
        assertTrue(findings.contains("openEHR-EHR-CLUSTER.engine_fixture.v1"));
        assertTrue(findings.contains("ENGINE_TEMPLATE_TRANSLATION_INCOMPLETE"));
        assertFalse(findings.contains("severity=error"));
        String xml = (String) ((Map<?, ?>) report.get("output")).get("content");
        LegacyOptWriterTest.schema(xml);
        var ontologies = parse(xml).getElementsByTagNameNS(OPT, "component_ontologies");
        boolean checked = false;
        for (int i = 0; i < ontologies.getLength(); i++) {
            var ontology = (org.w3c.dom.Element) ontologies.item(i);
            if (!ontology.getAttribute("archetype_id").equals(deps.get(3).identifier())) continue;
            var languages = children(ontology, "term_definitions").stream().map(e -> e.getAttribute("language")).toList();
            assertEquals(List.of("en", "fr"), languages);
            checked = true;
        }
        assertTrue(checked);
        assertTrue(xml.contains("Textelement"));
        var reversed = new NativeEngine().execute(new Request("compile/template", NativeEngineTest.fixture("legacy/nested.oet"), deps.reversed()));
        assertEquals(report.get("findings"), reversed.get("findings"));
        assertEquals(report.get("output"), reversed.get("output"));
    }
    @Test void emptySecondaryDescriptionIsWarningButEmptyPrimaryDescriptionBlocksCompilation() throws Exception {
        var deps = replace(dependencies(), 3, "description = <\"Synthetischer Wert\">", "description = <\"\">");
        var report = new NativeEngine().execute(new Request("compile/template", NativeEngineTest.fixture("legacy/nested.oet"), deps));
        assertEquals(true, report.get("valid"));
        assertEquals("OPEN_FINDINGS", report.get("design_compliance"));
        var findings = (List<?>) report.get("findings");
        assertEquals(1, findings.size());
        var finding = (Map<?, ?>) findings.getFirst();
        assertEquals("warning", finding.get("severity"));
        assertEquals(List.of("description"), finding.get("missing_fields"));
        assertEquals(Map.of("source", deps.get(3).identifier(), "language", "de", "code", "at0001"), finding.get("evidence"));
        assertEquals("PASS", ((Map<?, ?>) report.get("language_validation")).get("primary_language_terms"));
        assertEquals("OPEN_FINDINGS", ((Map<?, ?>) report.get("checks")).get("multilingual_terms"));
        String xml = (String) ((Map<?, ?>) report.get("output")).get("content");
        LegacyOptWriterTest.schema(xml);
        assertTrue(xml.contains("Textelement"));
        assertTrue(deps.get(3).content().contains("description = <\"\">"));
        deps = replace(dependencies(), 3, "description = <\"Synthetic value\">", "description = <\"\">");
        report = new NativeEngine().execute(new Request("compile/template", NativeEngineTest.fixture("legacy/nested.oet"), deps));
        assertEquals(false, report.get("valid"));
        assertFalse(report.containsKey("output"));
        assertTrue(report.get("findings").toString().contains("language=en"));
        assertTrue(report.get("findings").toString().contains("severity=error"));
    }
    @Test void contextPlacementReportsMandatoryClusterBehindOptionalAncestors() throws Exception {
        var deps = dependencies();
        var root = replace(deps.subList(0, 1), 0, "COMPOSITION[at0000] matches {", "COMPOSITION[at0000] matches { context existence matches {0..1} matches { EVENT_CONTEXT matches { other_context existence matches {0..1} matches { ITEM_TREE[at0001] matches { items cardinality matches {0..*; unordered} matches { allow_archetype CLUSTER[at0001] occurrences matches {0..*} matches { include archetype_id/value matches {/openEHR-EHR-CLUSTER.*/} } } } } } }");
        var selected = new ArrayList<>(root); selected.add(deps.get(3));
        String oet = "<template xmlns=\"openEHR/v1/Template\" xmlns:xsi=\"http://www.w3.org/2001/XMLSchema-instance\"><id>context-fixture</id><name>Synthetic context placement</name><definition xsi:type=\"COMPOSITION\" archetype_id=\"openEHR-EHR-COMPOSITION.engine_fixture.v1\"><Context><Items xsi:type=\"CLUSTER\" archetype_id=\"openEHR-EHR-CLUSTER.engine_fixture.v1\" path=\"/context/other_context[at0001]/items[at0001]\" min=\"1\" max=\"1\"/></Context></definition></template>";
        var report = new NativeEngine().execute(new Request("compile/template", oet, selected));
        assertEquals(true, report.get("valid"));
        assertEquals("OPEN_FINDINGS", report.get("design_compliance"));
        assertTrue(report.get("findings").toString().contains("MANDATORY_NODE_OPTIONAL_ANCESTOR"));
        assertTrue(report.get("findings").toString().contains("/context/other_context"));
    }
    @Test void distinctArchetypesCanShareAPlacementWhileDuplicatesAreRejected() throws Exception {
        String oet = NativeEngineTest.fixture("legacy/nested.oet");
        var deps = new ArrayList<>(dependencies());
        String cluster = deps.get(3).content().replace("CLUSTER.engine_fixture.v1", "CLUSTER.second_fixture.v1");
        deps.add(new Request.Dependency("openEHR-EHR-CLUSTER.second_fixture.v1", cluster, NativeEngine.sha256(cluster)));
        String placement = "<Items xsi:type=\"CLUSTER\" archetype_id=\"openEHR-EHR-CLUSTER.second_fixture.v1\" path=\"/data[at0001]/items[at0002]\" min=\"0\" max=\"1\"/>";
        String xml = new LegacyTemplateCompiler().compile(oet.replace("</Item>", placement + "</Item>"), deps).content();
        LegacyOptWriterTest.schema(xml);
        assertTrue(xml.contains("CLUSTER.second_fixture.v1"));
        rejected("ENGINE_OET_PLACEMENT_AMBIGUOUS", oet.replace("</Item>", placement + placement + "</Item>"), deps);
    }

    @Test void preservesOptionalEventStateAndDiagnosesMissingDefaultLanguage() throws Exception {
        String source = NativeEngineTest.fixture("legacy/cluster.adl");
        source = source.replace("openEHR-EHR-CLUSTER.engine_fixture.v1", "openEHR-EHR-OBSERVATION.engine_fixture.v1");
        int start = source.indexOf("    CLUSTER[at0000]");
        int end = source.indexOf("\nontology", start);
        source = source.substring(0, start) + "OBSERVATION[at0000] matches { data matches { HISTORY[at0001] matches { events cardinality matches {0..*; unordered} matches { POINT_EVENT[at0001] occurrences matches {0..*} matches { state existence matches {0..1} matches { ITEM_TREE[at0001] matches {*} } data matches { ITEM_TREE[at0001] matches {*} } } } } } }" + source.substring(end);
        String xml = LegacyOptWriterTest.write(source);
        var root = one(parse(xml).getDocumentElement(), "definition", true);
        var state = LegacyTemplateCompiler.resolve(root, "/data[at0001]/events[at0001]/state");
        assertEquals(0, LegacyTemplateCompiler.lower(one(state, "existence", true)));
        var deps = replace(dependencies(), 3, "[\"en\"] = <items", "[\"fr\"] = <items");
        var report = new NativeEngine().execute(new Request("compile/template", NativeEngineTest.fixture("legacy/nested.oet"), deps));
        assertEquals(false, report.get("valid"));
        assertTrue(report.get("findings").toString().contains("language=en"));
    }

}
