using Microsoft.AspNetCore.SignalR;
using WhitePad.Server.Auth;
using WhitePad.Server.Hubs;
using WhitePad.Server.Monitoring;
using WhitePad.Server.Services;

if (args.Contains(HealthCheckCommand.Argument))
    return await HealthCheckCommand.RunAsync();

var builder = WebApplication.CreateBuilder(args);

builder.Services.AddSingleton<RateLimitingHubFilter>();
builder.Services.AddSingleton<ServerMetrics>();
builder.Services.AddSingleton<MetricsHubFilter>();
builder.Services.AddSignalR(options =>
{
    // Rate limiting first, so calls it rejects aren't counted.
    options.MaximumReceiveMessageSize = 32 * 1024;
    options.AddFilter<RateLimitingHubFilter>();
    options.AddFilter<MetricsHubFilter>();
    options.AddFilter<SignInSessions>();
});
builder.Services.AddSingleton<ITokenGenerator, TokenGenerator>();
builder.Services.AddSingleton<StaffCodeGuard>();
builder.Services.AddSingleton<SignInSessions>();
builder.Services.AddHostedService(sp => sp.GetRequiredService<SignInSessions>());
builder.Services.AddSingleton<IRoomStateManager, InMemoryRoomStateManager>();
builder.Services.AddHostedService<RoomExpirationService>();

// Save rooms to disk so a restart (e.g. a container update) doesn't end lessons.
// In Docker, mount a volume at /app/data to keep the file across updates.
var roomStateFile = builder.Configuration["Room:StateFile"];
if (!string.IsNullOrWhiteSpace(roomStateFile))
{
    var roomStatePath = Path.Combine(builder.Environment.ContentRootPath, roomStateFile);
    builder.Services.AddSingleton(sp => new RoomStore(roomStatePath, sp.GetRequiredService<ILogger<RoomStore>>()));
    builder.Services.AddHostedService<RoomPersistenceService>();
}

// Pictures teachers put on students' boards: kept beside the rooms file when
// rooms are saved, so they come back after a restart too.
builder.Services.AddSingleton(sp => new BoardPictureStore(
    string.IsNullOrWhiteSpace(roomStateFile)
        ? null
        : Path.Combine(Path.GetDirectoryName(Path.Combine(builder.Environment.ContentRootPath, roomStateFile))!, "pictures"),
    sp.GetRequiredService<ILogger<BoardPictureStore>>()));

DeploymentSecurity.Configure(builder);

// School sign-in (Microsoft Entra ID). Off unless Auth:Mode is set; see docs/DEPLOY-IIS.md.
var auth = builder.AddWhitePadAuth();
builder.Services.AddSingleton(auth);

var allowedOrigins = builder.Configuration.GetSection("AllowedOrigins").Get<string[]>()
    ?? (builder.Environment.IsProduction()
        ? [$"https://{builder.Configuration["PublicHostname"]}"]
        : ["http://localhost:5173", "https://localhost:5173"]);

builder.Services.AddCors(options =>
{
    options.AddDefaultPolicy(policy =>
    {
        policy.WithOrigins(allowedOrigins)
              .AllowAnyHeader()
              .AllowAnyMethod()
              .AllowCredentials();
    });
});

var app = builder.Build();

app.UseDeploymentSecurity(allowedOrigins);
app.UseCors();

if (!app.Environment.IsProduction())
    app.UseHttpsRedirection();

app.UseDefaultFiles();
app.UseStaticFiles();
app.UseWhitePadAuth(auth);

app.MapHub<WhiteboardHub>("/hub/whiteboard", options => options.CloseOnAuthenticationExpiration = true);

// For Docker/uptime checks: answers as long as the server is taking requests.
app.MapGet("/health", () => new HealthResponse("ok", ServerStatus.Version));
// Tells the pages whether to ask for the staff code (not the code itself),
// whether school sign-in and school data are switched on.
app.MapGet("/api/room-settings", (IConfiguration config) => RoomSettingsResponse.From(config));
// Totals for the /status page (no room names, students or tokens).
app.MapGet("/api/status", (IRoomStateManager rooms, ServerMetrics metrics) =>
    ServerStatus.BuildAsync(rooms, metrics, DateTime.UtcNow));

app.MapWhitePadAuth(auth);
app.MapBoardPictures();

app.MapFallbackToFile("index.html");

await app.RunAsync();
return 0;

public partial class Program { }
