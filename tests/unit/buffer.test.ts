import * as assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ByteQueue } from "../../src/buffer";
import { expectHttpError } from "../helpers";

describe("ByteQueue", () => {
  it("appends and exposes bytes in order", () => {
    const queue = new ByteQueue(32, 4);
    queue.append(Buffer.from("ab"));
    queue.append(Buffer.from("cd"));
    assert.equal(queue.view().toString(), "abcd");
  });

  it("takes bytes and updates length", () => {
    const queue = new ByteQueue(32);
    queue.append(Buffer.from("abcdef"));
    assert.equal(queue.take(2).toString(), "ab");
    assert.equal(queue.length, 4);
    assert.equal(queue.view().toString(), "cdef");
  });

  it("resets offsets when fully consumed", () => {
    const queue = new ByteQueue(8, 4);
    queue.append(Buffer.from("abcd"));
    queue.consume(4);
    queue.append(Buffer.from("xy"));
    assert.equal(queue.view().toString(), "xy");
  });

  it("compacts live bytes before growing", () => {
    const queue = new ByteQueue(8, 4);
    queue.append(Buffer.from("abcd"));
    queue.consume(3);
    queue.append(Buffer.from("efg"));
    assert.equal(queue.view().toString(), "defg");
  });

  it("grows up to its exact configured maximum", () => {
    const queue = new ByteQueue(8, 2);
    queue.append(Buffer.from("12345678"));
    assert.equal(queue.length, 8);
  });

  it("rejects data one byte over the configured maximum", () => {
    const queue = new ByteQueue(4);
    queue.append(Buffer.from("1234"));
    expectHttpError(413, () => queue.append(Buffer.from("5")));
  });

  it("rejects invalid consume lengths", () => {
    const queue = new ByteQueue(4);
    queue.append(Buffer.from("12"));
    assert.throws(() => queue.consume(3), RangeError);
    assert.throws(() => queue.consume(-1), RangeError);
  });

  it("finds delimiters across appended data", () => {
    const queue = new ByteQueue(16);
    queue.append(Buffer.from("abc\r"));
    queue.append(Buffer.from("\nxyz"));
    assert.equal(queue.indexOf("\r\n"), 3);
  });
});
