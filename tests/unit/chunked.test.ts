import * as assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ChunkedBodyReader, type ChunkSource } from "../../src/chunked";
import { Deadline } from "../../src/connection";
import { HttpError } from "../../src/errors";
import { DEFAULT_LIMITS } from "../../src/server";
import type { ServerLimits } from "../../src/types";
import { expectHttpRejection } from "../helpers";

class MemoryChunkSource implements ChunkSource {
  private offset = 0;
  public constructor(
    private readonly wire: Buffer,
    private readonly maxRead = Number.MAX_SAFE_INTEGER,
  ) {}

  public async readLine(maxLineBytes: number): Promise<Buffer> {
    const end = this.wire.indexOf("\r\n", this.offset);
    if (end < 0) throw new HttpError(400, "Incomplete protocol line");
    const line = this.wire.subarray(this.offset, end);
    if (line.length > maxLineBytes) throw new HttpError(400, "Line too large");
    this.offset = end + 2;
    return line;
  }

  public async readSome(maxBytes: number): Promise<Buffer> {
    if (this.offset >= this.wire.length) throw new HttpError(400, "Incomplete body");
    const count = Math.min(maxBytes, this.maxRead, this.wire.length - this.offset);
    const data = this.wire.subarray(this.offset, this.offset + count);
    this.offset += count;
    return data;
  }

  public async readExact(byteCount: number): Promise<Buffer> {
    const chunks: Buffer[] = [];
    let remaining = byteCount;
    while (remaining > 0) {
      const part = await this.readSome(remaining);
      chunks.push(part);
      remaining -= part.length;
    }
    return Buffer.concat(chunks, byteCount);
  }
}

function reader(wire: string, overrides: Partial<ServerLimits> = {}, maxRead?: number): ChunkedBodyReader {
  const source = new MemoryChunkSource(Buffer.from(wire, "latin1"), maxRead);
  return new ChunkedBodyReader(source, { ...DEFAULT_LIMITS, ...overrides }, Deadline.after(1_000));
}

async function readAll(body: ChunkedBodyReader): Promise<string> {
  const chunks: Buffer[] = [];
  while (true) {
    const chunk = await body.read();
    if (chunk.length === 0) break;
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString("latin1");
}

describe("incremental chunked decoder", () => {
  it("decodes the canonical multi-chunk example", async () => {
    assert.equal(await readAll(reader("4\r\nWiki\r\n5\r\npedia\r\n0\r\n\r\n")), "Wikipedia");
  });

  it("accepts uppercase hexadecimal sizes", async () => {
    assert.equal(await readAll(reader("A\r\n0123456789\r\n0\r\n\r\n")), "0123456789");
  });

  it("handles chunk data one byte at a time", async () => {
    assert.equal(await readAll(reader("5\r\nhello\r\n0\r\n\r\n", {}, 1)), "hello");
  });

  it("accepts and ignores bounded chunk extensions", async () => {
    assert.equal(await readAll(reader("3;name=value\r\nabc\r\n0\r\n\r\n")), "abc");
  });

  it("parses trailers separately", async () => {
    const body = reader("1\r\na\r\n0\r\nX-Trace: yes\r\n\r\n");
    assert.equal(await readAll(body), "a");
    assert.equal(body.trailers()[0]!.normalizedName, "x-trace");
    assert.equal(body.trailers()[0]!.value.toString(), "yes");
  });

  it("decodes a zero-length body", async () => {
    assert.equal(await readAll(reader("0\r\n\r\n")), "");
  });

  it("rejects invalid hexadecimal chunk sizes", async () => {
    await expectHttpRejection(400, () => readAll(reader("z\r\n\r\n")));
  });

  it("rejects a missing CRLF after chunk data", async () => {
    await expectHttpRejection(400, () => readAll(reader("4\r\nWikiXX0\r\n\r\n")));
  });

  it("rejects oversized chunk numerals before unsafe conversion", async () => {
    await expectHttpRejection(413, () => readAll(reader("10000000000000000\r\n")));
  });

  it("enforces the decoded body limit", async () => {
    await expectHttpRejection(413, () => readAll(reader("6\r\n123456\r\n0\r\n\r\n", { maxBodyBytes: 5 })));
  });

  it("enforces the aggregate extension limit", async () => {
    await expectHttpRejection(413, () =>
      readAll(reader("1;aa\r\na\r\n1;bb\r\nb\r\n0\r\n\r\n", { maxChunkExtensionBytes: 5 })),
    );
  });

  it("rejects control bytes in extensions", async () => {
    await expectHttpRejection(400, () => readAll(reader("1;bad\tvalue\r\na\r\n0\r\n\r\n")));
  });

  it("rejects framing fields in trailers", async () => {
    await expectHttpRejection(400, () =>
      readAll(reader("1\r\na\r\n0\r\nContent-Length: 1\r\n\r\n")),
    );
  });

  it("rejects malformed trailer fields", async () => {
    await expectHttpRejection(400, () => readAll(reader("0\r\nBroken\r\n\r\n")));
  });

  it("enforces the trailer-section limit", async () => {
    await expectHttpRejection(400, () =>
      readAll(reader("0\r\nX-Long: abcdef\r\n\r\n", { maxTrailerBytes: 5 })),
    );
  });

  it("treats a body without a terminating zero chunk as incomplete", async () => {
    await expectHttpRejection(400, () => readAll(reader("4\r\nWiki\r\n")));
  });
});
