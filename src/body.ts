import { ChunkedBodyReader } from "./chunked";
import { Deadline, TcpConnection } from "./connection";
import type { BodyReader, HeaderField, RequestFraming, ServerLimits } from "./types";

const NO_TRAILERS: readonly HeaderField[] = [];

class EmptyBodyReader implements BodyReader {
  public readonly length = 0;
  public async read(): Promise<Buffer> {
    return Buffer.alloc(0);
  }
  public async discard(): Promise<void> {}
  public trailers(): readonly HeaderField[] {
    return NO_TRAILERS;
  }
}

class FixedLengthBodyReader implements BodyReader {
  public readonly length: number;
  private remaining: number;

  public constructor(
    private readonly connection: TcpConnection,
    length: number,
    private readonly deadline: Deadline,
  ) {
    this.length = length;
    this.remaining = length;
  }

  public async read(): Promise<Buffer> {
    if (this.remaining === 0) return Buffer.alloc(0);
    const data = await this.connection.readSome(Math.min(this.remaining, 64 * 1024), this.deadline);
    this.remaining -= data.length;
    return data;
  }

  public async discard(): Promise<void> {
    while ((await this.read()).length > 0) {
      // Consume exactly Content-Length bytes before connection reuse.
    }
  }

  public trailers(): readonly HeaderField[] {
    return NO_TRAILERS;
  }
}

class MemoryBodyReader implements BodyReader {
  public readonly length: number;
  private offset = 0;

  public constructor(private readonly data: Buffer) {
    this.length = data.length;
  }

  public async read(): Promise<Buffer> {
    if (this.offset === this.data.length) return Buffer.alloc(0);
    const end = Math.min(this.offset + 64 * 1024, this.data.length);
    const chunk = this.data.subarray(this.offset, end);
    this.offset = end;
    return chunk;
  }

  public async discard(): Promise<void> {
    this.offset = this.data.length;
  }

  public trailers(): readonly HeaderField[] {
    return NO_TRAILERS;
  }
}

class RepeatedByteBodyReader implements BodyReader {
  private remaining: number;
  public constructor(
    public readonly length: number,
    private readonly byte = 0x78,
  ) {
    this.remaining = length;
  }

  public async read(): Promise<Buffer> {
    if (this.remaining === 0) return Buffer.alloc(0);
    const count = Math.min(this.remaining, 64 * 1024);
    this.remaining -= count;
    return Buffer.alloc(count, this.byte);
  }

  public async discard(): Promise<void> {
    this.remaining = 0;
  }

  public trailers(): readonly HeaderField[] {
    return NO_TRAILERS;
  }
}

export function emptyBody(): BodyReader {
  return new EmptyBodyReader();
}

export function memoryBody(data: Buffer | string): BodyReader {
  return new MemoryBodyReader(Buffer.isBuffer(data) ? data : Buffer.from(data));
}

export function repeatedByteBody(length: number, byte = 0x78): BodyReader {
  return new RepeatedByteBodyReader(length, byte);
}

export function requestBody(
  framing: RequestFraming,
  connection: TcpConnection,
  limits: ServerLimits,
  deadline: Deadline,
): BodyReader {
  switch (framing.kind) {
    case "none":
      return emptyBody();
    case "content-length":
      return new FixedLengthBodyReader(connection, framing.length, deadline);
    case "chunked":
      return new ChunkedBodyReader(connection, limits, deadline);
  }
}

