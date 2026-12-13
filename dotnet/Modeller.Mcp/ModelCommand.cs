using System.Text;
using System.Text.Json.Nodes;
using Modeller.Application;
using Modeller.Core;

namespace Modeller.Mcp;

/// <summary>Local model-repository administration, using the same contracts and access policy as MCP.</summary>
public static class ModelCommand
{
    public static async Task<int> Run(string[] arguments, string resourceRoot)
    {
        try
        {
            if (ApplicationAuthentication.Env("AUTH_MODE") == "oidc")
                throw new ProcessingException("OIDC_REQUIRES_HTTP");
            var (tool, input) = Parse(arguments);
            var contract = JsonNode.Parse(File.ReadAllText(Path.Combine(AppContext.BaseDirectory, "contracts", "modelling-baseline.json")))!;
            var descriptor = contract["tools"]!.AsArray().OfType<JsonObject>().Single(item => item["name"]!.GetValue<string>() == tool);
            var schema = descriptor["inputSchema"]!.AsObject();
            ContractSchema.Validate(input, schema);
            using var application = new ModellingApplication(resourceRoot);
            var result = await application.Execute(tool, ContractSchema.Defaults(input, schema), ApplicationAuthentication.Stdio(), CancellationToken.None);
            Console.WriteLine(result.ToJsonString());
            return 0;
        }
        catch (ProcessingException error)
        {
            Console.Error.WriteLine(new JsonObject { ["error"] = new JsonObject { ["code"] = error.Code } }.ToJsonString());
            return 1;
        }
        catch
        {
            Console.Error.WriteLine("{\"error\":{\"code\":\"MODEL_COMMAND_FAILED\"}}");
            return 1;
        }
    }

    private static (string Tool, JsonObject Input) Parse(string[] arguments)
    {
        if (arguments.Length == 0) throw new ProcessingException("MODEL_COMMAND_INVALID");
        var values = arguments.Skip(1).ToArray();
        return arguments[0] switch
        {
            "projects" when values.Length == 0 => ("model_projects", new()),
            "create" when values.Length is 2 or 3 => ("model_project_create", new() { ["id"] = values[0], ["name"] = values[1], ["description"] = values.Length == 3 ? values[2] : "" }),
            "project" when values.Length == 1 => ("model_project_get", new() { ["project"] = values[0] }),
            "artifact" when values.Length is 2 or 3 => ("model_artifact_get", Artifact(values)),
            "history" when values.Length == 2 => ("model_artifact_history", Artifact(values)),
            "save" when values.Length is 3 or 4 => ("model_artifact_save", Save(values)),
            _ => throw new ProcessingException("MODEL_COMMAND_INVALID")
        };
    }

    private static JsonObject Artifact(string[] values)
    {
        var input = new JsonObject { ["project"] = values[0], ["path"] = values[1] };
        if (values.Length == 3) input["revision"] = values[2];
        return input;
    }

    private static JsonObject Save(string[] values)
    {
        using var source = File.OpenRead(values[2]);
        if (source.Length > 2097152) throw new ProcessingException("INPUT_FILE_UNAVAILABLE_OR_TOO_LARGE");
        using var buffer = new MemoryStream();
        var chunk = new byte[65536];
        int count;
        while ((count = source.Read(chunk)) > 0)
        {
            if (buffer.Length + count > 2097152) throw new ProcessingException("INPUT_FILE_UNAVAILABLE_OR_TOO_LARGE");
            buffer.Write(chunk, 0, count);
        }
        var input = new JsonObject
        {
            ["project"] = values[0], ["path"] = values[1],
            ["content"] = new UTF8Encoding(false, true).GetString(buffer.ToArray()), ["metadata"] = new JsonObject()
        };
        if (values.Length == 4) input["expectedRevision"] = values[3];
        return input;
    }
}
