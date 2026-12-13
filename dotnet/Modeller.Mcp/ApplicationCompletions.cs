using ModelContextProtocol;
using ModelContextProtocol.Protocol;

namespace Modeller.Mcp;

/// <summary>Bundled resource completion; never searches user projects or remote services.</summary>
public sealed class ApplicationCompletions
{
    private readonly Dictionary<(string Template, string Argument), string[]> values;
    private readonly HashSet<string> prompts;
    private static readonly string[] Templates =
    [
        "openehr://guides/{category}/{name}",
        "openehr://examples/{kind}/{name}",
        "openehr://spec/type/{component}/{name}"
    ];

    public ApplicationCompletions(string resourceRoot, IEnumerable<string> promptNames)
    {
        prompts = promptNames.ToHashSet(StringComparer.Ordinal);
        var guideNames = GuideRepository.Categories.SelectMany(category => Files(resourceRoot, "guides", category))
            .Where(file => file.EndsWith(".md", StringComparison.Ordinal))
            .Select(Path.GetFileNameWithoutExtension).OfType<string>().Distinct(StringComparer.Ordinal).ToArray();
        string[] kinds = ["aql", "flat", "structured", "archetypes"];
        var exampleNames = kinds.SelectMany(kind => Files(resourceRoot, "examples", kind))
            .Where(file => file != "README.md" && !file.StartsWith('_') &&
                (file.EndsWith(".md", StringComparison.Ordinal) || file.EndsWith(".adl", StringComparison.Ordinal)))
            .Select(Path.GetFileNameWithoutExtension).OfType<string>().Distinct(StringComparer.Ordinal).ToArray();
        var bmm = Path.Combine(resourceRoot, "bmm");
        var components = Directory.Exists(bmm)
            ? Directory.EnumerateDirectories(bmm).Where(path => new DirectoryInfo(path).LinkTarget is null)
                .Select(Path.GetFileName).OfType<string>().Order(StringComparer.Ordinal).ToArray()
            : [];
        values = new()
        {
            [(Templates[0], "category")] = GuideRepository.Categories,
            [(Templates[0], "name")] = guideNames,
            [(Templates[1], "kind")] = kinds,
            [(Templates[1], "name")] = exampleNames,
            [(Templates[2], "component")] = components
        };
    }

    private static IEnumerable<string> Files(string root, string group, string category)
    {
        var directory = new DirectoryInfo(Path.Combine(root, group, category));
        if (!directory.Exists || directory.LinkTarget is not null) return [];
        return directory.EnumerateFiles().Where(file => file.LinkTarget is null)
            .Select(file => file.Name).Order(StringComparer.Ordinal).ToArray();
    }

    public CompleteResult Complete(CompleteRequestParams? request)
    {
        if (request?.Argument is not { Name.Length: > 0 and <= 100, Value.Length: <= 255 } argument)
            throw Invalid();
        string[] candidates;
        if (request.Ref is ResourceTemplateReference resource)
        {
            if (resource.Uri is not { } template || !Templates.Contains(template, StringComparer.Ordinal)) throw Invalid();
            candidates = values.GetValueOrDefault((template, argument.Name)) ?? [];
        }
        else if (request.Ref is PromptReference prompt && prompts.Contains(prompt.Name))
            candidates = [];
        else throw Invalid();
        var matches = candidates.Where(value => value.StartsWith(argument.Value, StringComparison.Ordinal)).ToArray();
        return new CompleteResult
        {
            Completion = new Completion { Values = matches.Take(100).ToList(), Total = matches.Length, HasMore = matches.Length > 100 }
        };
    }

    private static McpProtocolException Invalid() => new("Invalid completion reference or argument.", McpErrorCode.InvalidParams);
}
