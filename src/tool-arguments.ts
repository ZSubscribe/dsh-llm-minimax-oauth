/**
 * Reading a tool call's arguments when the provider cut the JSON short.
 *
 * The harness keeps a tool call's arguments as the raw JSON text the provider
 * sent and hands that text straight to the tool dispatcher. A provider can end
 * a turn in the middle of a tool call — an output cap reached, a dropped
 * stream frame — and the text that arrives is then a truncated JSON fragment
 * such as `{"city":`. Handing that fragment to the dispatcher ends the whole
 * turn with "invalid JSON arguments", even though the model did ask for the
 * tool and the tool could have reported what was missing.
 *
 * The reader here closes such a fragment up instead: the members the provider
 * did finish are kept, the member that was cut short is dropped, and the call
 * is delivered so the tool reports the missing arguments and the model can
 * correct itself. Text that is not JSON at all is still refused — there is
 * nothing to close up there.
 *
 * @module dsh-llm-minimax-oauth/tool-arguments
 */

/** The argument text one tool call carries, plus how it was read. */
export interface ToolArguments {
  /** The raw JSON text the harness hands to the tool dispatcher. */
  text: string
  /**
   * True when the provider cut the JSON short and it had to be closed up.
   *
   * A repaired call carries only the members that were finished, so the tool
   * is expected to reject the missing ones.
   */
  repaired: boolean
  /** The number of members the argument object holds. */
  members: number
}

/** The result of reading one JSON text that may have been cut short. */
interface PartialJson {
  /** The value that could be read; members that were cut short are dropped. */
  value: unknown
  /** True when the text was not complete JSON and had to be closed up. */
  repaired: boolean
}

/** The sentinel that marks a value the text does not contain at all. */
const MISSING = Symbol('missing')

/** The cursor state one parse walks. */
interface Cursor {
  index: number
  repaired: boolean
}

/**
 * Read one JSON text that may have been cut short.
 *
 * The parse is EOF-tolerant: it stops at the end of the text and closes the
 * containers that are still open, dropping the member that was cut in half.
 * @param text - the raw JSON text.
 * @returns the value that could be read, or `undefined` when the text is not
 *   JSON at all.
 */
export function parsePartialJson(text: string): PartialJson | undefined {
  const cursor: Cursor = { index: 0, repaired: false }
  const value = parseValue(text, cursor)
  if (value === MISSING) return undefined
  skipWhitespace(text, cursor)
  if (cursor.index !== text.length) return undefined
  return { value, repaired: cursor.repaired }
}

/**
 * Read one tool call's argument text.
 *
 * A text that is already valid JSON is returned unchanged, so the dispatcher
 * sees exactly what the provider sent. A text that was cut short is closed up
 * and returned as the repaired object.
 * @param text - the raw argument text.
 * @returns the argument text, or `undefined` when the text is not JSON.
 */
export function normalizeToolArguments(text: string): ToolArguments | undefined {
  if (text.trim() === '') return { text: '', repaired: false, members: 0 }
  try {
    JSON.parse(text)
    return { text, repaired: false, members: countMembers(text) }
  } catch {
    // Not valid JSON: fall through to the repair path.
  }
  const partial = parsePartialJson(text.trim())
  if (partial === undefined) return undefined
  const value = partial.value
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    // A tool call takes an object; anything else is not a usable call.
    return { text: '{}', repaired: true, members: 0 }
  }
  const members = Object.keys(value as Record<string, unknown>).length
  return { text: JSON.stringify(value), repaired: true, members }
}

/**
 * Count the members of a JSON object text.
 *
 * The count is a tie-breaker only: it tells a complete argument object from an
 * empty placeholder, so the reader can prefer the one that carries more.
 * @param text - the raw JSON text.
 * @returns the number of members, or zero when the text is not an object.
 */
function countMembers(text: string): number {
  try {
    const parsed = JSON.parse(text) as unknown
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return 0
    return Object.keys(parsed as Record<string, unknown>).length
  } catch {
    return 0
  }
}

/** Skip the whitespace at the cursor. */
function skipWhitespace(text: string, cursor: Cursor): void {
  while (cursor.index < text.length) {
    const ch = text[cursor.index]
    if (ch === ' ' || ch === '\n' || ch === '\t' || ch === '\r') cursor.index += 1
    else break
  }
}

/**
 * Read one value at the cursor.
 *
 * @param text - the raw JSON text.
 * @param cursor - the parse cursor.
 * @returns the value, or {@link MISSING} when the text does not hold one.
 */
function parseValue(text: string, cursor: Cursor): unknown {
  skipWhitespace(text, cursor)
  if (cursor.index >= text.length) {
    cursor.repaired = true
    return MISSING
  }
  const ch = text[cursor.index]
  if (ch === '{') return parseObject(text, cursor)
  if (ch === '[') return parseArray(text, cursor)
  if (ch === '"') return parseString(text, cursor)
  if (ch === 't') return parseLiteral(text, cursor, 'true', true)
  if (ch === 'f') return parseLiteral(text, cursor, 'false', false)
  if (ch === 'n') return parseLiteral(text, cursor, 'null', null)
  return parseNumber(text, cursor)
}

/**
 * Read one object at the cursor.
 *
 * A member whose key or value was cut short is dropped: the object keeps the
 * members that were finished.
 * @param text - the raw JSON text.
 * @param cursor - the parse cursor.
 * @returns the object that could be read.
 */
function parseObject(text: string, cursor: Cursor): unknown {
  cursor.index += 1
  const out: Record<string, unknown> = {}
  skipWhitespace(text, cursor)
  if (cursor.index >= text.length) {
    cursor.repaired = true
    return out
  }
  if (text[cursor.index] === '}') {
    cursor.index += 1
    return out
  }
  while (true) {
    skipWhitespace(text, cursor)
    if (cursor.index >= text.length || text[cursor.index] !== '"') {
      cursor.repaired = true
      return out
    }
    const key = parseString(text, cursor)
    if (typeof key !== 'string') {
      cursor.repaired = true
      return out
    }
    skipWhitespace(text, cursor)
    if (cursor.index >= text.length || text[cursor.index] !== ':') {
      cursor.repaired = true
      return out
    }
    cursor.index += 1
    const value = parseValue(text, cursor)
    if (value === MISSING) {
      cursor.repaired = true
      return out
    }
    out[key] = value
    skipWhitespace(text, cursor)
    if (cursor.index >= text.length) {
      cursor.repaired = true
      return out
    }
    if (text[cursor.index] === ',') {
      cursor.index += 1
      continue
    }
    if (text[cursor.index] === '}') {
      cursor.index += 1
      return out
    }
    cursor.repaired = true
    return out
  }
}

/**
 * Read one array at the cursor.
 *
 * An element that was cut short is dropped: the array keeps the elements that
 * were finished.
 * @param text - the raw JSON text.
 * @param cursor - the parse cursor.
 * @returns the array that could be read.
 */
function parseArray(text: string, cursor: Cursor): unknown {
  cursor.index += 1
  const out: unknown[] = []
  skipWhitespace(text, cursor)
  if (cursor.index >= text.length) {
    cursor.repaired = true
    return out
  }
  if (text[cursor.index] === ']') {
    cursor.index += 1
    return out
  }
  while (true) {
    const value = parseValue(text, cursor)
    if (value === MISSING) {
      cursor.repaired = true
      return out
    }
    out.push(value)
    skipWhitespace(text, cursor)
    if (cursor.index >= text.length) {
      cursor.repaired = true
      return out
    }
    if (text[cursor.index] === ',') {
      cursor.index += 1
      continue
    }
    if (text[cursor.index] === ']') {
      cursor.index += 1
      return out
    }
    cursor.repaired = true
    return out
  }
}

/**
 * Read one string at the cursor.
 *
 * A string whose closing quote was cut off is closed here, so the text the
 * provider did send survives.
 * @param text - the raw JSON text.
 * @param cursor - the parse cursor.
 * @returns the string value.
 */
function parseString(text: string, cursor: Cursor): unknown {
  cursor.index += 1
  let out = ''
  while (cursor.index < text.length) {
    const ch = text[cursor.index]
    if (ch === '\\') {
      const next = text[cursor.index + 1]
      if (next === undefined) {
        cursor.repaired = true
        cursor.index = text.length
        break
      }
      if (next === 'u') {
        const hex = text.slice(cursor.index + 2, cursor.index + 6)
        if (!/^[0-9a-fA-F]{4}$/.test(hex)) {
          cursor.repaired = true
          cursor.index = text.length
          break
        }
        out += String.fromCharCode(Number.parseInt(hex, 16))
        cursor.index += 6
        continue
      }
      out += unescapeChar(next)
      cursor.index += 2
      continue
    }
    if (ch === '"') {
      cursor.index += 1
      return out
    }
    out += ch
    cursor.index += 1
  }
  // The closing quote was cut off.
  cursor.repaired = true
  return out
}

/**
 * Unescape one JSON escape sequence.
 *
 * @param ch - the character behind the backslash.
 * @returns the character the escape stands for.
 */
function unescapeChar(ch: string): string {
  switch (ch) {
    case 'n':
      return '\n'
    case 't':
      return '\t'
    case 'r':
      return '\r'
    case 'b':
      return '\b'
    case 'f':
      return '\f'
    default:
      return ch
  }
}

/**
 * Read one literal at the cursor.
 *
 * @param text - the raw JSON text.
 * @param cursor - the parse cursor.
 * @param literal - the literal to read.
 * @param value - the value the literal stands for.
 * @returns the value, or {@link MISSING} when the literal is not there.
 */
function parseLiteral(text: string, cursor: Cursor, literal: string, value: unknown): unknown {
  if (!text.startsWith(literal, cursor.index)) {
    cursor.repaired = true
    return MISSING
  }
  cursor.index += literal.length
  return value
}

/**
 * Read one number at the cursor.
 *
 * @param text - the raw JSON text.
 * @param cursor - the parse cursor.
 * @returns the number, or {@link MISSING} when the text does not hold one.
 */
function parseNumber(text: string, cursor: Cursor): unknown {
  const match = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/.exec(text.slice(cursor.index))
  if (match === null) {
    cursor.repaired = true
    return MISSING
  }
  cursor.index += match[0].length
  return Number(match[0])
}
