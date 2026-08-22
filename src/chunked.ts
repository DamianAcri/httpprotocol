import { Deadline } from "./connection";
import { HttpError } from "./errors";
import { parseHeaderFieldLine } from "./parser";
import type { BodyReader, HeaderField, ServerLimits } from "./types";

type ChunkState =
  | { readonly kind: "size" }
  | { readonly kind: "data"; remaining: number }
  | { readonly kind: "data-crlf" }
  | { readonly kind: "trailers" }
  | { readonly kind: "done" };

const FORBIDDEN_TRAILER_FIELDS = new Set([
  "content-length",
  "transfer-encoding",
  "host",
  "connection",
  "trailer",
]);

export interface ChunkSource {
  readLine(maxLineBytes: number, deadline: Deadline): Promise<Buffer>;
  readSome(maxBytes: number, deadline: Deadline): Promise<Buffer>;
  readExact(byteCount: number, deadline: Deadline): Promise<Buffer>;
}

export class ChunkedBodyReader implements BodyReader {
  public readonly length = null;
  private state: ChunkState = { kind: "size" };
  private decodedBytes = 0;
  private extensionBytes = 0;
  private trailerBytes = 0;
  private readonly parsedTrailers: HeaderField[] = [];

  public constructor(
    private readonly connection: ChunkSource,
    private readonly limits: ServerLimits,
    private readonly deadline: Deadline,
  ) {}

  public async read(): Promise<Buffer> {
    while (true) {
      switch (this.state.kind) {
        case "size":
          await this.readSizeLine();
          break;
        case "data": {
          const count = Math.min(this.state.remaining, 64 * 1024);
          const data = await this.connection.readSome(count, this.deadline);
          const remaining = this.state.remaining - data.length;
          this.state = remaining === 0 ? { kind: "data-crlf" } : { kind: "data", remaining };
          return data;
        }
        case "data-crlf": {
          const terminator = await this.connection.readExact(2, this.deadline);
          if (!terminator.equals(Buffer.from("\r\n"))) {
            throw new HttpError(400, "Chunk data is not followed by CRLF");
          }
          this.state = { kind: "size" };
          break;
        }
        case "trailers":
          await this.readTrailers();
          break;
        case "done":
          return Buffer.alloc(0);
      }
    }
  }

  public async discard(): Promise<void> {
    while ((await this.read()).length > 0) {
      // Consume decoded data until the terminating zero chunk and trailers.
    }
  }

  public trailers(): readonly HeaderField[] {
    return this.parsedTrailers;
  }

  private async readSizeLine(): Promise<void> {
    const maxLineBytes = this.limits.maxChunkExtensionBytes + 128;
    const line = await this.connection.readLine(maxLineBytes, this.deadline);
    const semicolon = line.indexOf(0x3b);
    const sizeBytes = semicolon < 0 ? line : line.subarray(0, semicolon);
    const extension = semicolon < 0 ? Buffer.alloc(0) : line.subarray(semicolon);

    if (sizeBytes.length === 0 || !/^[0-9A-Fa-f]+$/.test(sizeBytes.toString("ascii"))) {
      throw new HttpError(400, "Invalid chunk size");
    }
    if (sizeBytes.length > 16) {
      throw new HttpError(413, "Chunk size numeral exceeds the configured range");
    }
    for (const byte of extension) {
      if (byte < 0x20 || byte > 0x7e) {
        throw new HttpError(400, "Invalid chunk extension");
      }
    }
    this.extensionBytes += extension.length;
    if (this.extensionBytes > this.limits.maxChunkExtensionBytes) {
      throw new HttpError(413, "Chunk extensions exceed the configured limit");
    }

    const size = BigInt(`0x${sizeBytes.toString("ascii")}`);
    if (size > BigInt(this.limits.maxBodyBytes - this.decodedBytes)) {
      throw new HttpError(413, "Decoded chunked body exceeds the configured limit");
    }
    const count = Number(size);
    if (count === 0) {
      this.state = { kind: "trailers" };
      return;
    }
    this.decodedBytes += count;
    this.state = { kind: "data", remaining: count };
  }

  private async readTrailers(): Promise<void> {
    while (true) {
      const remaining = this.limits.maxTrailerBytes - this.trailerBytes;
      if (remaining < 0) throw new HttpError(431, "Trailer section exceeds the configured limit");
      const line = await this.connection.readLine(remaining, this.deadline);
      this.trailerBytes += line.length + 2;
      if (this.trailerBytes > this.limits.maxTrailerBytes) {
        throw new HttpError(431, "Trailer section exceeds the configured limit");
      }
      if (line.length === 0) {
        this.state = { kind: "done" };
        return;
      }
      const field = parseHeaderFieldLine(line);
      if (FORBIDDEN_TRAILER_FIELDS.has(field.normalizedName)) {
        throw new HttpError(400, "Forbidden framing field in trailer section");
      }
      this.parsedTrailers.push(field);
    }
  }
}
