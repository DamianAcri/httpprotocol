import * as assert from "node:assert/strict";
import { Socket } from "node:net";
import { it } from "node:test";
import { Deadline, TcpConnection } from "../../src/connection";
import { expectHttpRejection } from "../helpers";

it("uses the original header deadline when a fragment arrives", async (t) => {
  let now = 0;
  t.mock.method(Date, "now", () => now);
  const socket = new Socket();
  const connection = new TcpConnection(socket, 1024);
  const resume = t.mock.method(socket, "resume", () => socket);
  try {
    const read = connection.readRequestHead(1024, Deadline.after(100));
    now = 100;
    socket.emit("data", Buffer.from("GET "));
    await expectHttpRejection(408, () => read);
    assert.equal(resume.mock.callCount(), 1);
  } finally {
    socket.destroy();
  }
});
