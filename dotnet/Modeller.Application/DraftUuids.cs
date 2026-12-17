using System.Text;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using System.Xml;
using System.Xml.Linq;
using Modeller.Core;
namespace Modeller.Application;

/// <summary>Durable, atomic UUID reservations for authored source revisions; reservations are never recycled.</summary>
public static class DraftUuids
{
    public static string Next(string logicalId,string? previousSha256=null)
    {
        var root=Environment.GetEnvironmentVariable("MODELLER_DRAFT_UID_PATH")??
            Path.Combine(Environment.GetEnvironmentVariable("MODEL_REPOSITORY_PATH")??"/data/models",".draft-uids");
        try{
            Directory.CreateDirectory(root);
            for(var attempt=0;attempt<10;attempt++){
                var uid=Guid.NewGuid().ToString();
                try{
                    using var file=new FileStream(Path.Combine(root,uid+".json"),FileMode.CreateNew,FileAccess.Write,FileShare.None,4096,FileOptions.WriteThrough);
                    var entry=new JsonObject{["uid"]=uid,["logicalId"]=logicalId,["previousSha256"]=previousSha256,["issuedAt"]=DateTimeOffset.UtcNow.ToString("O")};
                    var bytes=Encoding.UTF8.GetBytes(entry.ToJsonString());file.Write(bytes);file.Flush(true);return uid;
                }catch(IOException)when(File.Exists(Path.Combine(root,uid+".json"))){}
            }
        }catch(Exception error)when(error is IOException or UnauthorizedAccessException){throw new ProcessingException("DRAFT_UUID_REGISTRY_UNAVAILABLE");}
        throw new ProcessingException("DRAFT_UUID_ALLOCATION_FAILED");
    }
    private static string Root()=>Environment.GetEnvironmentVariable("MODELLER_DRAFT_UID_PATH")??
        Path.Combine(Environment.GetEnvironmentVariable("MODEL_REPOSITORY_PATH")??"/data/models",".draft-uids");
    public static void Record(string uid,string content)
    {
        if(!Guid.TryParse(uid,out var parsed))throw new ProcessingException("DRAFT_UUID_REQUIRED");
        uid=parsed.ToString();var hash=Data.Hash(content);
        try{
            Directory.CreateDirectory(Root());
            using var file=new FileStream(Path.Combine(Root(),uid+".json"),FileMode.OpenOrCreate,FileAccess.ReadWrite,FileShare.None,4096,FileOptions.WriteThrough);
            JsonObject entry;
            if(file.Length==0)entry=new JsonObject{["uid"]=uid,["issuedAt"]=DateTimeOffset.UtcNow.ToString("O")};
            else {using var reader=new StreamReader(file,Encoding.UTF8,false,4096,true);entry=JsonNode.Parse(reader.ReadToEnd()) as JsonObject??throw new ProcessingException("DRAFT_UUID_REGISTRY_INVALID");}
            var previous=entry["contentSha256"]?.GetValue<string>();
            if(previous is not null&&previous!=hash)throw new ProcessingException("DRAFT_UUID_REUSED");
            if(previous==hash)return;
            entry["contentSha256"]=hash;var bytes=Encoding.UTF8.GetBytes(entry.ToJsonString());file.Position=0;file.SetLength(0);file.Write(bytes);file.Flush(true);
        }catch(Exception error)when(error is IOException or UnauthorizedAccessException){throw new ProcessingException("DRAFT_UUID_REGISTRY_UNAVAILABLE");}
    }
    private static string Uid(string content)
    {
        if(content.TrimStart('\ufeff',' ','\r','\n','\t').StartsWith('<')){
            try{using var reader=XmlReader.Create(new StringReader(content),new XmlReaderSettings{DtdProcessing=DtdProcessing.Prohibit,XmlResolver=null});var root=XDocument.Load(reader).Root;
                return root?.Name.NamespaceName=="openEHR/v1/Template"?root.Element(root.Name.Namespace+"id")?.Value??"":"";}
            catch(XmlException){throw new ProcessingException("DRAFT_REVISION_INVALID");}
        }
        var header=Regex.Match(content,@"^\ufeff?(?:\s|--[^\r\n]*(?:\r?\n|$))*(?:archetype|template)\b\s*\(([^)]*)\)");
        return Regex.Match(header.Groups[1].Value,@"\buid\s*=\s*([0-9a-fA-F-]{36})").Groups[1].Value;
    }
    public static JsonObject Check(JsonObject input)
    {
        var content=Data.Required(input,"content");var uid=Uid(content);
        if(!Guid.TryParse(uid,out _))throw new ProcessingException("DRAFT_UUID_REQUIRED");
        if(input["previousContent"] is JsonValue previous&&previous.TryGetValue<string>(out var before)&&Data.Hash(before)!=Data.Hash(content)&&Uid(before).Equals(uid,StringComparison.OrdinalIgnoreCase))
            throw new ProcessingException("DRAFT_UUID_REUSED");
        Record(uid,content);
        return new JsonObject{["uid"]=uid,["sha256"]=Data.Hash(content),["identityChecked"]=true,["sourceChanged"]=false,["clinical_approval"]=false};
    }
    public static void VerifySave(string content,string? previousContent=null)
    {
        if(Guid.TryParse(Uid(content),out _)||(previousContent is not null&&Guid.TryParse(Uid(previousContent),out _)))
            Check(new JsonObject{["content"]=content,["previousContent"]=previousContent});
    }
    public static JsonObject Revise(JsonObject input)
    {
        if(KnowledgeCorpus.Text(input,"action","revise")=="check")return Check(input);
        var content=Data.Required(input,"content");var reason=Data.Required(input,"reason");
        if(content.Length>2097152||content.Contains('\0')||reason.Length>2000)throw new ProcessingException("DRAFT_REVISION_INVALID");
        var before=Data.Hash(input["previousContent"]?.GetValue<string>()??content);string changed,uid,logicalId;
        if(content.TrimStart('\ufeff',' ','\r','\n','\t').StartsWith('<')){
            XDocument document;
            try{using var reader=XmlReader.Create(new StringReader(content),new XmlReaderSettings{DtdProcessing=DtdProcessing.Prohibit,XmlResolver=null});document=XDocument.Load(reader,LoadOptions.PreserveWhitespace);}
            catch(XmlException){throw new ProcessingException("DRAFT_REVISION_INVALID");}
            var root=document.Root??throw new ProcessingException("DRAFT_REVISION_INVALID");
            if(root.Name.LocalName!="template"||root.Name.NamespaceName!="openEHR/v1/Template")throw new ProcessingException("DRAFT_EDIT_AUTHORING_SOURCE_REQUIRED");
            XNamespace ns=root.Name.Namespace;logicalId=root.Element(ns+"name")?.Value??"local-template";uid=Next(logicalId,before);
            var id=root.Element(ns+"id");if(id is null)root.AddFirst(new XElement(ns+"id",uid));else id.Value=uid;
            changed=document.ToString(SaveOptions.DisableFormatting);
        }else{
            var match=Regex.Match(content,@"^(\ufeff?(?:\s|--[^\r\n]*(?:\r?\n|$))*)(archetype|template)\b(\s*\(([^)]*)\))?");
            if(!match.Success)throw new ProcessingException("DRAFT_EDIT_AUTHORING_SOURCE_REQUIRED");
            logicalId=Regex.Match(content[match.Length..],@"^\s*((?:[A-Za-z0-9_.-]+::)?openEHR-[A-Za-z0-9_.-]+)").Groups[1].Value;
            if(logicalId=="")throw new ProcessingException("DRAFT_REVISION_INVALID");
            uid=Next(logicalId,before);var attributes=match.Groups[4].Value;
            if(Regex.IsMatch(attributes,@"\buid\s*="))attributes=Regex.Replace(attributes,@"\buid\s*=\s*[^;\r\n]+","uid="+uid);
            else attributes=(string.IsNullOrWhiteSpace(attributes)?"":attributes.TrimEnd().TrimEnd(';')+"; ")+"uid="+uid;
            changed=match.Groups[1].Value+match.Groups[2].Value+" ("+attributes+")"+content[match.Length..];
        }
        Record(uid,changed);
        return new JsonObject{["content"]=changed,["uid"]=uid,["sha256"]=Data.Hash(changed),["previousSha256"]=before,["logicalId"]=logicalId,["reason"]=reason,["validationRequired"]=true,["clinical_approval"]=false,["repository_write_performed"]=false};
    }
}
