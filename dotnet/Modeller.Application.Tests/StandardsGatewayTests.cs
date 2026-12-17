using System.Net;
using System.Text;
using System.Text.Json.Nodes;
using Modeller.Application;
using Modeller.Core;
internal static class StandardsGatewayTests {
    public static async Task Run(string root,Action<bool,string> check) {
        var oldUrl=Environment.GetEnvironmentVariable("OPENEHR_ENGINE_URL");
        var oldKey=Environment.GetEnvironmentVariable("OPENEHR_ENGINE_KEY_FILE");
        var key=Path.Combine(root,"synthetic-engine-key");File.WriteAllText(key,"synthetic-fixture-key");
        Environment.SetEnvironmentVariable("OPENEHR_ENGINE_URL","http://127.0.0.1:1");
        Environment.SetEnvironmentVariable("OPENEHR_ENGINE_KEY_FILE",key);
        try {
            var output=new string('x',6*1048576);
            JsonObject Envelope(string hash)=>new(){["ok"]=true,["data"]=new JsonObject{
                ["operation"]="compile/template",["content_sha256"]=Data.Hash("<template/>"),
                ["clinical_approval"]=false,["valid"]=true,["findings"]=new JsonArray(),
                ["dependencies"]=new JsonArray(),
                ["output"]=new JsonObject{["content"]=output,["sha256"]=hash}}};
            using(var gateway=new StandardsGateway(new HttpClient(new Handler(()=>new StringContent(Envelope(Data.Hash(output)).ToJsonString()))))) {
                var report=await gateway.Native("compile/template","<template/>",null,CancellationToken.None);
                check(report["output"]?["content"]?.GetValue<string>()==output,"large model report preserved exactly");
            }
            async Task Reject(HttpContent body,string code) {
                using var gateway=new StandardsGateway(new HttpClient(new Handler(()=>body)));
                try {await gateway.Native("compile/template","<template/>",null,CancellationToken.None);throw new Exception("missing "+code);}
                catch(ProcessingException e){check(e.Code==code,"bounded model report: "+code);}
            }
            await Reject(new StringContent(Envelope(new string('0',64)).ToJsonString()),"ENGINE_OUTPUT_HASH_MISMATCH");
            await Reject(new ByteArrayContent(new byte[StandardsGateway.ModelReportLimit+1]),"ENGINE_REPORT_TOO_LARGE");
            await Reject(new StreamContent(new UnknownLength(new byte[StandardsGateway.ModelReportLimit+1])),"ENGINE_REPORT_TOO_LARGE");
            using var ordinary=new HttpResponseMessage(HttpStatusCode.OK){Content=new StringContent(Envelope(Data.Hash(output)).ToJsonString())};
            try{await Network.Object(ordinary,CancellationToken.None);throw new Exception("ordinary cap missing");}
            catch(ProcessingException e){check(e.Code=="UPSTREAM_RESPONSE_LIMIT","ordinary response cap unchanged");}
        } finally {
            Environment.SetEnvironmentVariable("OPENEHR_ENGINE_URL",oldUrl);
            Environment.SetEnvironmentVariable("OPENEHR_ENGINE_KEY_FILE",oldKey);
        }
    }
    private sealed class Handler(Func<HttpContent> body):HttpMessageHandler {
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request,CancellationToken token)=>
            Task.FromResult(new HttpResponseMessage(HttpStatusCode.OK){Content=body()});
    }
    private sealed class UnknownLength(byte[] bytes):Stream {
        private readonly MemoryStream inner=new(bytes);
        public override bool CanRead=>true;public override bool CanSeek=>false;public override bool CanWrite=>false;
        public override long Length=>throw new NotSupportedException();
        public override long Position{get=>throw new NotSupportedException();set=>throw new NotSupportedException();}
        public override int Read(byte[] buffer,int offset,int count)=>inner.Read(buffer,offset,count);
        public override ValueTask<int> ReadAsync(Memory<byte> buffer,CancellationToken token=default)=>inner.ReadAsync(buffer,token);
        public override void Flush()=>throw new NotSupportedException();
        public override long Seek(long offset,SeekOrigin origin)=>throw new NotSupportedException();
        public override void SetLength(long value)=>throw new NotSupportedException();
        public override void Write(byte[] buffer,int offset,int count)=>throw new NotSupportedException();
        protected override void Dispose(bool disposing){if(disposing)inner.Dispose();base.Dispose(disposing);}
    }
}
