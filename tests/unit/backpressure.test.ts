import * as assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { describe, it } from "node:test";
import { writeWithBackpressure } from "../../src/response";

class FakeWritable extends EventEmitter {
  public destroyed = false;
  public readonly writes: Buffer[] = [];
  public returnValue = false;

  public write(data: Buffer): boolean {
    this.writes.push(Buffer.from(data));
    return this.returnValue;
  }
}

describe("write backpressure", () => {
  it("resolves immediately when write returns true", async () => {
    const writable = new FakeWritable();
    writable.returnValue = true;
    await writeWithBackpressure(writable as never, Buffer.from("a"));
    assert.equal(writable.writes.length, 1);
  });

  it("does not resume until drain after write returns false", async () => {
    const writable = new FakeWritable();
    let resolved = false;
    const pending = writeWithBackpressure(writable as never, Buffer.from("a")).then(() => {
      resolved = true;
    });
    await new Promise<void>((resolve) => setImmediate(resolve));
    assert.equal(resolved, false);
    writable.emit("drain");
    await pending;
    assert.equal(resolved, true);
  });

  it("rejects if the socket closes before drain", async () => {
    const writable = new FakeWritable();
    const pending = writeWithBackpressure(writable as never, Buffer.from("a"));
    writable.emit("close");
    await assert.rejects(pending, /closed before drain/);
  });

  it("rejects writes to an already destroyed socket", async () => {
    const writable = new FakeWritable();
    writable.destroyed = true;
    await assert.rejects(writeWithBackpressure(writable as never, Buffer.from("a")), /destroyed/);
  });
});
