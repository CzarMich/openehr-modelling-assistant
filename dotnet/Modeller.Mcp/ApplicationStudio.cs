using System.Text.Json.Nodes;
using Modeller.Application;
using Modeller.Core;
namespace Modeller.Mcp;

/// <summary>Private browser-only synthetic form tests; no general MCP composition entry point.</summary>
public static class ApplicationStudio
{
    public static async Task<IResult> Execute(HttpContext context,ModellingApplication application,ModellingIdentity actor,JsonObject input,CancellationToken cancellation)
    {
        if(context.Request.Method!="POST"||context.Request.QueryString.HasValue)return Results.StatusCode(405);
        var operation=context.Request.Path.Value!["/api/v1/studio/".Length..];
        if(operation=="archetype-draft")return Results.Json(await StudioAuthoring.Archetype(input,cancellation));
        if(operation=="template-draft")return Results.Json(await StudioAuthoring.Template(input,cancellation));
        if(operation=="binding-patch")return Results.Json(await StudioAuthoring.Bindings(input,cancellation));
        if(operation=="save-source")return Results.Json(await StudioAuthoring.Save(application,actor,input,cancellation));
        if(operation=="form-test"){
            Data.Keys(input,"templateId","opt","optSha256","values","synthetic");
            if(input["synthetic"] is not JsonValue flag||!flag.TryGetValue<bool>(out var synthetic)||!synthetic)throw new ProcessingException("STUDIO_SYNTHETIC_CONFIRMATION_REQUIRED");
            var opt=Data.Required(input,"opt");if(Data.Hash(opt)!=Data.Required(input,"optSha256"))throw new ProcessingException("STUDIO_TEMPLATE_CHANGED");
            if(input["values"] is not JsonObject values||values.Count>10000)throw new ProcessingException("ENGINE_FORM_INPUT_INVALID");
            using var engine=new StandardsGateway();
            var dependencies=new JsonArray(new JsonObject{["identifier"]=Data.Required(input,"templateId"),["content"]=opt});
            return Results.Json(await engine.Native("validate/form",values.ToJsonString(),dependencies,cancellation));
        }
        if(operation=="code-check"){
            Data.Keys(input,"system","code","valueSet","version","codeSystemVersion","display","language");
            return Results.Json(await application.Execute("terminology_validate_code",input,actor,cancellation));
        }
        throw new ProcessingException("NOT_FOUND");
    }
}
