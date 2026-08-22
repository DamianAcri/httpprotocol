import { HttpError } from "./errors";
import { fieldValue, getFields } from "./parser";
import type { ParsedRequestHead, RequestFraming, ServerLimits } from "./types";

function commaValues(head: ParsedRequestHead, name: string): string[] {
  return getFields(head, name).flatMap((field) =>
    fieldValue(field)
      .split(",")
      .map((value) => value.replace(/^[ \t]+|[ \t]+$/g, "")),
  );
}

function contentLengthFraming(head: ParsedRequestHead, limits: ServerLimits): RequestFraming {
  const values = commaValues(head, "content-length");
  if (values.length === 0 || values.some((value) => !/^[0-9]+$/.test(value))) {
    throw new HttpError(400, "Invalid Content-Length");
  }

  const parsed = values.map((value) => BigInt(value));
  if (parsed.some((value) => value !== parsed[0])) {
    throw new HttpError(400, "Conflicting Content-Length values");
  }
  const length = parsed[0]!;
  if (length > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new HttpError(400, "Content-Length exceeds the safe integer range");
  }
  if (length > BigInt(limits.maxBodyBytes)) {
    throw new HttpError(413, "Request body exceeds the configured limit");
  }
  return { kind: "content-length", length: Number(length) };
}

function transferEncodingFraming(head: ParsedRequestHead): RequestFraming {
  if (head.version === "HTTP/1.0") {
    throw new HttpError(400, "Transfer-Encoding is not valid for HTTP/1.0 requests");
  }
  const codings = commaValues(head, "transfer-encoding");
  if (codings.length === 0 || codings.some((coding) => coding.length === 0)) {
    throw new HttpError(400, "Invalid Transfer-Encoding");
  }
  const normalized = codings.map((coding) => coding.toLowerCase());
  if (normalized[normalized.length - 1] !== "chunked") {
    throw new HttpError(400, "The final transfer coding must be chunked");
  }
  if (normalized.filter((coding) => coding === "chunked").length !== 1) {
    throw new HttpError(400, "Chunked transfer coding must appear exactly once and last");
  }
  if (normalized.some((coding) => coding !== "chunked")) {
    throw new HttpError(501, "Transfer coding not implemented");
  }
  return { kind: "chunked" };
}

export function determineRequestFraming(
  head: ParsedRequestHead,
  limits: ServerLimits,
): RequestFraming {
  const transferEncoding = getFields(head, "transfer-encoding");
  const contentLength = getFields(head, "content-length");
  if (transferEncoding.length > 0 && contentLength.length > 0) {
    throw new HttpError(400, "Ambiguous Transfer-Encoding and Content-Length framing");
  }
  if (transferEncoding.length > 0) return transferEncodingFraming(head);
  if (contentLength.length > 0) return contentLengthFraming(head, limits);
  return { kind: "none" };
}
