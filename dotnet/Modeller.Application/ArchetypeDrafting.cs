using System.Text;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using Modeller.Core;
namespace Modeller.Application;

/// <summary>Original, private ADL proposals. This operation never saves or approves a model.</summary>
public static class ArchetypeDrafting
{
    private static string Literal(string value)=>"\""+value.Replace("\\","\\\\",StringComparison.Ordinal).Replace("\"","\\\"",StringComparison.Ordinal).Replace("\r","\\r",StringComparison.Ordinal).Replace("\n","\\n",StringComparison.Ordinal)+"\"";
    public static async Task<JsonObject> Draft(JsonObject input,StandardsGateway engine,CancellationToken cancellation)
    {
        var concept=Data.Required(input,"conceptId");var rm=Data.Required(input,"rmType");var name=Data.Required(input,"name");
        var purpose=Data.Required(input,"purpose");var definition=Data.Required(input,"definition");var reuse=Data.Required(input,"reuseEvidence");
        var language=KnowledgeCorpus.Text(input,"language","en");var edition=KnowledgeCorpus.Text(input,"edition","1 (local draft)");
        if(!Regex.IsMatch(concept,"^[a-z][a-z0-9_]{1,99}$")||!Regex.IsMatch(language,"^[a-z]{2,3}$")||
            !new[]{"COMPOSITION","SECTION","OBSERVATION","EVALUATION","INSTRUCTION","ACTION","ADMIN_ENTRY","CLUSTER","ELEMENT"}.Contains(rm)||
            name.Length>200||purpose.Length>4000||reuse.Length>2000||edition.Length>120||definition.Length>200000||
            !Regex.IsMatch(definition,"^\\s*"+rm+@"\[at0000\]\s+matches\s*\{",RegexOptions.CultureInvariant)||
            Regex.IsMatch(definition,@"(?m)^\s*(archetype|concept|language|description|ontology|terminology|annotations|rules|specialise|specialize)\s*$"))
            throw new ProcessingException("ARCHETYPE_DRAFT_FIELDS_INVALID");
        var identifier="openEHR-EHR-"+rm+"."+concept+".v0";
        if(input["knownIdentifiers"] is JsonArray known&&known.Any(v=>v?.GetValue<string>()==identifier))throw new ProcessingException("ARCHETYPE_DRAFT_ALREADY_EXISTS");
        var terms=input["terms"] as JsonArray??throw new ProcessingException("ARCHETYPE_DRAFT_TERMS_REQUIRED");
        if(terms.Count is <1 or >200)throw new ProcessingException("ARCHETYPE_DRAFT_TERMS_REQUIRED");
        var assumptions=input["assumptions"] as JsonArray??new JsonArray();var findings=input["openFindings"] as JsonArray??new JsonArray();var sources=input["sources"] as JsonArray??new JsonArray();
        foreach(var list in new[]{assumptions,findings})if(list.Count>30||list.Any(v=>v is not JsonValue j||!j.TryGetValue<string>(out var text)||string.IsNullOrWhiteSpace(text)||text.Length>2000))throw new ProcessingException("ARCHETYPE_DRAFT_FIELDS_INVALID");
        var codes=new HashSet<string>(StringComparer.Ordinal){"at0000"};
        var ontology=new StringBuilder("            [\"at0000\"] = <text = <"+Literal(name)+"> description = <"+Literal(purpose)+">>\n");
        foreach(var node in terms.OfType<JsonObject>()){
            var code=Data.Required(node,"code");var label=Data.Required(node,"text");var detail=Data.Required(node,"description");
            if(!Regex.IsMatch(code,"^at[0-9]{4}$")||!codes.Add(code)||label.Length>200||detail.Length>4000)throw new ProcessingException("ARCHETYPE_DRAFT_TERMS_INVALID");
            ontology.Append("            [").Append(Literal(code)).Append("] = <text = <").Append(Literal(label)).Append("> description = <").Append(Literal(detail)).Append(">>\n");
        }
        if(codes.Count!=terms.Count+1)throw new ProcessingException("ARCHETYPE_DRAFT_TERMS_INVALID");
        var uid=DraftUuids.Next(identifier);
        var provenance=new JsonObject{["origin"]="agent-authored-original-local-draft",["edition"]=edition,["reuseEvidence"]=reuse,["sources"]=sources.DeepClone(),["assumptions"]=assumptions.DeepClone(),["openFindings"]=findings.DeepClone(),["publishedInCkm"]=false,["standardInstrumentEquivalence"]="NOT_ESTABLISHED",["clinicalApproval"]=false};
        var content=$$"""
archetype (adl_version=1.4; uid={{uid}}; rm_release=1.0.2)
    {{identifier}}
concept
    [at0000]
language
    original_language = <[ISO_639-1::{{language}}]>
description
    original_author = <["name"] = <"Modivara modelling agent">>
    lifecycle_state = <"unmanaged">
    details = <["{{language}}"] = <language = <[ISO_639-1::{{language}}]> purpose = <{{Literal(purpose)}}> misuse = <"Original modelling proposal. Not a verified implementation of any named clinical instrument or a clinically validated assessment.">>>
    other_details = <["modivara_original_draft"] = <{{Literal(provenance.ToJsonString())}}>>
definition
    {{definition}}
ontology
    term_definitions = <
        ["{{language}}"] = <items = <
{{ontology}}        >>
    >
""";
        DraftUuids.Record(uid,content);
        JsonObject report;
        try{report=await engine.Native("inspect/archetype",content,new JsonArray(),cancellation);}
        catch(ProcessingException error)when(error.Code=="ENGINE_NOT_CONFIGURED"){report=new JsonObject{["status"]="NOT_EXECUTED",["reason"]=error.Code,["valid"]=false};}
        catch(ProcessingException error){
            var unavailable=new[]{"ENGINE_UNAVAILABLE","ENGINE_RESPONSE_INVALID","ENGINE_OUTPUT_HASH_MISMATCH","ENGINE_REPORT_TOO_LARGE"}.Contains(error.Code);
            report=new JsonObject{["valid"]=false,["status"]=unavailable?"RESULT_UNAVAILABLE":"FAIL",["code"]=error.Code,
                ["findings"]=new JsonArray(new JsonObject{["severity"]="error",["code"]=error.Code,["message"]=unavailable?"Native inspection did not return a confirmed result. Retain the full draft and inspect service diagnostics before a bounded retry.":"The native engine rejected this draft. Repair its exact retained clinical definition and retry; no source or constraints were removed."})};
        }
        return new JsonObject{["format"]="adl",["filename"]=identifier+".adl",["identifier"]=identifier,["uid"]=uid,["sha256"]=Data.Hash(content),["content"]=content,["status"]="DRAFT",["edition"]=edition,["valid"]=report["valid"]?.DeepClone()??JsonValue.Create(false),["validation"]=report,["provenance"]=provenance,["clinical_approval"]=false,["repository_write_performed"]=false};
    }
}
