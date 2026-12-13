using System.Net;
using Microsoft.AspNetCore.HttpOverrides;
using WhitePad.Server.Auth;

namespace WhitePad.Server.Services;

internal static class DeploymentSecurity
{
    public static void Configure(WebApplicationBuilder builder)
    {
        var config = builder.Configuration;
        var profile = config["Deployment"] ?? (builder.Environment.IsProduction() ? "School" : "Standalone");
        if (profile is not ("School" or "Standalone"))
            throw new InvalidOperationException("Deployment must be School or Standalone.");

        if (profile == "School")
        {
            var auth = AuthSettings.From(config);
            var host = config["PublicHostname"];
            if (auth.Mode != AuthMode.Entra || auth.AllowAnonymousStudents ||
                !Guid.TryParse(config["AzureAd:TenantId"], out var tenant) || tenant == Guid.Empty ||
                !Guid.TryParse(config["AzureAd:ClientId"], out var client) || client == Guid.Empty ||
                !Uri.TryCreate(config["AzureAd:Instance"], UriKind.Absolute, out var instance) ||
                instance.Scheme != "https" || Uri.CheckHostName(host) != UriHostNameType.Dns ||
                config.GetSection("AllowedOrigins").Get<string[]>() is not [var origin] ||
                origin != $"https://{host}" || string.IsNullOrWhiteSpace(config["AllowedHosts"]) ||
                !config["AllowedHosts"]!.Split(';').Contains(host) || config["AllowedHosts"]!.Contains('*') ||
                !Path.IsPathFullyQualified(config["DataProtection:KeysPath"] ?? "") ||
                !Path.IsPathFullyQualified(config["Room:StateFile"] ?? ""))
                throw new InvalidOperationException("Incomplete School deployment. Check Entra registration, anonymous joining, host, origin and absolute data paths in docs/DEPLOY-IIS.md.");
        }

        // Keep ASP.NET's loopback defaults. Only the immediate tunnel peer is trusted.
        var proxies = (config.GetSection("KnownProxies").Get<string[]>() ?? []).Select(IPAddress.Parse).ToArray();
        builder.Services.Configure<ForwardedHeadersOptions>(options =>
        {
            options.ForwardedHeaders = ForwardedHeaders.XForwardedFor | ForwardedHeaders.XForwardedProto;
            foreach (var proxy in proxies) options.KnownProxies.Add(proxy);
        });
        builder.Logging.AddFilter("Microsoft.AspNetCore.Hosting.Diagnostics", LogLevel.Warning);
    }

    public static void UseDeploymentSecurity(this WebApplication app, string[] origins)
    {
        if (app.Environment.IsProduction() && !AuthSettings.From(app.Configuration).Enabled &&
            string.IsNullOrWhiteSpace(app.Configuration["Room:StaffCode"]))
            app.Logger.LogWarning("Standalone deployment has no staff code. Anyone can create rooms.");

        var sockets = string.Join(" ", origins.Where(o => Uri.TryCreate(o, UriKind.Absolute, out var url)
            && url.Scheme == "https" && url.GetLeftPart(UriPartial.Authority) == o)
            .Select(o => "wss" + o[5..]));
        app.UseForwardedHeaders();
        app.Use(async (context, next) =>
        {
            var request = context.Request;
            var headers = context.Response.Headers;
            headers.XContentTypeOptions = "nosniff";
            headers.XFrameOptions = "DENY";
            headers["Referrer-Policy"] = "no-referrer";
            if (request.IsHttps && app.Environment.IsProduction())
                headers.StrictTransportSecurity = "max-age=31536000";
            if (request.Path.StartsWithSegments("/auth") || request.Path.StartsWithSegments("/hub") ||
                request.Path.StartsWithSegments("/api/me") || request.Path.StartsWithSegments("/join"))
                headers.CacheControl = "no-store";
            // The identity middleware may generate a form-post page for Microsoft.
            if (!request.Path.StartsWithSegments("/auth") && !request.Path.StartsWithSegments("/signin-oidc"))
                headers.ContentSecurityPolicy = $"default-src 'self'; connect-src 'self' {sockets}; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'";
            if (app.Environment.IsProduction() && !request.IsHttps && request.Path != "/health")
            {
                context.Response.StatusCode = StatusCodes.Status400BadRequest;
                return;
            }
            // CORS doesn't cover WebSocket upgrades. Native clients may omit Origin.
            if (request.Path.StartsWithSegments("/hub") && request.Headers.TryGetValue("Origin", out var origin) &&
                !origins.Contains(origin.ToString(), StringComparer.OrdinalIgnoreCase) &&
                !(app.Environment.IsDevelopment() && origin.ToString() == $"{request.Scheme}://{request.Host}"))
            {
                context.Response.StatusCode = StatusCodes.Status403Forbidden;
                return;
            }
            await next();
        });
    }
}
