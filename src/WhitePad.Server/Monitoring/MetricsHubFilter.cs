using Microsoft.AspNetCore.SignalR;

namespace WhitePad.Server.Monitoring;

// Feeds ServerMetrics. Registered after RateLimitingHubFilter, so calls that
// are rate limited aren't counted.
public sealed class MetricsHubFilter : IHubFilter
{
    private readonly ServerMetrics _metrics;

    public MetricsHubFilter(ServerMetrics metrics)
    {
        _metrics = metrics;
    }

    public ValueTask<object?> InvokeMethodAsync(
        HubInvocationContext invocationContext,
        Func<HubInvocationContext, ValueTask<object?>> next)
    {
        _metrics.MessageReceived(invocationContext.HubMethodName);
        return next(invocationContext);
    }

    public Task OnConnectedAsync(HubLifetimeContext context, Func<HubLifetimeContext, Task> next)
    {
        _metrics.Connected(context.Context.ConnectionId);
        return next(context);
    }

    public async Task OnDisconnectedAsync(
        HubLifetimeContext context,
        Exception? exception,
        Func<HubLifetimeContext, Exception?, Task> next)
    {
        _metrics.Disconnected(context.Context.ConnectionId);
        await next(context, exception);
    }
}
