import { APP_BUILD_TIME, formatVersion } from '../shared/version';

/** Small version label in the corner of the teacher screens; opens the server status page. */
function VersionBadge() {
  const built = new Date(APP_BUILD_TIME);
  const title = Number.isNaN(built.getTime()) ? undefined : `Built ${built.toLocaleString()}`;

  return (
    <a
      className="version-badge"
      href="/status"
      target="_blank"
      rel="noopener"
      title={title ? `${title} · server status` : 'Server status'}
      aria-label={`WhitePad ${formatVersion()}, open server status`}
    >
      WhitePad {formatVersion()}
    </a>
  );
}

export default VersionBadge;
