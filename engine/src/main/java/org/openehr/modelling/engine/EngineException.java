package org.openehr.modelling.engine;

import java.util.*;

final class EngineException extends RuntimeException {
    final String code;
    final List<Map<String, Object>> findings;
    EngineException(String code) { this(code, List.of()); }
    EngineException(String code, List<Map<String, Object>> findings) {
        super(code); this.code = code; this.findings = List.copyOf(findings);
    }
}
