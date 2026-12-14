# Stage 1: Build React frontend
FROM node:22-alpine AS frontend
WORKDIR /src/WhitePad.Web
COPY src/WhitePad.Web/package*.json ./
RUN npm ci
COPY src/WhitePad.Web/ ./
# The version label on the teacher screens: VERSION file + the commit built.
COPY VERSION /VERSION
ARG GIT_SHA=""
ENV WHITEPAD_BUILD_SHA=$GIT_SHA
# Pre-create the parent so vite can write to ../WhitePad.Server/wwwroot
RUN mkdir -p /src/WhitePad.Server
RUN npm run build

# Stage 2: Build .NET backend
FROM mcr.microsoft.com/dotnet/sdk:10.0 AS build
WORKDIR /src
COPY src/WhitePad.Server/ ./WhitePad.Server/
# The csproj reads ../../VERSION for the version /health and /api/status report.
COPY VERSION /VERSION
COPY --from=frontend /src/WhitePad.Server/wwwroot ./WhitePad.Server/wwwroot/
WORKDIR /src/WhitePad.Server
RUN dotnet publish WhitePad.Server.csproj -c Release -o /publish

# Stage 3: Runtime image
FROM mcr.microsoft.com/dotnet/aspnet:10.0
WORKDIR /app
COPY --from=build /publish .
# Saved rooms (Room:StateFile = data/rooms.json), so a restart or update keeps
# lessons going. Mount a volume here (e.g. -v /mnt/user/appdata/whitepad:/app/data)
# or the file is lost when the container is recreated.
# Runs as the built-in non-root ASP.NET user ($APP_UID, UID 1654).
RUN mkdir -p /app/data && chown $APP_UID:$APP_UID /app/data && chmod 700 /app/data
ARG GIT_SHA=""
ENV WHITEPAD_BUILD_SHA=$GIT_SHA
ENV ASPNETCORE_ENVIRONMENT=Production
ENV ASPNETCORE_URLS=http://+:8080
EXPOSE 8080
USER $APP_UID
# Unraid/Docker show the container as healthy or unhealthy. The image has no
# curl, so the app checks its own /health endpoint.
HEALTHCHECK --interval=30s --timeout=10s --start-period=20s --retries=3 \
  CMD ["dotnet", "WhitePad.Server.dll", "--health-check"]
ENTRYPOINT ["dotnet", "WhitePad.Server.dll"]
