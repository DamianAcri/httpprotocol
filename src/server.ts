import * as net from "node:net";
import { requestBody } from "./body";
import { Deadline, TcpConnection } from "./connection";
import { HttpError, IdleTimeoutError, asError } from "./errors";
import { determineRequestFraming } from "./framing";
import { fieldValue, getFields, parseRequestHead } from "./parser";
import { errorResponse, writeResponse } from "./response";
import { routeRequest } from "./router";
import type { ParsedRequestHead, ServerLimits, ServerOptions } from "./types";

export const DEFAULT_LIMITS: ServerLimits = Object.freeze({
  maxHeaderBytes: 8 * 1024,
  maxBodyBytes: 1024 * 1024,
  maxChunkExtensionBytes: 1024,
  maxTrailerBytes: 8 * 1024,
  maxBufferedBytes: 2 * 1024 * 1024,
  headersTimeoutMs: 10_000,
  requestTimeoutMs: 30_000,
  keepAliveTimeoutMs: 5_000,
});

function resolvedLimits(overrides: Partial<ServerLimits> | undefined): ServerLimits {
  const limits = { ...DEFAULT_LIMITS, ...overrides };
  for (const [name, value] of Object.entries(limits)) {
    if (!Number.isSafeInteger(value) || value <= 0) {
      throw new RangeError(`${name} must be a positive safe integer`);
    }
  }
  if (limits.maxBufferedBytes < limits.maxHeaderBytes) {
    throw new RangeError("maxBufferedBytes must be at least maxHeaderBytes");
  }
  return limits;
}

function requestWantsKeepAlive(request: ParsedRequestHead, responseLength: number | null): boolean {
  let close = false;
  let explicitKeepAlive = false;
  for (const field of request.fields) {
    if (field.normalizedName !== "connection") continue;
    for (const rawToken of fieldValue(field).split(",")) {
      const token = rawToken.trim().toLowerCase();
      if (token === "close") close = true;
      if (token === "keep-alive") explicitKeepAlive = true;
    }
  }
  if (close) return false;
  if (request.version === "HTTP/1.0") {
    return explicitKeepAlive && responseLength !== null;
  }
  return true;
}

function rejectUnsupportedExpectation(request: ParsedRequestHead): void {
  if (getFields(request, "expect").length > 0) {
    throw new HttpError(417, "Expect is not implemented");
  }
}

async function serveSocket(
  socket: net.Socket,
  limits: ServerLimits,
  onError: ((error: unknown) => void) | undefined,
): Promise<void> {
  const connection = new TcpConnection(socket, limits.maxBufferedBytes);
  let firstRequest = true;
  let responseStarted = false;

  try {
    while (!connection.closed) {
      responseStarted = false;
      if (!firstRequest && connection.queue.length === 0) {
        const started = await connection.waitForRequestStart(
          Deadline.after(limits.keepAliveTimeoutMs),
          () => new IdleTimeoutError(),
        );
        if (!started) {
          connection.end();
          return;
        }
      }

      const requestDeadline = Deadline.after(limits.requestTimeoutMs);
      const headerDeadline = Deadline.earliest(
        Deadline.after(limits.headersTimeoutMs),
        requestDeadline,
      );
      const rawHead = await connection.readRequestHead(limits.maxHeaderBytes, headerDeadline);
      if (rawHead === null) {
        connection.end();
        return;
      }

      const request = parseRequestHead(rawHead);
      rejectUnsupportedExpectation(request);
      const framing = determineRequestFraming(request, limits);
      const body = requestBody(framing, connection, limits, requestDeadline);
      const response = routeRequest(request, body, limits);
      const keepAlive = requestWantsKeepAlive(request, response.body.length);

      await writeResponse(socket, response, {
        requestVersion: request.version,
        requestMethod: request.method,
        keepAlive,
        onHeadWritten: () => {
          responseStarted = true;
        },
      });
      await body.discard();

      if (!keepAlive) {
        connection.end();
        return;
      }
      firstRequest = false;
    }
  } catch (error) {
    const normalized = asError(error);
    if (normalized instanceof HttpError) {
      if (normalized.sendResponse && !responseStarted && !socket.destroyed) {
        try {
          await writeResponse(socket, errorResponse(normalized), {
            requestVersion: "HTTP/1.1",
            requestMethod: "GET",
            keepAlive: false,
          });
        } catch (writeError) {
          onError?.(writeError);
        }
      }
    } else {
      onError?.(normalized);
      if (!responseStarted && !socket.destroyed) {
        try {
          await writeResponse(socket, errorResponse(new HttpError(500, "Internal server error")), {
            requestVersion: "HTTP/1.1",
            requestMethod: "GET",
            keepAlive: false,
          });
        } catch (writeError) {
          onError?.(writeError);
        }
      }
    }

    if (responseStarted) connection.destroy();
    else connection.end();
  }
}

export function createHttp11Server(options: ServerOptions = {}): net.Server {
  const limits = resolvedLimits(options.limits);
  return net.createServer({ pauseOnConnect: true }, (socket) => {
    void serveSocket(socket, limits, options.onError);
  });
}

if (require.main === module) {
  const host = process.env.HOST ?? "127.0.0.1";
  const rawPort = process.env.PORT ?? "8080";
  const port = Number(rawPort);
  if (!Number.isInteger(port) || port < 0 || port > 65_535) {
    throw new Error(`Invalid PORT: ${rawPort}`);
  }
  const server = createHttp11Server({ onError: (error) => console.error(error) });
  server.listen({ host, port }, () => {
    const address = server.address();
    const shownPort = typeof address === "object" && address !== null ? address.port : port;
    console.log(`HTTP/1.1 TCP server listening on ${host}:${shownPort}`);
  });
}
