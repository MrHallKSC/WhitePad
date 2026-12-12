namespace WhitePad.Server.Monitoring;

// `dotnet WhitePad.Server.dll --health-check`: used by the Docker HEALTHCHECK
// (the runtime image has no curl). Exits 0 if /health answers, 1 otherwise.
public static class HealthCheckCommand
{
    public const string Argument = "--health-check";

    public static async Task<int> RunAsync()
    {
        var url = Environment.GetEnvironmentVariable("WHITEPAD_HEALTH_URL") ?? "http://127.0.0.1:8080/health";
        try
        {
            using var client = new HttpClient { Timeout = TimeSpan.FromSeconds(5) };
            using var response = await client.GetAsync(url);
            return response.IsSuccessStatusCode ? 0 : 1;
        }
        catch (Exception ex)
        {
            Console.Error.WriteLine($"Health check failed: {ex.Message}");
            return 1;
        }
    }
}
