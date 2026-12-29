import type { Socket } from "node:net";
import { ByteQueue } from "./buffer";
import { asError, HttpError } from "./errors";

interface PendingRead {
  readonly resolve: (data: Buffer | null) => void;
  readonly reject: (error: Error) => void;
  readonly timer: NodeJS.Timeout;
}

export class Deadline {
  private constructor(private readonly expiresAt: number) {}

  public static after(milliseconds: number): Deadline {
    return new Deadline(Date.now() + milliseconds);
  }

  public static earliest(first: Deadline, second: Deadline): Deadline {
    return new Deadline(Math.min(first.expiresAt, second.expiresAt));
  }

  public remaining(): number {
    return Math.max(0, this.expiresAt - Date.now());
  }
}

export class TcpConnection {
  public readonly queue: ByteQueue;
  private pending: PendingRead | null = null;
  private ended = false;
  private failure: Error | null = null;

  public constructor(
    public readonly socket: Socket,
    maxBufferedBytes: number,
  ) {
    this.queue = new ByteQueue(maxBufferedBytes);
    socket.pause();

    socket.on("data", (data: Buffer) => {
      socket.pause();
      const pending = this.takePending();
      if (pending !== null) {
        pending.resolve(Buffer.from(data));
        return;
      }
      try {
        this.queue.append(data);
      } catch (error) {
        this.failure = asError(error);
        socket.destroy(this.failure);
      }
    });

    socket.on("end", () => {
      this.ended = true;
      this.takePending()?.resolve(null);
    });

    socket.on("close", () => {
      this.ended = true;
      this.takePending()?.resolve(null);
    });

    socket.on("error", (error: Error) => {
      this.failure = error;
      this.takePending()?.reject(error);
    });
  }

  public get closed(): boolean {
    return this.socket.destroyed || this.ended;
  }

  public async waitForRequestStart(
    deadline: Deadline,
    timeoutError: () => Error,
  ): Promise<boolean> {
    if (this.queue.length > 0) return true;
    return this.readMore(deadline, timeoutError);
  }

  public async readRequestHead(
    maxHeaderBytes: number,
    deadline: Deadline,
  ): Promise<Buffer | null> {
    while (true) {
      const boundary = this.queue.indexOf("\r\n\r\n");
      if (boundary >= 0) {
        const total = boundary + 4;
        if (total > maxHeaderBytes) {
          throw new HttpError(431, "Request header fields too large");
        }
        return this.queue.take(total);
      }

      if (this.queue.length >= maxHeaderBytes) {
        throw new HttpError(431, "Request header fields too large");
      }

      const received = await this.readMore(
        deadline,
        () => new HttpError(408, "Request headers timeout"),
      );
      if (!received) {
        if (this.queue.length === 0) return null;
        throw new HttpError(400, "Incomplete request head");
      }
    }
  }

  public async readSome(maxBytes: number, deadline: Deadline): Promise<Buffer> {
    if (!Number.isSafeInteger(maxBytes) || maxBytes <= 0) {
      throw new RangeError("maxBytes must be positive");
    }
    if (this.queue.length === 0) {
      const received = await this.readMore(
        deadline,
        () => new HttpError(408, "Request body timeout"),
      );
      if (!received) throw new HttpError(400, "Incomplete request body");
    }
    return this.queue.take(Math.min(maxBytes, this.queue.length));
  }

  public async readExact(byteCount: number, deadline: Deadline): Promise<Buffer> {
    const chunks: Buffer[] = [];
    let remaining = byteCount;
    while (remaining > 0) {
      const chunk = await this.readSome(remaining, deadline);
      chunks.push(chunk);
      remaining -= chunk.length;
    }
    return chunks.length === 1 ? chunks[0]! : Buffer.concat(chunks, byteCount);
  }

  public async readLine(maxLineBytes: number, deadline: Deadline): Promise<Buffer> {
    while (true) {
      const boundary = this.queue.indexOf("\r\n");
      if (boundary >= 0) {
        if (boundary > maxLineBytes) {
          throw new HttpError(400, "Protocol line exceeds the configured limit");
        }
        const line = this.queue.take(boundary);
        this.queue.consume(2);
        return line;
      }
      // A trailing CR may be the first byte of a split CRLF delimiter.
      const bytes = this.queue.view();
      const pendingCR = bytes[bytes.length - 1] === 0x0d;
      const contentLength = pendingCR ? bytes.length - 1 : bytes.length;
      if (contentLength > maxLineBytes) {
        throw new HttpError(400, "Protocol line exceeds the configured limit");
      }
      const received = await this.readMore(
        deadline,
        () => new HttpError(408, "Request body timeout"),
      );
      if (!received) throw new HttpError(400, "Incomplete protocol line");
    }
  }

  public end(): void {
    if (!this.socket.destroyed) this.socket.destroySoon();
  }

  public destroy(error?: Error): void {
    if (!this.socket.destroyed) this.socket.destroy(error);
  }

  private async readMore(deadline: Deadline, timeoutError: () => Error): Promise<boolean> {
    if (this.failure !== null) throw this.failure;
    if (this.ended) return false;
    if (this.pending !== null) throw new Error("Concurrent socket reads are not allowed");

    const timeoutMs = deadline.remaining();
    if (timeoutMs === 0) throw timeoutError();
    const data = await new Promise<Buffer | null>((resolve, reject) => {
      const timer = setTimeout(() => {
        if (this.pending?.timer !== timer) return;
        this.pending = null;
        this.socket.pause();
        reject(timeoutError());
      }, timeoutMs);
      this.pending = { resolve, reject, timer };
      this.socket.resume();
    });

    if (data === null) return false;
    this.queue.append(data);
    return true;
  }

  private takePending(): PendingRead | null {
    const pending = this.pending;
    if (pending !== null) {
      clearTimeout(pending.timer);
      this.pending = null;
    }
    return pending;
  }
}

