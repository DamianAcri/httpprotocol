import * as assert from "node:assert/strict";
import { describe, it } from "node:test";
import { closeServer, RawHttpClient, startTestServer } from "../helpers";

describe("phase-specific connection deadlines", () => {
  it("returns 408 when request headers stall", async () => {
    const { server, port } = await startTestServer({ headersTimeoutMs: 80, requestTimeoutMs: 500 });
    const client = await RawHttpClient.connect(port);
    try {
      client.write("GET / HTTP/1.1\r\nHo");
      assert.equal((await client.readResponse({ timeoutMs: 1_000 })).status, 408);
      await client.waitForClose();
    } finally {
      client.destroy();
      await closeServer(server);
    }
  });

  it("closes an incomplete fixed body at the total request deadline", async () => {
    const { server, port } = await startTestServer({ headersTimeoutMs: 500, requestTimeoutMs: 100 });
    const client = await RawHttpClient.connect(port);
    try {
      client.write("POST /echo HTTP/1.1\r\nHost: x\r\nContent-Length: 100\r\n\r\nabc");
      await client.waitForClose(1_000);
    } finally {
      client.destroy();
      await closeServer(server);
    }
  });

  it("closes an idle persistent connection after keep-alive timeout", async () => {
    const { server, port } = await startTestServer({ keepAliveTimeoutMs: 80 });
    const client = await RawHttpClient.connect(port);
    try {
      client.write("GET / HTTP/1.1\r\nHost: x\r\n\r\n");
      assert.equal((await client.readResponse()).status, 200);
      await client.waitForClose(1_000);
    } finally {
      client.destroy();
      await closeServer(server);
    }
  });

  it("returns a separate 408 for a stalled second request", async () => {
    const { server, port } = await startTestServer({ headersTimeoutMs: 100, requestTimeoutMs: 500 });
    const client = await RawHttpClient.connect(port);
    try {
      client.write("GET / HTTP/1.1\r\nHost: localhost\r\n\r\n");
      assert.equal((await client.readResponse()).status, 200);
      await client.writeFragments(["GET ", "/ "]);
      assert.equal((await client.readResponse({ timeoutMs: 1_000 })).status, 408);
      await client.waitForClose();
    } finally {
      client.destroy();
      await closeServer(server);
    }
  });
});

