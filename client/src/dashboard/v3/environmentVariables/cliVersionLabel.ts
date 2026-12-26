// Adapted from Trigger.dev 4.9.10 (Apache-2.0, see NOTICE): apps/webapp/app/v3/environmentVariables/cliVersionLabel.ts.
export function cliVersionLabel(version: string) {
  return `CLI v${version.replace(/^v/, "")}`;
}
