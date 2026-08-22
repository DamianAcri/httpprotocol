import type { Socket } from "node:net";
import { HttpError } from "./errors";
import type { HttpResponse, HttpVersion } from "./types";

type WritableSocket = Pick<Socket, "destroyed" | "write" | "once" | "off">;

const STATUS_TEXT = new Map<number, string>([
  [200, "OK"],
  [204, "No Content"],
  [400, "Bad Request"],
  [404, "Not Found"],
  [408, "Request Timeout"],
  [413, "Payload Too Large"],
  [417, "Expectation Failed"],
  [431, "Request Header Fields Too Large"],
  [500, "Internal Server Error"],
  [501, "Not Implemented"],
  [505, "HTTP Version Not Supported"],
]);

export async function writeWithBackpressure(socket: WritableSocket, data: Buffer): Promise<void> {
  if (data.length === 0) return;
  if (socket.destroyed) throw new Error("Cannot write to a destroyed socket");
  if (socket.write(data)) return;

  await new Promise<void>((resolve, reject) => {
    const cleanup = (): void => {
      socket.off("drain", onDrain);
      socket.off("close", onClose);
      socket.off("error", onError);
    };
    const onDrain = (): void => {
      cleanup();
      resolve();
    };
    const onClose = (): void => {
      cleanup();
      reject(new Error("Socket closed before drain"));
    };
    const onError = (error: Error): void => {
      cleanup();
      reject(error);
    };
    socket.once("drain", onDrain);
    socket.once("close", onClose);
    socket.once("error", onError);
  });
}

function validateResponseField(name: string, value: string): void {
  if (!/^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/.test(name)) {
    throw new Error("Invalid response field name");
  }
  if (/[\r\n]/.test(value)) throw new Error("Invalid response field value");
}

function responseHead(
  response: HttpResponse,
  version: HttpVersion,
  keepAlive: boolean,
): { readonly bytes: Buffer; readonly chunked: boolean } {
  const reason = STATUS_TEXT.get(response.status) ?? "Unknown";
  const fields: [string, string][] = [["Server", "http11-tcp-server"]];
  const supplied = response.headers ?? [];
  if (supplied.some(([name]) => /^(content-length|transfer-encoding|connection)$/i.test(name))) {
    throw new Error("Framing and connection response fields are managed by the server");
  }
  fields.push(...supplied.map(([name, value]) => [name, value] as [string, string]));

  const chunked = response.body.length === null && version === "HTTP/1.1";
  if (response.body.length !== null) fields.push(["Content-Length", String(response.body.length)]);
  else if (chunked) fields.push(["Transfer-Encoding", "chunked"]);
  if (!keepAlive) fields.push(["Connection", "close"]);
  else if (version === "HTTP/1.0") fields.push(["Connection", "keep-alive"]);

  for (const [name, value] of fields) validateResponseField(name, value);
  const lines = [`HTTP/1.1 ${response.status} ${reason}`, ...fields.map(([n, v]) => `${n}: ${v}`), "", ""];
  return { bytes: Buffer.from(lines.join("\r\n"), "latin1"), chunked };
}

export async function writeResponse(
  socket: Socket,
  response: HttpResponse,
  options: {
    readonly requestVersion: HttpVersion;
    readonly requestMethod: string;
    readonly keepAlive: boolean;
    readonly onHeadWritten?: () => void;
  },
): Promise<void> {
  const encoded = responseHead(response, options.requestVersion, options.keepAlive);
  options.onHeadWritten?.();
  await writeWithBackpressure(socket, encoded.bytes);

  if (options.requestMethod === "HEAD" || response.status === 204) return;
  while (true) {
    const data = await response.body.read();
    if (data.length === 0) break;
    if (encoded.chunked) {
      await writeWithBackpressure(socket, Buffer.from(`${data.length.toString(16)}\r\n`, "ascii"));
      await writeWithBackpressure(socket, data);
      await writeWithBackpressure(socket, Buffer.from("\r\n", "ascii"));
    } else {
      await writeWithBackpressure(socket, data);
    }
  }
  if (encoded.chunked) await writeWithBackpressure(socket, Buffer.from("0\r\n\r\n", "ascii"));
}

export function errorResponse(error: HttpError): HttpResponse {
  const message = Buffer.from(`${error.status} ${STATUS_TEXT.get(error.status) ?? "Error"}\n`);
  return {
    status: error.status,
    headers: [["Content-Type", "text/plain; charset=utf-8"]],
    body: {
      length: message.length,
      read: (() => {
        let sent = false;
        return async () => {
          if (sent) return Buffer.alloc(0);
          sent = true;
          return message;
        };
      })(),
      discard: async () => {},
      trailers: () => [],
    },
  };
}

