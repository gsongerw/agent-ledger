import { stringify, type Stringifier } from 'csv-stringify';

/**
 * Spreadsheet formula injection: a cell starting with = + - @ (or a tab / carriage
 * return) is evaluated by Excel, Sheets and LibreOffice. Exports prefix such text
 * cells with an apostrophe; imports strip that apostrophe again, so an exported
 * file round-trips unchanged.
 */
const FORMULA_START = /^[=+\-@\t\r]/;

export function csvSafe(v: unknown): unknown {
  return typeof v === 'string' && FORMULA_START.test(v) ? `'${v}` : v;
}

export function csvUnescape(v: string): string {
  return v.startsWith("'") && FORMULA_START.test(v.slice(1)) ? v.slice(1) : v;
}

/** A csv-stringify stream whose string cells are formula-escaped. */
export function safeStringifier(columns: string[] | { key: string; header: string }[]): Stringifier {
  return stringify({ header: true, columns, cast: { string: (v) => String(csvSafe(v)) } });
}

/** Content-Disposition with an ASCII fallback and an RFC 5987 UTF-8 filename. */
export function attachmentHeader(baseName: string, ext = 'csv'): string {
  const unicode = baseName.normalize('NFC').replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '').toLowerCase() || 'export';
  const ascii =
    baseName
      .normalize('NFKD')
      .replace(/\p{M}/gu, '')
      .replace(/[^a-zA-Z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .toLowerCase() || 'export';
  return `attachment; filename="${ascii}.${ext}"; filename*=UTF-8''${encodeURIComponent(`${unicode}.${ext}`)}`;
}
