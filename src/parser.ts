import { HttpError } from "./errors";
import type { HeaderField, HttpVersion, ParsedRequestHead } from "./types";

const TOKEN_EXTRA = new Set("!#$%&'*+-.^_`|~".split("").map((char) => char.charCodeAt(0)));

function isTokenByte(byte: number): boolean {
  return (
    (byte >= 0x30 && byte <= 0x39) ||
    (byte >= 0x41 && byte <= 0x5a) ||
    (byte >= 0x61 && byte <= 0x7a) ||
    TOKEN_EXTRA.has(byte)
  );
}

function splitCrlf(data: Buffer): Buffer[] {
  const lines: Buffer[] = [];
  let start = 0;
  for (let index = 0; index < data.length - 1; index += 1) {
    if (data[index] === 0x0d && data[index + 1] === 0x0a) {
      lines.push(data.subarray(start, index));
      start = index + 2;
      index += 1;
    }
  }
  lines.push(data.subarray(start));
  return lines;
}

export function parseHeaderFieldLine(line: Buffer): HeaderField {
  if (line.length === 0) throw new HttpError(400, "Unexpected empty field line");
  if (line[0] === 0x20 || line[0] === 0x09) {
    throw new HttpError(400, "Obsolete folded fields are not accepted");
  }

  const colon = line.indexOf(0x3a);
  if (colon <= 0) throw new HttpError(400, "Malformed header field");
  const rawName = line.subarray(0, colon);
  for (const byte of rawName) {
    if (!isTokenByte(byte)) throw new HttpError(400, "Invalid header field name");
  }

  let valueStart = colon + 1;
  let valueEnd = line.length;
  while (valueStart < valueEnd && (line[valueStart] === 0x20 || line[valueStart] === 0x09)) {
    valueStart += 1;
  }
  while (valueEnd > valueStart && (line[valueEnd - 1] === 0x20 || line[valueEnd - 1] === 0x09)) {
    valueEnd -= 1;
  }
  const rawValue = line.subarray(valueStart, valueEnd);
  for (const byte of rawValue) {
    if ((byte < 0x20 && byte !== 0x09) || byte === 0x7f) {
      throw new HttpError(400, "Invalid header field value");
    }
  }

  return {
    name: Buffer.from(rawName),
    value: Buffer.from(rawValue),
    normalizedName: rawName.toString("ascii").toLowerCase(),
  };
}

function parseRequestLine(line: Buffer): Pick<ParsedRequestHead, "method" | "target" | "version"> {
  const firstSpace = line.indexOf(0x20);
  const secondSpace = firstSpace >= 0 ? line.indexOf(0x20, firstSpace + 1) : -1;
  if (
    firstSpace <= 0 ||
    secondSpace <= firstSpace + 1 ||
    line.indexOf(0x20, secondSpace + 1) !== -1
  ) {
    throw new HttpError(400, "Malformed request line");
  }

  const methodBytes = line.subarray(0, firstSpace);
  for (const byte of methodBytes) {
    if (!isTokenByte(byte)) throw new HttpError(400, "Invalid request method");
  }
  const target = line.subarray(firstSpace + 1, secondSpace);
  for (const byte of target) {
    if (byte <= 0x20 || byte === 0x7f) throw new HttpError(400, "Invalid request target");
  }

  const rawVersion = line.subarray(secondSpace + 1).toString("ascii");
  if (rawVersion !== "HTTP/1.1" && rawVersion !== "HTTP/1.0") {
    throw new HttpError(505, "HTTP version not supported");
  }

  return {
    method: methodBytes.toString("ascii"),
    target: Buffer.from(target),
    version: rawVersion as HttpVersion,
  };
}

export function getFields(head: ParsedRequestHead, name: string): readonly HeaderField[] {
  const normalized = name.toLowerCase();
  return head.fields.filter((field) => field.normalizedName === normalized);
}

export function fieldValue(field: HeaderField): string {
  return field.value.toString("latin1");
}

export function parseRequestHead(data: Buffer): ParsedRequestHead {
  if (data.length < 4 || !data.subarray(data.length - 4).equals(Buffer.from("\r\n\r\n"))) {
    throw new HttpError(400, "Incomplete request head");
  }
  const lines = splitCrlf(data.subarray(0, data.length - 4));
  const requestLine = lines[0];
  if (requestLine === undefined || requestLine.length === 0) {
    throw new HttpError(400, "Missing request line");
  }
  const start = parseRequestLine(requestLine);
  const fields = lines.slice(1).map(parseHeaderFieldLine);
  const head: ParsedRequestHead = { ...start, fields };

  if (head.version === "HTTP/1.1") {
    const hosts = getFields(head, "host");
    if (hosts.length !== 1 || hosts[0]!.value.length === 0) {
      throw new HttpError(400, "HTTP/1.1 requires exactly one non-empty Host field");
    }
  }
  return head;
}

