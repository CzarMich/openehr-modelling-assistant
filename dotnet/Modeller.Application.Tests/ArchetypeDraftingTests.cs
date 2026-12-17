using System.Text.Json.Nodes;
using Modeller.Application;
using Modeller.Core;
internal static class ArchetypeDraftingTests
{
    internal const string Definition="EVALUATION[at0000] matches { data matches { ITEM_TREE[at0001] matches { items cardinality matches {0..*; unordered} matches { ELEMENT[at0002] occurrences matches {0..1} matches { value matches { DV_TEXT matches {*} } } } } } }";
    internal static JsonObject Input()=>new(){
        ["name"]="Original assessment proposal",["conceptId"]="original_assessment_fixture",["rmType"]="EVALUATION",["purpose"]="Synthetic clinical-need draft, not an external instrument implementation.",
        ["definition"]=Definition,["reuseEvidence"]="Synthetic bounded search: no suitable reusable model.",
        ["terms"]=new JsonArray(new JsonObject{["code"]="at0001",["text"]="Assessment details",["description"]="Original proposed assessment details."},new JsonObject{["code"]="at0002",["text"]="Finding",["description"]="An original qualitative finding."}),
        ["assumptions"]=new JsonArray("Proposed qualitative field; no validated score."),
        ["openFindings"]=new JsonArray("External edition and instrument equivalence remain unknown."),
        ["sources"]=new JsonArray(new JsonObject{["reference"]="Synthetic clinical need",["status"]="clinical-need"})
    };
    public static async Task Run(Action<bool,string> check)
    {
        using var engine=new StandardsGateway();
        var input=Input();var result=await ArchetypeDrafting.Draft(input,engine,default);
        var content=result["content"]!.GetValue<string>();var id=result["identifier"]!.GetValue<string>();
        check(id=="openEHR-EHR-EVALUATION.original_assessment_fixture.v0","original local v0 identifier");
        check(Guid.TryParse(result["uid"]?.GetValue<string>(),out _)&&result["sha256"]?.GetValue<string>()==Data.Hash(content),"generated UID and exact source hash");
        check(content.Contains("lifecycle_state = <\"unmanaged\">",StringComparison.Ordinal)&&content.Contains("modivara_original_draft",StringComparison.Ordinal)&&content.Contains("External edition",StringComparison.Ordinal),"source retains draft lifecycle, original provenance and edition gap");
        check(result["valid"]?.GetValue<bool>()==false&&result["validation"]?["status"]?.GetValue<string>()=="NOT_EXECUTED","absent engine is not validation success");
        check(result["clinical_approval"]?.GetValue<bool>()==false&&result["repository_write_performed"]?.GetValue<bool>()==false,"original draft does not approve or save");
        check(result["edition"]?.GetValue<string>()=="1 (local draft)"&&result["provenance"]?["standardInstrumentEquivalence"]?.GetValue<string>()=="NOT_ESTABLISHED","own first draft edition does not assert standard equivalence");
        async Task Reject(JsonObject invalid,string code){try{await ArchetypeDrafting.Draft(invalid,engine,default);throw new Exception("Invalid draft accepted.");}catch(ProcessingException e){check(e.Code==code,"local draft rejects "+code);}}

        var edited=content.Replace("An original qualitative finding.","An original qualitative finding revised.",StringComparison.Ordinal);
        check(edited!=content,"one-field fixture changes source bytes");
        var revision=DraftUuids.Revise(new JsonObject{["content"]=edited,["previousContent"]=content,["reason"]="Synthetic one-field edit"});
        var next=revision["content"]!.GetValue<string>();var nextUid=revision["uid"]!.GetValue<string>();
        check(nextUid!=result["uid"]!.GetValue<string>()&&next.Contains(id,StringComparison.Ordinal),"one-field edits rotate UUID while retaining logical model ID");
        check(revision["previousSha256"]?.GetValue<string>()==Data.Hash(content)&&revision["sha256"]?.GetValue<string>()==Data.Hash(next),"revision lineage and new hash recorded");
        check(DraftUuids.Check(new JsonObject{["content"]=next})["identityChecked"]?.GetValue<bool>()==true,"exact immutable revision remains reusable");
        try{DraftUuids.Check(new JsonObject{["content"]=edited,["previousContent"]=content});throw new Exception("Reused UUID accepted.");}catch(ProcessingException e){check(e.Code=="DRAFT_UUID_REUSED","edited source cannot retain its previous UUID");}
        try{DraftUuids.Record(result["uid"]!.GetValue<string>(),edited);throw new Exception("Historical UUID reused.");}catch(ProcessingException e){check(e.Code=="DRAFT_UUID_REUSED","durable registry rejects old UUID for different bytes");}
        var concurrent=await Task.WhenAll(Enumerable.Range(0,40).Select(_=>Task.Run(()=>DraftUuids.Next("concurrent-fixture"))));
        check(concurrent.Distinct(StringComparer.Ordinal).Count()==40,"concurrent UUID reservations are unique");
        var templateUid=DraftUuids.Next("Synthetic template");var template="<template xmlns=\"openEHR/v1/Template\"><id>"+templateUid+"</id><name>Synthetic template</name></template>";
        DraftUuids.Record(templateUid,template);
        var changedTemplate=DraftUuids.Revise(new JsonObject{["content"]=template.Replace("Synthetic template</name>","Revised template</name>",StringComparison.Ordinal),["previousContent"]=template,["reason"]="Synthetic template edit"});
        check(changedTemplate["uid"]!.GetValue<string>()!=templateUid&&changedTemplate["validationRequired"]?.GetValue<bool>()==true,"OET source edits rotate UUID and require validation");
        var collision=Input();collision["knownIdentifiers"]=new JsonArray(id);await Reject(collision,"ARCHETYPE_DRAFT_ALREADY_EXISTS");
        var badRoot=Input();badRoot["definition"]="OBSERVATION[at0000] matches {*}";await Reject(badRoot,"ARCHETYPE_DRAFT_FIELDS_INVALID");
        var injected=Input();injected["definition"]=Definition+"\nontology\n";await Reject(injected,"ARCHETYPE_DRAFT_FIELDS_INVALID");
        var duplicate=Input();((JsonObject)((JsonArray)duplicate["terms"]!)[1]!)["code"]="at0001";await Reject(duplicate,"ARCHETYPE_DRAFT_TERMS_INVALID");
    }
}
