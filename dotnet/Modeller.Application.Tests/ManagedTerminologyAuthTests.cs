using System.Net;
using System.Text;
using System.Text.Json.Nodes;
using Modeller.Application;
using Modeller.Core;

static class ManagedTerminologyAuthTests
{
    private sealed class TokenEndpoint : HttpMessageHandler {
        public int Calls;
        public bool Reject;
        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken token) {
            var body = await request.Content!.ReadAsStringAsync(token);
            if (request.Method != HttpMethod.Post || request.RequestUri!.Scheme != "https" || !body.Contains("grant_type=client_credentials") || !body.Contains("client_secret=synthetic-secret")) throw new Exception("Unexpected OAuth request");
            Calls++;
            return new HttpResponseMessage(Reject ? HttpStatusCode.Unauthorized : HttpStatusCode.OK) { Content = new StringContent(Reject ? "private diagnostics must not escape" : new JsonObject { ["access_token"] = "synthetic-token-" + Calls, ["token_type"] = "Bearer", ["expires_in"] = 100 }.ToJsonString(), Encoding.UTF8, "application/json") };
        }
    }
    public static void Run(Action<bool, string> check) {
        var names = new[] { "TERMINOLOGY_OAUTH_FILE", "TERMINOLOGY_BEARER_TOKEN", "TERMINOLOGY_BEARER_TOKEN_FILE", "TERMINOLOGY_API_KEY" };
        var saved = names.ToDictionary(x => x, Environment.GetEnvironmentVariable);
        var file = Path.Combine(Path.GetTempPath(), "modeller-oauth-" + Guid.NewGuid() + ".json");
        try {
            foreach (var name in names) Environment.SetEnvironmentVariable(name, null);
            File.WriteAllText(file, "{\"token_url\":\"https://auth.example.org/token\",\"client_id\":\"synthetic\",\"client_secret\":\"synthetic-secret\"}");
            Environment.SetEnvironmentVariable("TERMINOLOGY_OAUTH_FILE", file);
            var endpoint = new TokenEndpoint(); using var http = new HttpClient(endpoint);
            var now = DateTimeOffset.UtcNow; var auth = new ManagedTerminologyAuth(http, () => now);
            Dictionary<string, string> Get(bool force = false) => auth.Headers(CancellationToken.None, force).GetAwaiter().GetResult();
            var first = Get(); var cached = Get();
            check(endpoint.Calls == 1 && first["Authorization"] == cached["Authorization"], "managed terminology authentication caches only unexpired tokens");
            now = now.AddSeconds(91); var refreshed = Get();
            check(endpoint.Calls == 2 && refreshed["Authorization"] != first["Authorization"], "managed terminology authentication renews before expiry");
            Get(true); check(endpoint.Calls == 3, "managed terminology authentication supports one caller-bounded permission retry");
            File.AppendAllText(file, "\n"); Get(); check(endpoint.Calls == 4, "managed terminology credentials are reloaded on file rotation");
            endpoint.Reject = true;
            try { Get(true); throw new Exception("Expected managed authentication failure"); }
            catch (ProcessingException e) { check(e.Code == "TERMINOLOGY_OAUTH_UNAVAILABLE" && !e.Message.Contains("synthetic-secret") && !e.Message.Contains("private diagnostics"), "managed terminology failure does not expose credentials or upstream diagnostics"); }
            Environment.SetEnvironmentVariable("TERMINOLOGY_BEARER_TOKEN", "another-token");
            try { Get(); throw new Exception("Expected conflicting authentication rejection"); }
            catch (ProcessingException e) { check(e.Code == "TERMINOLOGY_CONFIGURATION_INVALID", "conflicting terminology authentication is rejected"); }
        } finally { foreach (var item in saved) Environment.SetEnvironmentVariable(item.Key, item.Value); File.Delete(file); }
    }
}
