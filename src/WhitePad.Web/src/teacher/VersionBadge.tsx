import { APP_BUILD_TIME, formatVersion } from '../shared/version';

/** Small version label in the corner of the teacher screens. */
function VersionBadge() {
  const built = new Date(APP_BUILD_TIME);
  const title = Number.isNaN(built.getTime()) ? undefined : `Built ${built.toLocaleString()}`;

  return (
    <div className="version-badge" title={title} aria-label={`WhitePad ${formatVersion()}`}>
      WhitePad {formatVersion()}
    </div>
  );
}

export default VersionBadge;
