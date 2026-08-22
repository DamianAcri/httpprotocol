import * as assert from "node:assert/strict";
import { describe, it } from "node:test";
import { closeServer, RawHttpClient, startTestServer } from "../helpers";

describe("write-side flow control integration", () => {
  it("completes a bounded large response after a client pauses reading", async () => {
    const bodyBytes = 1024 * 1024;
    const { server, port } = await startTestServer({ maxBodyBytes: bodyBytes });
    const client = await RawHttpClient.connect(port);
    try {
      client.socket.pause();
      client.write(`GET /bytes/${bodyBytes} HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n`);
      await new Promise((resolve) => setTimeout(resolve, 75));
      client.socket.resume();
      const response = await client.readResponse({ timeoutMs: 5_000 });
      assert.equal(response.status, 200);
      assert.equal(response.body.length, bodyBytes);
      assert.equal(response.body[0], 0x78);
      assert.equal(response.body[bodyBytes - 1], 0x78);
    } finally {
      client.destroy();
      await closeServer(server);
    }
  });
});

