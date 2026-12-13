using System.Net.Http.Headers;
using System.Text.Json.Nodes;
using Modeller.Core;
namespace Modeller.Application;

/// <summary>Deployment-owned credentials only. No project/tool parameter can supply credentials.</summary>
public sealed class ManagedTerminologyAuth
{
    private readonly HttpClient http;
    private readonly Func<DateTimeOffset> clock;
    private readonly SemaphoreSlim gate = new(1, 1);
    private string? fingerprint;
    private string? cached;
    private DateTimeOffset expires;
    public ManagedTerminologyAuth(HttpClient? client = null, Func<DateTimeOffset>? now = null) {
        http = client ?? Network.Client(TimeSpan.FromSeconds(30));
        clock = now ?? (() => DateTimeOffset.UtcNow);
    }
    public static bool Managed => !string.IsNullOrEmpty(Environment.GetEnvironmentVariable("TERMINOLOGY_OAUTH_FILE"));
    public async Task<Dictionary<string, string>> Headers(CancellationToken cancellation, bool forceRefresh = false) {
        var oauth = Environment.GetEnvironmentVariable("TERMINOLOGY_OAUTH_FILE");
        var token = Environment.GetEnvironmentVariable("TERMINOLOGY_BEARER_TOKEN");
        var tokenFile = Environment.GetEnvironmentVariable("TERMINOLOGY_BEARER_TOKEN_FILE");
        var key = Environment.GetEnvironmentVariable("TERMINOLOGY_API_KEY");
        if (new[] { oauth, token, tokenFile, key }.Count(x => !string.IsNullOrEmpty(x)) > 1)
            throw new ProcessingException("TERMINOLOGY_CONFIGURATION_INVALID");
        var headers = new Dictionary<string, string> { ["Accept"] = "application/fhir+json" };
        if (!string.IsNullOrEmpty(oauth)) token = await AccessToken(oauth, cancellation, forceRefresh);
        if (!string.IsNullOrEmpty(tokenFile)) token = Network.Key(tokenFile);
        if (!string.IsNullOrEmpty(token)) {
            if (token.Length > 16384 || token.Any(char.IsWhiteSpace) || token.Any(char.IsControl)) throw new ProcessingException("TERMINOLOGY_CREDENTIAL_INVALID");
            headers["Authorization"] = "Bearer " + token;
        }
        if (!string.IsNullOrEmpty(key)) {
            var header = Environment.GetEnvironmentVariable("TERMINOLOGY_API_KEY_HEADER") ?? "X-API-Key";
            if (!System.Text.RegularExpressions.Regex.IsMatch(header, "^[A-Za-z][A-Za-z0-9-]{0,99}$") || new[] { "host", "cookie", "authorization", "origin", "forwarded", "content-length", "connection" }.Contains(header.ToLowerInvariant()) || key.Any(char.IsControl)) throw new ProcessingException("TERMINOLOGY_CONFIGURATION_INVALID");
            headers[header] = key;
        }
        return headers;
    }
    private async Task<string> AccessToken(string file, CancellationToken cancellation, bool force) {
        await gate.WaitAsync(cancellation);
        try {
            if (!Path.IsPathFullyQualified(file) || !File.Exists(file) || new FileInfo(file).Length > 16384) throw new ProcessingException("TERMINOLOGY_OAUTH_CONFIGURATION_INVALID");
            var bytes = await File.ReadAllBytesAsync(file, cancellation);
            var identity = Convert.ToHexString(System.Security.Cryptography.SHA256.HashData(bytes));
            if (!force && identity == fingerprint && cached is not null && clock() < expires) return cached;
            cached = null;
            var config = Data.ParseStrict(bytes) as JsonObject ?? throw new ProcessingException("TERMINOLOGY_OAUTH_CONFIGURATION_INVALID");
            Data.Keys(config, "token_url", "client_id", "client_secret", "scope", "audience");
            var endpoint = Data.Required(config, "token_url");
            if (!Uri.TryCreate(endpoint, UriKind.Absolute, out var uri) || uri.Scheme != "https" || uri.UserInfo != "" || uri.Query != "" || uri.Fragment != "") throw new ProcessingException("TERMINOLOGY_OAUTH_CONFIGURATION_INVALID");
            var fields = new Dictionary<string, string> { ["grant_type"] = "client_credentials", ["client_id"] = Data.Required(config, "client_id"), ["client_secret"] = Data.Required(config, "client_secret") };
            foreach (var name in new[] { "scope", "audience" }) if (config[name] is not null) fields[name] = Data.Required(config, name);
            using var request = new HttpRequestMessage(HttpMethod.Post, uri) { Content = new FormUrlEncodedContent(fields) };
            request.Headers.Accept.Add(new MediaTypeWithQualityHeaderValue("application/json"));
            using var response = await http.SendAsync(request, HttpCompletionOption.ResponseHeadersRead, cancellation);
            if (!response.IsSuccessStatusCode) throw new ProcessingException("TERMINOLOGY_OAUTH_UNAVAILABLE");
            var value = await Network.Object(response, cancellation, 32768);
            var bearer = Data.Required(value, "access_token");
            if (!string.Equals(value["token_type"]?.GetValue<string>(), "Bearer", StringComparison.OrdinalIgnoreCase) || bearer.Length > 16384 || bearer.Any(char.IsWhiteSpace) || bearer.Any(char.IsControl) || value["expires_in"] is not JsonValue expiry || !expiry.TryGetValue<double>(out var seconds) || !double.IsFinite(seconds) || seconds is <= 0 or > 86400) throw new ProcessingException("TERMINOLOGY_OAUTH_RESPONSE_INVALID");
            fingerprint = identity; cached = bearer;
            expires = clock().AddSeconds(seconds - Math.Min(30, seconds / 10));
            return bearer;
        }
        catch (ProcessingException) { throw; }
        catch (Exception e) when (e is IOException or System.Text.Json.JsonException or InvalidOperationException or FormatException or HttpRequestException or TaskCanceledException) { throw new ProcessingException("TERMINOLOGY_OAUTH_UNAVAILABLE"); }
        finally { gate.Release(); }
    }
}
