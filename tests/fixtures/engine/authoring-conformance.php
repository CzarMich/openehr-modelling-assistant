<?php

declare(strict_types=1);

require '/app/vendor/autoload.php';

use OpenEHR\Assistant\Domain\Modelling\ArchetypeSource;
use OpenEHR\Assistant\Domain\Modelling\TemplateAuthoringService;
use OpenEHR\Assistant\Validation\ModelValidator;

$root = 'openEHR-EHR-COMPOSITION.engine_fixture.v1';
$entry = 'openEHR-EHR-EVALUATION.engine_fixture.v1';
$second = 'openEHR-EHR-EVALUATION.second_fixture.v1';
$directory = '/app/engine/src/test/resources/legacy/';
$evaluation = file_get_contents($directory . 'evaluation.adl');
$evaluation = str_replace('allow_archetype CLUSTER[at0002] occurrences matches {0..*} matches { include archetype_id/value matches {/openEHR-EHR-CLUSTER\..*/} }', 'ELEMENT[at0002] occurrences matches {1..1} matches { value matches { DV_TEXT matches {*} } }', $evaluation);
$source = new class implements ArchetypeSource {
    public function fetch(string $identifier, ?string $source = null): array
    {
        throw new RuntimeException('Unexpected network/source lookup in synthetic acceptance.');
    }
};
$service = new TemplateAuthoringService($source, new ModelValidator());
$result = $service->generateOet('Synthetic wound advice authoring', $root, [], placements: [
    ['id' => 'advice', 'parent' => 'root', 'identifier' => $entry, 'path' => '/content', 'name' => 'Synthetic advice', 'max' => '*'],
    ['id' => 'contact', 'parent' => 'root', 'identifier' => $second, 'path' => '/content', 'name' => 'Synthetic contact', 'max' => '-1'],
], archetypes: [
    ['identifier' => $root, 'content' => file_get_contents($directory . 'composition.adl')],
    ['identifier' => $entry, 'content' => $evaluation],
    ['identifier' => $second, 'content' => str_replace($entry, $second, $evaluation)],
]);
echo json_encode($result, JSON_PRETTY_PRINT | JSON_THROW_ON_ERROR);
