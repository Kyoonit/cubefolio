// Errors of the SDK. Every error names the file it read, relative to the folder given to openLibrary.
import { SDK_VERSION, SUPPORTED_FORMAT_MAJOR } from './version.ts'

/** Any error of the SDK. */
export class SdkError extends Error {
  /** The file concerned, relative to the folder given to openLibrary (`index.json`, `sheets/sprites.json`). */
  readonly file: string

  constructor(file: string, message: string, options?: ErrorOptions) {
    super(message, options)
    this.name = 'SdkError'
    this.file = file
  }
}

/**
 * A file that is not of the expected format, or of a major this SDK cannot read (B.3, D.2). The
 * message says which version of the SDK to take.
 */
export class SdkFormatError extends SdkError {
  /** The expected `format`, for example `mas.asset-index`. */
  readonly format: string
  /** What the file holds in `format` and `formatVersion` (null when absent or not text). */
  readonly foundFormat: string | null
  readonly foundVersion: string | null
  /** The major this SDK reads. */
  readonly supportedMajor: number
  /** The SDK to take for the major found (`2.x`), or null when the file is not of the format at all. */
  readonly neededSdk: string | null

  constructor(file: string, format: string, foundFormat: string | null, foundVersion: string | null) {
    const major = foundVersion === null ? null : majorOf(foundVersion)
    let message: string
    let neededSdk: string | null = null
    if (foundFormat !== format) {
      message = `${file} is not a ${format} file: its format is ${foundFormat === null ? 'missing' : JSON.stringify(foundFormat)}`
    } else if (major === null) {
      message = `${file}: formatVersion is ${foundVersion === null ? 'missing' : `not a version: ${JSON.stringify(foundVersion)}`}`
    } else {
      neededSdk = `${String(major)}.x`
      message =
        `${file} is ${format} ${String(foundVersion)}, a major this @mas/sdk ${SDK_VERSION} cannot read: it reads ` +
        `${format} ${String(SUPPORTED_FORMAT_MAJOR)}.x only. Take @mas/sdk ${neededSdk}, which reads ${format} ` +
        `${neededSdk} (docs/ASSET_FORMAT.md, B.3).`
    }
    super(file, message)
    this.name = 'SdkFormatError'
    this.format = format
    this.foundFormat = foundFormat
    this.foundVersion = foundVersion
    this.supportedMajor = SUPPORTED_FORMAT_MAJOR
    this.neededSdk = neededSdk
  }
}

/** A file of a readable version whose content is not what the format says: not JSON, a missing field, a wrong type. */
export class SdkValidationError extends SdkError {
  /** Where in the file, as a JSON path (`assets[3].contentBox.w`); empty for the whole file. */
  readonly where: string

  constructor(file: string, where: string, problem: string, options?: ErrorOptions) {
    super(file, `${file}: ${where === '' ? '' : `${where} `}${problem}`, options)
    this.name = 'SdkValidationError'
    this.where = where
  }
}

/**
 * A path that would leave the folder given to openLibrary: not a safe relative path, or a path whose
 * real target, through a link or a junction, is outside the real folder.
 */
export class SdkPathError extends SdkValidationError {
  /** The path refused, as written. */
  readonly path: string

  constructor(file: string, where: string, path: string, problem?: string) {
    super(
      file,
      where,
      problem ??
        `is not a safe relative path inside the folder (separators /, no .., no absolute path, no drive, no \\): ${JSON.stringify(path)}`,
    )
    this.name = 'SdkPathError'
    this.path = path
  }
}

/** `"2.0"` → 2; null for anything that is not `<major>.<minor>`. */
export function majorOf(version: string): number | null {
  const match = /^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$/.exec(version)
  return match === null ? null : Number(match[1])
}
