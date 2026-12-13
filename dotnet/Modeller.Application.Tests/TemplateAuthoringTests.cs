using System.Text.Json.Nodes;
using System.Xml.Linq;
using Modeller.Application;
using Modeller.Core;

internal static class TemplateAuthoringTests
{
    public static async Task Run(Action<bool,string> check)
    {
        using var engine = new StandardsGateway(); using var remote = new RemoteDefinitions();
        var authoring = new TemplateAuthoring(engine, remote);
        var rootDirectory = new DirectoryInfo(AppContext.BaseDirectory);
        while (rootDirectory is not null && !Directory.Exists(Path.Combine(rootDirectory.FullName, "engine"))) rootDirectory = rootDirectory.Parent;
        var fixture = Path.Combine((rootDirectory ?? throw new DirectoryNotFoundException("Repository engine fixtures not found")).FullName, "engine", "src", "test", "resources", "legacy");
        string composition = File.ReadAllText(Path.Combine(fixture, "composition.adl"));
        string evaluation = File.ReadAllText(Path.Combine(fixture, "evaluation.adl"));
        evaluation = evaluation.Replace("""allow_archetype CLUSTER[at0002] occurrences matches {0..*} matches { include archetype_id/value matches {/openEHR-EHR-CLUSTER\..*/} }""", "ELEMENT[at0002] occurrences matches {1..1} matches { value matches { DV_TEXT matches {*} } }", StringComparison.Ordinal);
        const string root = "openEHR-EHR-COMPOSITION.engine_fixture.v1";
        const string first = "openEHR-EHR-EVALUATION.engine_fixture.v1";
        const string second = "openEHR-EHR-EVALUATION.second_fixture.v1";
        var input = new JsonObject {
            ["name"] = "Synthetic wound advice authoring", ["composition"] = root,
            ["archetypes"] = new JsonArray(
                new JsonObject { ["identifier"] = root, ["content"] = composition },
                new JsonObject { ["identifier"] = first, ["content"] = evaluation },
                new JsonObject { ["identifier"] = second, ["content"] = evaluation.Replace(first, second, StringComparison.Ordinal) }),
            ["placements"] = new JsonArray(
                new JsonObject { ["id"] = "advice", ["parent"] = "root", ["identifier"] = first, ["path"] = "/content", ["name"] = "Synthetic advice", ["max"] = "*" },
                new JsonObject { ["id"] = "contact", ["parent"] = "root", ["identifier"] = second, ["path"] = "/content", ["name"] = "Synthetic contact", ["max"] = "-1" })
        };
        var result = await authoring.Build(input, default);
        XNamespace ns = "openEHR/v1/Template";
        var entries = XDocument.Parse(result["content"]!.GetValue<string>()).Descendants(ns + "Content").ToArray();
        check(entries.Length == 2 && entries.All(e => (string?)e.Attribute("path") == "/content"), "distinct archetypes share a parent attribute");
        check(entries[0].Attribute("name")?.Value == "Synthetic advice" && !entries[0].Elements(ns + "name").Any(), "authoring emits compiler-compatible name attributes");
        check(result["native_compile_check"]?["status"]?.GetValue<string>() == "NOT_EXECUTED" && result["clinical_approval"]?.GetValue<bool>() == false, "missing engine remains unexecuted and unapproved");
        var directory = Environment.GetEnvironmentVariable("MODELLER_TEMPLATE_EVIDENCE_DIRECTORY");
        if (!string.IsNullOrEmpty(directory)) {
            Directory.CreateDirectory(directory);
            File.WriteAllText(Path.Combine(directory, "csharp-authoring.json"), result.ToJsonString());
        }
        ((JsonObject)((JsonArray)input["placements"]!)[1]!)["identifier"] = first;
        try { await authoring.Build(input, default); throw new Exception("Ambiguous duplicate placement was accepted."); }
        catch (ProcessingException error) { check(error.Code == "OET_PLACEMENT_INVALID", "same-archetype sibling ambiguity is rejected"); }
    }
}
