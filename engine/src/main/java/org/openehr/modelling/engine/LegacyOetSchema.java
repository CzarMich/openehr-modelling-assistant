package org.openehr.modelling.engine;
import java.io.StringReader;
import java.util.*;
import javax.xml.XMLConstants;
import javax.xml.transform.stream.StreamSource;
import javax.xml.validation.Schema;
import javax.xml.validation.SchemaFactory;
import org.xml.sax.SAXParseException;
/** Published upstream OET schema, pinned and bundled; no network resolution. */
final class LegacyOetSchema {
    private static final Schema SCHEMA = load();
    private static Schema load() {
        try {
            var factory = SchemaFactory.newInstance(XMLConstants.W3C_XML_SCHEMA_NS_URI);
            factory.setFeature(XMLConstants.FEATURE_SECURE_PROCESSING, true);
            factory.setProperty(XMLConstants.ACCESS_EXTERNAL_DTD, "");
            factory.setProperty(XMLConstants.ACCESS_EXTERNAL_SCHEMA, "");
            try (var input = LegacyOetSchema.class.getResourceAsStream("/oet/CompositionTemplate.xsd")) {
                if (input == null) throw new IllegalStateException("Bundled OET schema missing");
                return factory.newSchema(new StreamSource(input));
            }
        } catch (Exception error) { throw new ExceptionInInitializerError(error); }
    }
    static void validate(String content) {
        SafeXml.parse(content);
        try {
            var validator = SCHEMA.newValidator();
            validator.setProperty(XMLConstants.ACCESS_EXTERNAL_DTD, "");
            validator.setProperty(XMLConstants.ACCESS_EXTERNAL_SCHEMA, "");
            validator.validate(new StreamSource(new StringReader(content.charAt(0) == 0xfeff ? content.substring(1) : content)));
        } catch (SAXParseException error) {
            String message = error.getMessage();
            if (message == null) message = "The OET does not match the published XML schema.";
            if (message.length() > 800) message = message.substring(0,800);
            throw new EngineException("ENGINE_OET_SCHEMA_INVALID", List.of(Map.of(
                "severity","error","code","OET_SCHEMA_INVALID","location","line:"+error.getLineNumber()+":column:"+error.getColumnNumber(),
                "message",message,"source","source",
                "remediation","Correct the reported OET element or attribute against the published schema. Required description details include purpose, use and misuse.")));
        } catch (Exception error) { throw new EngineException("ENGINE_OET_SCHEMA_INVALID"); }
    }
}
