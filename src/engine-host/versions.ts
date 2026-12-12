// No imports: `scripts/check-schema-version.ts` runs this file directly under Node's type stripping.

const SEMVER = /(\d+\.\d+\.\d+)/;

/** The engine version a generated schema's `$comment` names, or null when it names none. */
export function schemaEngineVersion(schema: unknown): string | null {
  const comment = typeof schema === "object" && schema !== null && "$comment" in schema ? schema.$comment : undefined;
  if (typeof comment !== "string") return null;
  const match = /@the-running-dev\/game-engine (\d+\.\d+\.\d+)/.exec(comment);
  return match ? match[1]! : null;
}

/**
 * The engine version a `package.json` pins: the version in a vendored tarball's file name,
 * such as `file:vendor/the-running-dev-game-engine-0.19.0.tgz`, or an exact registry version.
 * Null when the package does not depend on the engine or the spec names no exact version.
 */
export function pinnedEngineVersion(packageJson: unknown): string | null {
  const dependencies =
    typeof packageJson === "object" && packageJson !== null && "dependencies" in packageJson ? packageJson.dependencies : undefined;
  const spec =
    typeof dependencies === "object" && dependencies !== null && "@the-running-dev/game-engine" in dependencies
      ? (dependencies as Record<string, unknown>)["@the-running-dev/game-engine"]
      : undefined;
  if (typeof spec !== "string") return null;
  if (spec.startsWith("file:")) {
    const match = /-(\d+\.\d+\.\d+)\.tgz$/.exec(spec);
    return match ? match[1]! : null;
  }
  return /^\d+\.\d+\.\d+$/.test(spec) ? SEMVER.exec(spec)![1]! : null;
}
