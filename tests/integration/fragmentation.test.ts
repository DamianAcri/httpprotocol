import * as assert from "node:assert/strict";
import { describe, it } from "node:test";
import { closeServer, RawHttpClient, startTestServer } from "../helpers";

const BASIC = Buffer.from("GET / HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n", "ascii");

describe("arbitrary TCP stream fragmentation", () => {
  it("parses the same request at every single split point", async () => {
    const { server, port } = await startTestServer();
    try {
      for (let cut = 1; cut < BASIC.length; cut += 1) {
        const client = await RawHttpClient.connect(port);
        try {
          await client.writeFragments([BASIC.subarray(0, cut), BASIC.subarray(cut)]);
          assert.equal((await client.readResponse()).status, 200, `split at byte ${cut}`);
        } finally {
          client.destroy();
        }
      }
    } finally {
      await closeServer(server);
    }
  });

  it("accepts a complete request written one byte at a time", async () => {
    const { server, port } = await startTestServer();
    const client = await RawHttpClient.connect(port);
    try {
      await client.writeFragments([...BASIC].map((byte) => Buffer.from([byte])));
      assert.equal((await client.readResponse()).status, 200);
    } finally {
      client.destroy();
      await closeServer(server);
    }
  });

  it("retains body bytes that arrive with the request head", async () => {
    const { server, port } = await startTestServer();
    const client = await RawHttpClient.connect(port);
    try {
      client.write("POST /echo HTTP/1.1\r\nHost: x\r\nContent-Length: 5\r\n\r\nhello");
      assert.equal((await client.readResponse()).body.toString(), "hello");
    } finally {
      client.destroy();
      await closeServer(server);
    }
  });

  it("streams a fixed body written one byte at a time", async () => {
    const { server, port } = await startTestServer();
    const client = await RawHttpClient.connect(port);
    try {
      client.write("POST /echo HTTP/1.1\r\nHost: x\r\nContent-Length: 5\r\n\r\n");
      await client.writeFragments(["h", "e", "l", "l", "o"]);
      assert.equal((await client.readResponse()).body.toString(), "hello");
    } finally {
      client.destroy();
      await closeServer(server);
    }
  });

  it("decodes chunk syntax fragmented at CR/LF and data boundaries", async () => {
    const { server, port } = await startTestServer();
    const client = await RawHttpClient.connect(port);
    try {
      client.write("POST /echo HTTP/1.1\r\nHost: x\r\nTransfer-Encoding: chunked\r\n\r\n");
      await client.writeFragments(["4", "\r", "\n", "Wi", "ki", "\r", "\n", "0", "\r", "\n", "\r", "\n"]);
      const response = await client.readResponse();
      assert.equal(response.body.toString(), "Wiki");
      assert.equal(response.headers.get("transfer-encoding")?.[0], "chunked");
    } finally {
      client.destroy();
      await closeServer(server);
    }
  });

  it("accepts deterministic irregular multi-way partitions", async () => {
    const { server, port } = await startTestServer();
    const client = await RawHttpClient.connect(port);
    try {
      const cuts = [1, 2, 5, 9, 17, 18, 31, 47, BASIC.length];
      const parts: Buffer[] = [];
      let start = 0;
      for (const end of cuts) {
        parts.push(BASIC.subarray(start, end));
        start = end;
      }
      await client.writeFragments(parts);
      assert.equal((await client.readResponse()).status, 200);
    } finally {
      client.destroy();
      await closeServer(server);
    }
  });
});

