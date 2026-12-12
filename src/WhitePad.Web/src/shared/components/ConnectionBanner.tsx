import { ConnectionStatus } from '../../services/signalr';

interface ConnectionBannerProps {
  status: ConnectionStatus;
  onRetry?: () => void;
}

// Small status pill shown while the hub connection is not healthy. Renders
// nothing when connected so it never covers the canvas in normal use.
function ConnectionBanner({ status, onRetry }: ConnectionBannerProps) {
  if (status === 'connected') return null;

  const message = {
    connecting: 'Connecting…',
    reconnecting: 'Connection lost. Reconnecting…',
    disconnected: 'Disconnected.',
  }[status];

  return (
    <div className={`connection-banner ${status}`} role="status" aria-live="polite">
      <span className="connection-banner-dot" aria-hidden="true" />
      <span>{message}</span>
      {status === 'disconnected' && onRetry && (
        <button type="button" className="connection-banner-retry" onClick={onRetry}>
          Try again
        </button>
      )}
    </div>
  );
}

export default ConnectionBanner;
