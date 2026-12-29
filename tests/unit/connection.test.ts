import * as assert from "node:assert/strict";
import { Socket } from "node:net";
import { it } from "node:test";
import { Deadline, TcpConnection } from "../../src/connection";
import { expectHttpRejection } from "../helpers";

// A real TCP connection may combine adjacent writes. Supply one fragment
// each time the reader asks for more bytes so the split is reproducible.
async function withFragments(
  parts: string[],
  check: (connection: TcpConnection) => Promise<void>,
): Promise<void> {
  const socket = new Socket();
  const connection = new TcpConnection(socket, 1024);
  socket.resume = () => {
    const part = parts.shift();
    if (part === undefined) socket.emit("end");
    else socket.emit("data", Buffer.from(part, "ascii"));
    return socket;
  };
  try {
    await check(connection);
  } finally {
    socket.destroy();
  }
}

it("reads a line at the limit across every split and keeps the next line", async () => {
  const wire = "abcd\r\nnext\r\n";
  for (let cut = 1; cut < wire.length; cut++) {
    await withFragments([wire.slice(0, cut), wire.slice(cut)], async (connection) => {
      const deadline = Deadline.after(1000);
      assert.equal((await connection.readLine(4, deadline)).toString(), "abcd", "split at " + cut);
      assert.equal((await connection.readLine(4, deadline)).toString(), "next");
    });
  }
});

it("accepts a split CRLF for an empty line with zero bytes left", async () => {
  await withFragments(["\r", "\n"], async (connection) => {
    assert.equal((await connection.readLine(0, Deadline.after(1000))).length, 0);
  });
});

it("rejects extra line content even when the previous fragment ended in CR", async () => {
  for (const parts of [["abcde\r\n"], ["abcd", "e", "\r\n"], ["abcd\r", "x\r\n"]]) {
    await withFragments(parts, async (connection) => {
      await expectHttpRejection(400, () => connection.readLine(4, Deadline.after(1000)));
    });
  }
});

it("preserves the body when the request head ends at the limit", async () => {
  const head = "POST /echo HTTP/1.1\r\nHost: x\r\nContent-Length: 2\r\n\r\n";
  for (let cut = 1; cut < head.length; cut++) {
    await withFragments([head.slice(0, cut), head.slice(cut) + "ok"], async (connection) => {
      const deadline = Deadline.after(1000);
      assert.deepEqual(await connection.readRequestHead(head.length, deadline), Buffer.from(head));
      assert.equal((await connection.readExact(2, deadline)).toString(), "ok");
    });
  }
});
