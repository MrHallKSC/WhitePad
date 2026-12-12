using Microsoft.AspNetCore.HttpOverrides;
using Microsoft.AspNetCore.SignalR;
using WhitePad.Server.Hubs;
using WhitePad.Server.Services;

var builder = WebApplication.CreateBuilder(args);

builder.Services.AddSingleton<RateLimitingHubFilter>();
builder.Services.AddSignalR(options =>
{
    options.AddFilter<RateLimitingHubFilter>();
});
builder.Services.AddSingleton<ITokenGenerator, TokenGenerator>();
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

// Trust forwarded headers from Cloudflare Tunnel / reverse proxy
builder.Services.Configure<ForwardedHeadersOptions>(options =>
{
    options.ForwardedHeaders = ForwardedHeaders.XForwardedFor | ForwardedHeaders.XForwardedProto;
    options.KnownNetworks.Clear();
    options.KnownProxies.Clear();
});

var allowedOrigins = builder.Configuration.GetSection("AllowedOrigins").Get<string[]>()
    ?? ["http://localhost:5173", "https://localhost:5173"];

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

app.UseForwardedHeaders();
app.UseCors();

if (!app.Environment.IsProduction())
    app.UseHttpsRedirection();

app.UseDefaultFiles();
app.UseStaticFiles();

app.MapHub<WhiteboardHub>("/hub/whiteboard");
app.MapFallbackToFile("index.html");

app.Run();
