/** The app version (repo VERSION file) and the commit this build came from. */
export const APP_VERSION = __APP_VERSION__;
export const APP_BUILD_COMMIT = __APP_BUILD_COMMIT__;
export const APP_BUILD_TIME = __APP_BUILD_TIME__;

/** e.g. "v0.4.0 · f71cc34" */
export function formatVersion(version = APP_VERSION, commit = APP_BUILD_COMMIT): string {
  return commit ? `v${version} · ${commit}` : `v${version}`;
}
