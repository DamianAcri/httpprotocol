import { emptyBody, memoryBody, repeatedByteBody } from "./body";
import { HttpError } from "./errors";
import type { BodyReader, HttpResponse, ParsedRequestHead, ServerLimits } from "./types";

function targetPath(target: Buffer): string {
  const raw = target.toString("latin1");
  if (raw === "*") return raw;
  if (raw.startsWith("/")) return raw.split("?", 1)[0]!;
  if (raw.startsWith("http://") || raw.startsWith("https://")) {
    try {
      return new URL(raw).pathname;
    } catch {
      throw new HttpError(400, "Malformed absolute request target");
    }
  }
  throw new HttpError(501, "Request-target form not implemented");
}

export function routeRequest(
  request: ParsedRequestHead,
  body: BodyReader,
  limits: ServerLimits,
): HttpResponse {
  const path = targetPath(request.target);

  if (request.method === "OPTIONS" && path === "*") {
    return { status: 204, headers: [["Allow", "GET, HEAD, POST, OPTIONS"]], body: emptyBody() };
  }
  if (path === "/") {
    return {
      status: 200,
      headers: [["Content-Type", "text/plain; charset=utf-8"]],
      body: memoryBody("hello from HTTP/1.1 over TCP\n"),
    };
  }
  if (path === "/echo") {
    return {
      status: 200,
      headers: [["Content-Type", "application/octet-stream"]],
      body,
    };
  }
  if (path.startsWith("/bytes/")) {
    const rawLength = path.slice("/bytes/".length);
    if (!/^[0-9]+$/.test(rawLength)) {
      throw new HttpError(400, "Invalid byte count");
    }
    const length = Number(rawLength);
    if (!Number.isSafeInteger(length) || length > limits.maxBodyBytes) {
      throw new HttpError(413, "Generated response exceeds the configured limit");
    }
    return {
      status: 200,
      headers: [["Content-Type", "application/octet-stream"]],
      body: repeatedByteBody(length),
    };
  }
  return {
    status: 404,
    headers: [["Content-Type", "text/plain; charset=utf-8"]],
    body: memoryBody("not found\n"),
  };
}

