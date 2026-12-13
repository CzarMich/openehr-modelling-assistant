package org.openehr.modelling.engine;

import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;

class OptSemanticComparisonTest {
    @Test void detectsConstraintChangesEvenWhenBothDocumentsCompile() throws Exception {
        String xml = new LegacyTemplateCompiler().compile(NativeEngineTest.fixture("legacy/nested.oet"), LegacyTemplateCompilerTest.dependencies()).content();
        assertEquals("EQUIVALENT_SUPPORTED_PROFILE", OptSemanticComparison.compare(xml, xml.replace("><", ">\n  <")).get("status"));
        String changed = xml.replace("<list>Synthetic section</list>", "<list>Changed section</list>");
        assertEquals("DIFFERENT", OptSemanticComparison.compare(xml, changed).get("status"));
        var doc = SafeXml.parse(xml);
        var root = SafeXml.one(doc.getDocumentElement(), "definition", true);
        var attribute = LegacyTemplateCompiler.resolve(root, "/content");
        SafeXml.one(SafeXml.one(attribute, "existence", true), "lower", true).setTextContent("0");
        changed = SafeXml.serialize(doc);
        assertEquals("DIFFERENT", OptSemanticComparison.compare(xml, changed).get("status"));
    }
}
