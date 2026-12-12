import * as signalR from '@microsoft/signalr';

export type ConnectionStatus = 'connecting' | 'connected' | 'reconnecting' | 'disconnected';

// Retry quickly first (most drops are a Wi-Fi blip or an iPad waking up), then
// keep trying every 10s for as long as the page is open. The library default
// gives up after ~45s, which strands a student whose iPad slept for a minute.
const FAST_RETRY_DELAYS_MS = [0, 1000, 2000, 5000];
const SLOW_RETRY_DELAY_MS = 10000;

const keepRetrying: signalR.IRetryPolicy = {
  nextRetryDelayInMilliseconds: ({ previousRetryCount }) =>
    FAST_RETRY_DELAYS_MS[previousRetryCount] ?? SLOW_RETRY_DELAY_MS,
};

export function createSignalRConnection(hubUrl: string): signalR.HubConnection {
  return new signalR.HubConnectionBuilder()
    .withUrl(hubUrl)
    .withAutomaticReconnect(keepRetrying)
    .configureLogging(signalR.LogLevel.Information)
    .build();
}
