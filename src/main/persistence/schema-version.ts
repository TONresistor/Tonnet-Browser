export class UnsupportedSchemaVersionError extends Error {
  constructor(
    readonly storedVersion: number,
    readonly supportedVersion: number,
    readonly filePath: string
  ) {
    super(`Unsupported schema version ${storedVersion} for ${filePath}; maximum supported is ${supportedVersion}`)
    this.name = 'UnsupportedSchemaVersionError'
  }
}

export function assertSupportedSchemaVersion(stored: number, supported: number, filePath: string): void {
  if (stored > supported) throw new UnsupportedSchemaVersionError(stored, supported, filePath)
}

export function readSupportedVersion(value: unknown, supported: number, filePath: string): number {
  if (!value || typeof value !== 'object') return 0
  const version = (value as { schemaVersion?: unknown }).schemaVersion
  if (typeof version !== 'number' || !Number.isInteger(version) || version < 0) return 0
  assertSupportedSchemaVersion(version, supported, filePath)
  return version
}
