import { HttpError } from "./errors";

const EMPTY = Buffer.alloc(0);

/** An offset-based byte queue that compacts only when more capacity is needed. */
export class ByteQueue {
  private storage: Buffer;
  private start = 0;
  private end = 0;

  public constructor(
    private readonly maxBytes: number,
    initialCapacity = 1024,
  ) {
    if (!Number.isSafeInteger(maxBytes) || maxBytes <= 0) {
      throw new RangeError("maxBytes must be a positive safe integer");
    }
    this.storage = Buffer.alloc(Math.min(initialCapacity, maxBytes));
  }

  public get length(): number {
    return this.end - this.start;
  }

  public view(): Buffer {
    return this.length === 0 ? EMPTY : this.storage.subarray(this.start, this.end);
  }

  public append(data: Buffer): void {
    if (data.length === 0) return;
    const required = this.length + data.length;
    if (required > this.maxBytes) {
      throw new HttpError(413, "Buffered request data exceeds the configured limit");
    }
    this.ensureWritable(data.length);
    data.copy(this.storage, this.end);
    this.end += data.length;
  }

  public indexOf(needle: Buffer | string): number {
    return this.view().indexOf(needle);
  }

  public consume(count: number): void {
    if (!Number.isSafeInteger(count) || count < 0 || count > this.length) {
      throw new RangeError("Invalid consume length");
    }
    this.start += count;
    if (this.start === this.end) {
      this.start = 0;
      this.end = 0;
    }
  }

  public take(count: number): Buffer {
    if (!Number.isSafeInteger(count) || count < 0 || count > this.length) {
      throw new RangeError("Invalid take length");
    }
    const output = Buffer.from(this.storage.subarray(this.start, this.start + count));
    this.consume(count);
    return output;
  }

  private ensureWritable(additional: number): void {
    if (this.storage.length - this.end >= additional) return;

    const live = this.length;
    if (this.start > 0 && this.storage.length - live >= additional) {
      this.storage.copyWithin(0, this.start, this.end);
      this.start = 0;
      this.end = live;
      return;
    }

    let capacity = Math.max(this.storage.length, 1024);
    const required = live + additional;
    while (capacity < required) capacity = Math.min(capacity * 2, this.maxBytes);
    const grown = Buffer.alloc(capacity);
    this.storage.copy(grown, 0, this.start, this.end);
    this.storage = grown;
    this.start = 0;
    this.end = live;
  }
}
