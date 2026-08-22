import * as assert from "node:assert/strict";
import * as net from "node:net";
import type { AddressInfo } from "node:net";
import { HttpError } from "../src/errors";
import { createHttp11Server } from "../src/server";
import type { ServerLimits } from "../src/types";

export function expectHttpError(status: number, action: () => unknown): void {
  assert.throws(action, (error: unknown) => error instanceof HttpError && error.status === status);
}

export async function expectHttpRejection(status: number, action: () => Promise<unknown>): Promise<void> {
  await assert.rejects(action, (error: unknown) => error instanceof HttpError && error.status === status);
}

export interface ParsedResponse {
  readonly status: number;
  readonly headers: ReadonlyMap<string, readonly string[]>;
  readonly body: Buffer;
}

function parseChunked(buffer: Buffer, start: number): { body: Buffer; end: number } | null {
  const chunks: Buffer[] = [];
  let offset = start;
  while (true) {
    const lineEnd = buffer.indexOf("\r\n", offset);
    if (lineEnd < 0) return null;
    const raw = buffer.subarray(offset, lineEnd).toString("ascii").split(";", 1)[0]!;
    if (!/^[0-9a-fA-F]+$/.test(raw)) throw new Error("Malformed chunked test response");
    const size = Number.parseInt(raw, 16);
    offset = lineEnd + 2;
    if (size === 0) {
      if (buffer.length >= offset + 2 && buffer.subarray(offset, offset + 2).equals(Buffer.from("\r\n"))) {
        return { body: Buffer.concat(chunks), end: offset + 2 };
      }
      const trailerEnd = buffer.indexOf("\r\n\r\n", offset);
      if (trailerEnd >= 0) return { body: Buffer.concat(chunks), end: trailerEnd + 4 };
      return null;
    }
    if (buffer.length < offset + size + 2) return null;
    chunks.push(Buffer.from(buffer.subarray(offset, offset + size)));
    offset += size;
    if (!buffer.subarray(offset, offset + 2).equals(Buffer.from("\r\n"))) {
      throw new Error("Malformed chunk terminator in test response");
    }
    offset += 2;
  }
}

export class RawHttpClient {
  private received: Buffer = Buffer.alloc(0);
  private ended = false;
  private failure: Error | null = null;
  private readonly waiters = new Set<() => void>();

  private constructor(public readonly socket: net.Socket) {
    socket.on("data", (data: Buffer) => {
      this.received = Buffer.concat([this.received, data]);
      this.notify();
    });
    socket.on("end", () => {
      this.ended = true;
      this.notify();
    });
    socket.on("close", () => {
      this.ended = true;
      this.notify();
    });
    socket.on("error", (error) => {
      this.failure = error;
      this.notify();
    });
  }

  public static async connect(port: number): Promise<RawHttpClient> {
    const socket = net.createConnection({ host: "127.0.0.1", port });
    await new Promise<void>((resolve, reject) => {
      socket.once("connect", resolve);
      socket.once("error", reject);
    });
    return new RawHttpClient(socket);
  }

  public write(data: Buffer | string): void {
    this.socket.write(data);
  }

  public async writeFragments(parts: readonly (Buffer | string)[]): Promise<void> {
    for (const part of parts) {
      await new Promise<void>((resolve, reject) => {
        this.socket.write(part, (error) => (error ? reject(error) : resolve()));
      });
      await new Promise<void>((resolve) => setImmediate(resolve));
    }
  }

  public async readResponse(options: { readonly noBody?: boolean; readonly timeoutMs?: number } = {}): Promise<ParsedResponse> {
    const timeoutMs = options.timeoutMs ?? 2_000;
    const expires = Date.now() + timeoutMs;
    while (true) {
      const parsed = this.tryParseResponse(options.noBody ?? false);
      if (parsed !== null) return parsed;
      if (this.failure !== null && this.received.length === 0) throw this.failure;
      if (this.ended) throw new Error("Connection ended before a complete response arrived");
      const remaining = expires - Date.now();
      if (remaining <= 0) throw new Error("Timed out waiting for response");
      await this.waitForChange(remaining);
    }
  }

  public async waitForClose(timeoutMs = 2_000): Promise<void> {
    const expires = Date.now() + timeoutMs;
    while (!this.ended && this.failure === null) {
      const remaining = expires - Date.now();
      if (remaining <= 0) throw new Error("Timed out waiting for connection close");
      await this.waitForChange(remaining);
    }
  }

  public destroy(): void {
    this.socket.destroy();
  }

  private tryParseResponse(noBody: boolean): ParsedResponse | null {
    const boundary = this.received.indexOf("\r\n\r\n");
    if (boundary < 0) return null;
    const headEnd = boundary + 4;
    const lines = this.received.subarray(0, boundary).toString("latin1").split("\r\n");
    const statusMatch = /^HTTP\/1\.1 ([0-9]{3}) /.exec(lines[0] ?? "");
    if (statusMatch === null) throw new Error("Malformed test response status line");
    const headers = new Map<string, string[]>();
    for (const line of lines.slice(1)) {
      const colon = line.indexOf(":");
      if (colon <= 0) throw new Error("Malformed test response field");
      const name = line.slice(0, colon).toLowerCase();
      const values = headers.get(name) ?? [];
      values.push(line.slice(colon + 1).trim());
      headers.set(name, values);
    }

    let end = headEnd;
    let body: Buffer = Buffer.alloc(0);
    if (!noBody && Number(statusMatch[1]) !== 204) {
      const transferEncoding = headers.get("transfer-encoding")?.[0];
      if (transferEncoding?.toLowerCase() === "chunked") {
        const decoded = parseChunked(this.received, headEnd);
        if (decoded === null) return null;
        body = decoded.body;
        end = decoded.end;
      } else {
        const rawLength = headers.get("content-length")?.[0] ?? "0";
        const length = Number(rawLength);
        if (this.received.length < headEnd + length) return null;
        body = Buffer.from(this.received.subarray(headEnd, headEnd + length));
        end = headEnd + length;
      }
    }
    this.received = this.received.subarray(end);
    return { status: Number(statusMatch[1]), headers, body };
  }

  private waitForChange(milliseconds: number): Promise<void> {
    return new Promise((resolve, reject) => {
      const onChange = (): void => {
        clearTimeout(timer);
        this.waiters.delete(onChange);
        resolve();
      };
      const timer = setTimeout(() => {
        this.waiters.delete(onChange);
        reject(new Error("Timed out waiting for socket data"));
      }, milliseconds);
      this.waiters.add(onChange);
    });
  }

  private notify(): void {
    for (const waiter of [...this.waiters]) waiter();
  }
}

export async function startTestServer(limits: Partial<ServerLimits> = {}): Promise<{
  readonly server: net.Server;
  readonly port: number;
}> {
  const server = createHttp11Server({ limits });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  return { server, port: (server.address() as AddressInfo).port };
}

export async function closeServer(server: net.Server): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  });
}
