// index.csv of an export (docs/ASSET_FORMAT.md, C.3): UTF-8 with a byte order mark, comma
// separator, CRLF line ends, a header line then one line per element, fields quoted as RFC 4180
// says (a field holding a comma, a double quote, CR or LF is put in double quotes, its double quotes
// doubled). A null value is an empty field.
import { type AssetRecord } from '@mas/contracts'

/** The columns of C.3, in their order. */
export const CSV_COLUMNS: readonly string[] = [
  'key',
  'id',
  'type',
  'render',
  'category',
  'variant',
  'name',
  'path',
  'width',
  'height',
  'sha256',
  'minecraftVersion',
  'creativeTabs',
  'creativeOrder',
  'maxStackSize',
  'status',
  'renderedWith',
  'legacyNumericId',
  'legacyMeta',
]

const BOM = String.fromCharCode(0xfeff)
const LINE_END = '\r\n'
/** Separator of the creative tabs in one field. */
const TAB_SEPARATOR = '|'
const NEEDS_QUOTES = /[",\r\n]/

/** One field: quoted when it holds a comma, a double quote, CR or LF. */
function field(value: string | number | null): string {
  if (value === null) return ''
  const text = String(value)
  return NEEDS_QUOTES.test(text) ? `"${text.replaceAll('"', '""')}"` : text
}

/**
 * One line of the CSV, without its line end. `minecraftVersion` is the version of the exported
 * collection (its index's collection.minecraftVersion); when it is not given, the column holds the
 * element's verifiedWith, the last version its image was checked up to date for.
 */
export function csvRow(record: AssetRecord, minecraftVersion?: string): string {
  const values: (string | number | null)[] = [
    record.key,
    record.id,
    record.type,
    record.render,
    record.category,
    record.variant,
    record.name,
    record.path,
    record.width,
    record.height,
    record.sha256,
    minecraftVersion ?? record.verifiedWith,
    record.creative === null ? null : record.creative.tabs.join(TAB_SEPARATOR),
    record.creative?.order ?? null,
    record.maxStackSize,
    record.status,
    record.renderedWith,
    record.legacy?.numericId ?? null,
    record.legacy?.meta ?? null,
  ]
  return values.map(field).join(',')
}

/** The whole file: byte order mark, header line, one line per element in the given order, CRLF after each line. */
export function csvText(records: readonly AssetRecord[], minecraftVersion?: string): string {
  const lines = [CSV_COLUMNS.join(','), ...records.map((record) => csvRow(record, minecraftVersion))]
  return `${BOM}${lines.join(LINE_END)}${LINE_END}`
}
