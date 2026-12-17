using System.Text;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using Modeller.Core;
namespace Modeller.Application;

/// <summary>Source authoring and explicit human draft saves; generated data instances are not accepted.</summary>
public static class StudioAuthoring
{
    private static string Text(JsonObject input,string key,string fallback="")=>KnowledgeCorpus.Text(input,key,fallback);
    private static string Literal(string value)=>"\""+value.Replace("\\","\\\\",StringComparison.Ordinal).Replace("\"","\\\"",StringComparison.Ordinal).Replace("\r","\\r",StringComparison.Ordinal).Replace("\n","\\n",StringComparison.Ordinal)+"\"";
    private static JsonArray Dependencies(JsonObject input)=>input["dependencies"] as JsonArray??[];
    private static string Format(JsonObject input){var format=Data.Required(input,"format");if(format is not("adl2" or "adlt" or "oet" or "opt14" or "opt2"))throw new ProcessingException("STUDIO_SOURCE_FORMAT_REQUIRED");return format;}
    public static async Task<JsonObject> Validate(JsonObject input,CancellationToken cancellation)
    {
        var format=Format(input);using var engine=new StandardsGateway();
        return await engine.Native(format is "oet" or "adlt"?"compile/template":format is "opt14" or "opt2"?"inspect/opt":"inspect/archetype",Data.Required(input,"content"),Dependencies(input),cancellation);
    }
    public static async Task<JsonObject> Archetype(JsonObject input,CancellationToken cancellation)
    {
        Data.Keys(input,"name","conceptId","rmType","description","author","language","knownIdentifiers");
        var name=Data.Required(input,"name");var concept=Data.Required(input,"conceptId");var rm=Data.Required(input,"rmType");var description=Data.Required(input,"description");var author=Data.Required(input,"author");var language=Text(input,"language","en");
        if(name.Length>200||description.Length>4000||author.Length>200||!Regex.IsMatch(concept,"^[a-z][a-z0-9_]{1,99}$")||!Regex.IsMatch(language,"^[a-z]{2,3}$")||!new[]{"COMPOSITION","SECTION","OBSERVATION","EVALUATION","INSTRUCTION","ACTION","ADMIN_ENTRY","CLUSTER","ELEMENT"}.Contains(rm))throw new ProcessingException("STUDIO_DRAFT_FIELDS_INVALID");
        var identifier="openEHR-EHR-"+rm+"."+concept+".v0";
        if(input["knownIdentifiers"] is JsonArray known&&known.Any(value=>value?.GetValue<string>()==identifier))throw new ProcessingException("STUDIO_ARCHETYPE_ALREADY_EXISTS");
        var uid=DraftUuids.Next(identifier);
        var content=$$"""
archetype (adl_version=1.4; uid={{uid}}; rm_release=1.0.2)
    {{identifier}}
concept
    [at0000]
language
    original_language = <[ISO_639-1::{{language}}]>
description
    original_author = <["name"] = <{{Literal(author)}}>>
    lifecycle_state = <"unmanaged">
    details = <["{{language}}"] = <language = <[ISO_639-1::{{language}}]> purpose = <{{Literal(description)}}>>>
definition
    {{rm}}[at0000] matches {*}
ontology
    term_definitions = <
        ["{{language}}"] = <items = <
            ["at0000"] = <text = <{{Literal(name)}}> description = <{{Literal(description)}}>>
        >>
    >
""";
        DraftUuids.Record(uid,content);
        JsonObject report;try{report=await Validate(new JsonObject{["format"]="adl2",["content"]=content},cancellation);}
        catch(ProcessingException error)when(error.Code=="ENGINE_NOT_CONFIGURED"){report=new JsonObject{["status"]="NOT_EXECUTED",["reason"]=error.Code};}
        return new JsonObject{["format"]="adl2",["filename"]=identifier+".adl",["identifier"]=identifier,["uid"]=uid,["sha256"]=Data.Hash(content),["content"]=content,["status"]="DRAFT",["report"]=report,["clinical_approval"]=false,["notice"]="Unconstrained draft shell. Add the intended clinical fields and bindings before design review."};
    }
    public static async Task<JsonObject> Template(JsonObject input,CancellationToken cancellation)
    {
        Data.Keys(input,"name","composition","entries","placements","archetypes");
        var supplied=(input["archetypes"] as JsonArray??[]).OfType<JsonObject>().Select(item=>Data.Required(item,"identifier")).ToHashSet(StringComparer.Ordinal);
        var required=new List<string>{Data.Required(input,"composition")};
        required.AddRange((input["entries"] as JsonArray??[]).Select(item=>item!.GetValue<string>()));
        required.AddRange((input["placements"] as JsonArray??[]).OfType<JsonObject>().Select(item=>Data.Required(item,"identifier")));
        foreach(var source in (input["archetypes"] as JsonArray??[]).OfType<JsonObject>()){
            var parent=Regex.Match(Data.Required(source,"content"),@"\bspeciali[sz]e\s+(openEHR-[A-Za-z0-9_.-]+)");
            if(parent.Success)required.Add(parent.Groups[1].Value);
        }
        if(required.Any(id=>!supplied.Contains(id)))throw new ProcessingException("STUDIO_EXACT_ARCHETYPES_REQUIRED");
        using var engine=new StandardsGateway();using var remote=new RemoteDefinitions();
        var result=await new TemplateAuthoring(engine,remote).Build(input,cancellation);
        result["sha256"]=Data.Hash(Data.Required(result,"content"));
        result["filename"]=Regex.Replace(Data.Required(input,"name"),"[^A-Za-z0-9_.-]","_")+".oet";
        return result;
    }
    public static async Task<JsonObject> Bindings(JsonObject input,CancellationToken cancellation)
    {
        Data.Keys(input,"content","format","dependencies","sourceSha256","bindings");
        var content=Data.Required(input,"content");
        if(Data.Hash(content)!=Data.Required(input,"sourceSha256"))throw new ProcessingException("STUDIO_SOURCE_CHANGED");
        var original=await Validate(input,cancellation);
        if(Text(original,"profile")!="ADL14_PARSE_RM_STRUCTURE"||original["valid"]?.GetValue<bool>()!=true||original["original_ontology"] is not JsonObject ontology)throw new ProcessingException("STUDIO_BINDING_PROFILE_UNSUPPORTED");
        var terms=(ontology["termDefinitions"] as JsonObject??new JsonObject()).SelectMany(language=>(language.Value?["items"] as JsonObject??new JsonObject()).Select(term=>term.Key)).ToHashSet(StringComparer.Ordinal);
        if(input["bindings"] is not JsonArray{Count:<=2000} rows)throw new ProcessingException("STUDIO_BINDING_FIELDS_INVALID");
        if(rows.Any(row=>row is not JsonObject))throw new ProcessingException("STUDIO_BINDING_FIELDS_INVALID");
        if((ontology["termBindings"] as JsonObject??new JsonObject()).Any(group=>(group.Value?["items"] as JsonObject??new JsonObject()).Any(item=>item.Value?["uri"] is not null)))throw new ProcessingException("STUDIO_BINDING_PROFILE_UNSUPPORTED");
        var desired=new List<(string Group,string System,string Version,string Local,string Code)>();
        foreach(var row in rows.OfType<JsonObject>()){
            Data.Keys(row,"group","system","version","localCode","code");
            var system=Data.Required(row,"system");var group=Text(row,"group",system);var version=Text(row,"version");var local=Data.Required(row,"localCode");var code=Data.Required(row,"code");
            if(!terms.Contains(local)||!Regex.IsMatch(local,@"^(?:at|id)\d+(?:\.\d+)*$")||!Regex.IsMatch(system,"^[A-Za-z0-9][A-Za-z0-9_./:#-]{0,299}$")||(group.Length is <1 or >300||group.Any(char.IsControl))||version!=""&&!Regex.IsMatch(version,"^[A-Za-z0-9_.-]{1,100}$")||!Regex.IsMatch(code,"^[A-Za-z0-9][A-Za-z0-9_./:#-]{0,199}$")||desired.Any(value=>value.Group==group&&value.Local==local))throw new ProcessingException("STUDIO_BINDING_FIELDS_INVALID");
            desired.Add((group,system,version,local,code));
        }
        var builder=new StringBuilder("term_bindings = <\n");
        foreach(var group in desired.GroupBy(value=>value.Group).OrderBy(value=>value.Key,StringComparer.Ordinal)){
            builder.Append("        [").Append(Literal(group.Key)).Append("] = <items = <\n");
            foreach(var value in group.OrderBy(value=>value.Local,StringComparer.Ordinal))
                builder.Append("            [").Append(Literal(value.Local)).Append("] = <[").Append(value.System).Append(value.Version==""?"":"("+value.Version+")").Append("::").Append(value.Code).Append("]>\n");
            builder.Append("        >>\n");
        }
        builder.Append("    >");
        var location=BindingRange(content);
        if(location is null&&ontology["termBindings"] is JsonObject{Count:>0})throw new ProcessingException("STUDIO_BINDING_PROFILE_UNSUPPORTED");
        var changed=location is { } span?content[..span.Start]+builder+content[span.End..]:content.TrimEnd()+"\n    "+builder+"\n";
        changed=DraftUuids.Revise(new JsonObject{["content"]=changed,["previousContent"]=content,["reason"]="Terminology binding draft edit"})["content"]!.GetValue<string>();
        var check=new JsonObject{["format"]=Format(input),["content"]=changed,["dependencies"]=Dependencies(input).DeepClone()};
        var report=await Validate(check,cancellation);
        return new JsonObject{["content"]=changed,["format"]=Format(input),["sha256"]=Data.Hash(changed),["report"]=report,["clinical_approval"]=false,["source_normalizations"]=new JsonArray("Regenerated the ADL 1.4 term_bindings dictionary and issued a fresh source-revision UUID; term definitions, translations and source credits retained.")};
    }
    private static (int Start,int End)? BindingRange(string content)
    {
        bool quoted=false,escaped=false,comment=false,inOntology=false;
        for(var i=0;i<content.Length;i++){
            var ch=content[i];
            if(comment){if(ch is '\r' or '\n')comment=false;continue;}
            if(quoted){if(escaped)escaped=false;else if(ch=='\\')escaped=true;else if(ch=='"')quoted=false;continue;}
            if(ch=='"'){quoted=true;continue;}
            if(ch=='-'&&i+1<content.Length&&content[i+1]=='-'){comment=true;i++;continue;}
            if(char.IsLetter(ch)||ch=='_'){
                var start=i;while(i+1<content.Length&&(char.IsLetterOrDigit(content[i+1])||content[i+1]=='_'))i++;
                var word=content[start..(i+1)];
                var lineStart=content.LastIndexOf('\n',Math.Max(0,start-1))+1;
                if(word=="ontology"&&string.IsNullOrWhiteSpace(content[lineStart..start]))inOntology=true;
                if(!inOntology||word!="term_bindings")continue;
                var cursorStart=i+1;
                void SkipTrivia(){while(cursorStart<content.Length){if(char.IsWhiteSpace(content[cursorStart])){cursorStart++;continue;}if(content[cursorStart]=='-'&&cursorStart+1<content.Length&&content[cursorStart+1]=='-'){while(cursorStart<content.Length&&content[cursorStart]!='\n')cursorStart++;continue;}break;}}
                SkipTrivia();if(cursorStart>=content.Length||content[cursorStart]!='=')continue;
                cursorStart++;SkipTrivia();if(cursorStart>=content.Length||content[cursorStart]!='<')throw new ProcessingException("STUDIO_BINDING_PROFILE_UNSUPPORTED");
                var opening=cursorStart;
                var depth=0;bool literal=false,escape=false,lineComment=false;
                for(var cursor=opening;cursor<content.Length;cursor++){
                    var value=content[cursor];
                    if(lineComment){if(value is '\r' or '\n')lineComment=false;continue;}
                    if(literal){if(escape)escape=false;else if(value=='\\')escape=true;else if(value=='"')literal=false;continue;}
                    if(value=='"'){literal=true;continue;}
                    if(value=='-'&&cursor+1<content.Length&&content[cursor+1]=='-'){lineComment=true;cursor++;continue;}
                    if(value=='<')depth++;
                    else if(value=='>'&&--depth==0)return(start,cursor+1);
                }
                throw new ProcessingException("STUDIO_BINDING_PROFILE_UNSUPPORTED");
            }
        }
        return null;
    }
    private static (string Id,string Uid) Identity(string content)
    {
        if(content.TrimStart('\ufeff',' ','\r','\n','\t').StartsWith('<')){
            try{
                var settings=new System.Xml.XmlReaderSettings{DtdProcessing=System.Xml.DtdProcessing.Prohibit,XmlResolver=null};
                using var reader=System.Xml.XmlReader.Create(new StringReader(content.TrimStart('\ufeff')),settings);
                var document=System.Xml.Linq.XDocument.Load(reader);if(document.Root is not{}root)return("","");
                string Value(string key){var element=root.Elements().FirstOrDefault(element=>element.Name.LocalName==key);return element?.Elements().FirstOrDefault(element=>element.Name.LocalName=="value")?.Value??element?.Value??"";}
                return root.Name.NamespaceName=="openEHR/v1/Template"?(Value("name"),Value("id")):(Value("template_id"),Value("uid"));
            }catch(System.Xml.XmlException){return("","");}
        }
        var id=Regex.Match(content,@"^\ufeff?(?:\s|--[^\r\n]*(?:\r?\n|$))*(?:archetype|template|operational_template)\b(?:\s*\([^)]*\))?\s+((?:[A-Za-z0-9_.-]+::)?openEHR-[A-Za-z0-9_.-]+)");
        var header=id.Success?Regex.Replace(content[..id.Groups[1].Index],@"(?m)--[^\r\n]*",""):"";
        var uid=Regex.Match(header,@"\buid\s*=\s*([0-9a-fA-F]{8}(?:-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12})");
        return(id.Success?id.Groups[1].Value:"",uid.Success?uid.Groups[1].Value:"");
    }
    public static async Task<JsonObject> Save(ModellingApplication application,ModellingIdentity actor,JsonObject input,CancellationToken cancellation)
    {
        Data.Keys(input,"project","path","expectedRevision","baseSha256","content","format","dependencies","confirmed","sourceSha256");
        if(!actor.Human||!(actor.Roles??[]).Intersect(["modeller","reviewer"],StringComparer.Ordinal).Any())throw new ProcessingException("STUDIO_MODELLER_PERMISSION_REQUIRED");
        if(input["confirmed"]?.GetValue<bool>()!=true)throw new ProcessingException("STUDIO_SAVE_CONFIRMATION_REQUIRED");
        var project=Data.Required(input,"project");actor.Read(project);actor.Write(project);
        var path=Data.Required(input,"path");var format=Format(input);var content=Data.Required(input,"content");
        if(!Regex.IsMatch(path,"^(?:archetypes|templates)/[A-Za-z0-9_./-]+$")||path.Length>240||path.Contains("..",StringComparison.Ordinal)||path.Contains("//",StringComparison.Ordinal))throw new ProcessingException("INVALID_ARTIFACT_PATH");
        var expectedExtension=format switch{"adl2"=>@"\.(?:adl|adls|adlf)$","oet"=>@"\.(?:oet|xml)$","adlt"=>@"\.adlt$","opt14"=>@"\.(?:opt|xml)$","opt2"=>@"\.(?:opt2|opt2\.adl|opt)$",_=>"$^"};
        if(!Regex.IsMatch(path,expectedExtension,RegexOptions.IgnoreCase)||(format=="adl2")!=path.StartsWith("archetypes/",StringComparison.Ordinal))throw new ProcessingException("STUDIO_SOURCE_FORMAT_REQUIRED");
        if(Data.Hash(content)!=Data.Required(input,"sourceSha256"))throw new ProcessingException("STUDIO_SOURCE_CHANGED");
        var repository=application.Repository(actor);JsonObject? current=null;
        try{current=repository.Artifact(project,path);}catch(ProcessingException error)when(error.Code=="ARTIFACT_NOT_FOUND"){}
        if(current is not null&&(Text(current,"revision")!=Text(input,"expectedRevision")||Text(current,"sha256")!=Text(input,"baseSha256")))throw new ProcessingException("REVISION_CONFLICT");
        if(current is null&&!string.IsNullOrEmpty(Text(input,"expectedRevision")))throw new ProcessingException("REVISION_CONFLICT");
        if(current?["metadata"]?["build"] is not null)throw new ProcessingException("STUDIO_EDIT_AUTHORING_SOURCE_REQUIRED");
        if(current is not null){
            var before=Identity(Text(current,"content"));var after=Identity(content);
            if(before.Id!=""&&before.Id!=after.Id)throw new ProcessingException("STUDIO_MODEL_IDENTITY_CHANGED");
            if(Text(current,"content")!=content&&before.Uid!=""&&(string.IsNullOrEmpty(after.Uid)||before.Uid.Equals(after.Uid,StringComparison.OrdinalIgnoreCase)))throw new ProcessingException("DRAFT_UUID_REUSED");
        }
        var pins=new JsonArray();
        foreach(var dependency in Dependencies(input).OfType<JsonObject>()){
            if(dependency["path"] is null||dependency["revision"] is null)throw new ProcessingException("STUDIO_UNSAVED_DEPENDENCIES");
            var dependencyProject=Text(dependency,"project",project);actor.Read(dependencyProject);
            var artifact=repository.Artifact(dependencyProject,Data.Required(dependency,"path"),Data.Required(dependency,"revision"));
            if(Text(artifact,"sha256")!=Data.Hash(Data.Required(dependency,"content")))throw new ProcessingException("STUDIO_UNSAVED_DEPENDENCIES");
            if(Text(repository.Artifact(dependencyProject,Data.Required(dependency,"path")),"revision")!=Data.Required(dependency,"revision"))throw new ProcessingException("STUDIO_DEPENDENCY_CHANGED");
            var pin=TemplateAuthoring.Reference(artifact);pin["project"]=dependencyProject;pin["identifier"]=Data.Required(dependency,"identifier");pins.Add(pin);
        }
        if(Identity(content).Uid!="")DraftUuids.Check(new JsonObject{["content"]=content,["previousContent"]=current?["content"]?.DeepClone()});
        var report=await Validate(input,cancellation);
        if(report["valid"]?.GetValue<bool>()!=true)return new JsonObject{["saved"]=false,["report"]=report,["clinical_approval"]=false};
        var identifier=Text(report,"identifier");
        if(format=="adl2"&&identifier!=""){
            foreach(var candidate in repository.Artifacts(project).OfType<JsonObject>()){
                var candidatePath=Data.Required(candidate,"path");
                if(candidatePath==path||!candidatePath.StartsWith("archetypes/",StringComparison.Ordinal)||!Regex.IsMatch(candidatePath,@"\.(?:adl|adls|adlf)$",RegexOptions.IgnoreCase))continue;
                var artifact=repository.Artifact(project,candidatePath);
                var existingId=artifact["metadata"]?["studio"]?["identifier"]?.GetValue<string>();
                if(string.IsNullOrEmpty(existingId)){
                    var match=Regex.Match(Text(artifact,"content"),@"^\ufeff?(?:\s|--[^\r\n]*(?:\r?\n|$))*archetype\b(?:\s*\([^)]*\))?\s+((?:[A-Za-z0-9_.-]+::)?openEHR-[A-Za-z0-9_.-]+)");
                    if(match.Success)existingId=match.Groups[1].Value;
                }
                if(existingId==identifier)throw new ProcessingException("STUDIO_DUPLICATE_ARCHETYPE_ID");
            }
        }
        var metadata=current?["metadata"]?.DeepClone() as JsonObject??new JsonObject();
        metadata["format"]=format;
        metadata["studio"]=new JsonObject{["schema"]="modeller-studio-source/1",["source_sha256"]=Data.Hash(content),["identifier"]=identifier,["saved_by"]=actor.Id,["dependencies"]=pins,["validation_profile"]=report["profile"]?.DeepClone(),["engine"]=report["engine"]?.DeepClone(),["clinical_approval"]=false};
        var saved=repository.Save(project,path,content,metadata,current?["revision"]?.GetValue<string>());
        return new JsonObject{["saved"]=true,["artifact"]=saved,["report"]=report,["generated_outputs_saved"]=false,["clinical_approval"]=false};
    }
}
