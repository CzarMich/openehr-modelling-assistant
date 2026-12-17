using System.Text.Json;
namespace Modeller.Mcp;

// Log exception metadata only. Tool arguments, returned content, credentials,
// exception messages and formatter state never enter the operator log.
public sealed class RuntimeDiagnostics : ILoggerProvider
{
    public ILogger CreateLogger(string categoryName) => new SafeLogger(categoryName);
    public void Dispose() { }
    private sealed class SafeLogger(string category) : ILogger
    {
        public IDisposable? BeginScope<TState>(TState state) where TState : notnull => null;
        public bool IsEnabled(LogLevel level) => level >= LogLevel.Warning;
        public void Log<TState>(LogLevel level, EventId eventId, TState state, Exception? exception, Func<TState, Exception?, string> formatter)
        {
            if (!IsEnabled(level)) return;
            var types = new List<string>();
            for (var current = exception; current is not null && types.Count < 5; current = current.InnerException)
                types.Add(current.GetType().FullName ?? current.GetType().Name);
            Console.Error.WriteLine(JsonSerializer.Serialize(new {
                @event = "modelling_runtime_diagnostic", category, level = level.ToString(),
                eventId = eventId.Id, exceptionTypes = types,
                frames = exception?.StackTrace?.Split('\n').Take(12).ToArray()
            }));
        }
    }
}
