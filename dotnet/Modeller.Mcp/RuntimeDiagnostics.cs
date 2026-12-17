using System.Text.Json;
using System.Threading.Channels;
namespace Modeller.Mcp;

// Tool arguments, returned content, credentials, exception messages and formatter
// state never enter this bounded queue. A blocked stderr cannot block requests.
public sealed class RuntimeDiagnostics : ILoggerProvider, IAsyncDisposable
{
    private readonly Channel<string> queue = Channel.CreateBounded<string>(new BoundedChannelOptions(16) {
        SingleReader = true, FullMode = BoundedChannelFullMode.DropOldest
    });
    private readonly Task pump;
    public RuntimeDiagnostics() {
        pump = Task.Run(async () => {
            await foreach (var line in queue.Reader.ReadAllAsync())
                try { await Console.Error.WriteLineAsync(line); }
                catch (IOException) { }
                catch (ObjectDisposedException) { }
        });
    }
    public ILogger CreateLogger(string categoryName) => new SafeLogger(this, categoryName);
    public void Dispose() => queue.Writer.TryComplete();
    public async ValueTask DisposeAsync() {
        Dispose();
        try { await pump.WaitAsync(TimeSpan.FromSeconds(1)); } catch (TimeoutException) { }
    }
    private sealed class SafeLogger(RuntimeDiagnostics owner, string category) : ILogger
    {
        public IDisposable? BeginScope<TState>(TState state) where TState : notnull => null;
        public bool IsEnabled(LogLevel level) => level >= LogLevel.Warning;
        public void Log<TState>(LogLevel level, EventId eventId, TState state, Exception? exception, Func<TState, Exception?, string> formatter)
        {
            if (!IsEnabled(level)) return;
            var types = new List<string>();
            for (var current = exception; current is not null && types.Count < 5; current = current.InnerException)
                types.Add((current.GetType().FullName ?? current.GetType().Name)[..Math.Min(120, (current.GetType().FullName ?? current.GetType().Name).Length)]);
            owner.queue.Writer.TryWrite(JsonSerializer.Serialize(new {
                @event = "modelling_runtime_diagnostic",
                category = category[..Math.Min(category.Length, 120)], level = level.ToString(),
                eventId = eventId.Id, exceptionTypes = types,
                frames = exception?.StackTrace?.Split('\n').Take(12).Select(frame => frame[..Math.Min(frame.Length, 200)]).ToArray()
            }));
        }
    }
}
