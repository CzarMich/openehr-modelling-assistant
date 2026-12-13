package org.openehr.modelling.engine;

import java.nio.file.*;
import java.util.*;
import org.w3c.dom.Element;
import static org.openehr.modelling.engine.SafeXml.*;

/** Compare supported OPT constraints and ontologies, independent of XML formatting/order. */
public final class OptSemanticComparison {
    static Map<String, Object> compare(String before, String after) {
        var left = snapshot(before); var right = snapshot(after);
        Set<String> keys = new TreeSet<>(left.keySet()); keys.addAll(right.keySet());
        List<Map<String, Object>> differences = new ArrayList<>();
        for (String key : keys) if (!Objects.equals(left.get(key), right.get(key))) {
            Map<String, Object> change = new LinkedHashMap<>(); change.put("location", key);
            change.put("before", left.get(key)); change.put("after", right.get(key)); differences.add(change);
        }
        return Map.of("status", differences.isEmpty() ? "EQUIVALENT_SUPPORTED_PROFILE" : "DIFFERENT",
            "before_sha256", NativeEngine.sha256(before), "after_sha256", NativeEngine.sha256(after),
            "differences", differences, "clinical_approval", false,
            "scope", "RM structure, existence, occurrences, cardinality, exclusions, value/name constraints, exact archetype versions and multilingual ontologies.",
            "normalizations", List.of("XML namespace prefixes and element formatting", "Unordered constraint/ontology sibling serialization order"));
    }
    private static Map<String, String> snapshot(String xml) {
        LegacyOptProfile.inspect(xml);
        Element root = parse(xml).getDocumentElement();
        Map<String, String> result = new TreeMap<>();
        node(one(root, "definition", true), "/definition", result);
        for (String field : List.of("language", "template_id", "ontology", "component_ontologies")) {
            for (Element value : children(root, field)) {
                String key = "/" + field + (value.hasAttribute("archetype_id") ? "[" + value.getAttribute("archetype_id") + "]" : "");
                if (result.putIfAbsent(key, canonical(value)) != null) throw new EngineException("ENGINE_OPT14_PATH_AMBIGUOUS");
            }
        }
        return result;
    }
    private static void node(Element node, String path, Map<String, String> result) {
        Map<String, Object> fields = new TreeMap<>(); fields.put("kind", type(node));
        for (Element field : children(node)) if (!field.getLocalName().equals("attributes"))
            fields.computeIfAbsent(field.getLocalName(), ignored -> new ArrayList<String>());
        for (String key : new ArrayList<>(fields.keySet())) if (!key.equals("kind"))
            fields.put(key, children(node, key).stream().map(OptSemanticComparison::canonical).sorted().toList());
        result.put(path, fields.toString());
        for (Element attribute : children(node, "attributes")) {
            String attributePath = path + "/" + text(attribute, "rm_attribute_name");
            result.put(attributePath + "/existence", canonical(one(attribute, "existence", true)));
            result.put(attributePath + "/kind", type(attribute));
            Element cardinality = one(attribute, "cardinality", false);
            if (cardinality != null) result.put(attributePath + "/cardinality", canonical(cardinality));
            List<String> childOrder = new ArrayList<>();
            Set<String> identities = new HashSet<>();
            for (Element child : children(attribute, "children")) {
                String id = one(child, "archetype_id", false) == null ? text(child, "node_id") : text(one(child, "archetype_id", true), "value");
                if (id.isEmpty()) id = text(child, "rm_type_name");
                if (!identities.add(id)) throw new EngineException("ENGINE_OPT14_PATH_AMBIGUOUS");
                childOrder.add(id);
                node(child, attributePath + "[" + id + "]", result);
            }
            if (cardinality != null && "true".equals(text(cardinality, "is_ordered")))
                result.put(attributePath + "/child_order", childOrder.toString());
        }
    }
    private static String canonical(Element element) {
        Map<String, String> attrs = new TreeMap<>();
        var attributes = element.getAttributes();
        for (int i = 0; i < attributes.getLength(); i++) {
            var attr = attributes.item(i);
            if (javax.xml.XMLConstants.XMLNS_ATTRIBUTE_NS_URI.equals(attr.getNamespaceURI())) continue;
            attrs.put("{" + Objects.toString(attr.getNamespaceURI(), "") + "}" + attr.getLocalName(),
                XSI.equals(attr.getNamespaceURI()) && "type".equals(attr.getLocalName()) ? type(element) : attr.getNodeValue());
        }
        var children = children(element);
        return element.getLocalName() + attrs + (children.isEmpty() ? "=" + element.getTextContent()
            : children.stream().map(OptSemanticComparison::canonical).sorted().toList().toString());
    }
    public static void main(String[] args) throws Exception {
        if (args.length != 2) throw new IllegalArgumentException("Supply engine.opt and designer.opt paths.");
        Map<String, Object> report;
        try { report = compare(Files.readString(Path.of(args[0])), Files.readString(Path.of(args[1]))); }
        catch (EngineException error) {
            System.out.println(Json.MAPPER.writeValueAsString(Map.of("status", "NOT_COMPARED", "reason", error.code, "clinical_approval", false)));
            System.exit(2); return;
        }
        System.out.println(Json.MAPPER.writeValueAsString(report));
        if (!"EQUIVALENT_SUPPORTED_PROFILE".equals(report.get("status"))) System.exit(1);
    }
}
