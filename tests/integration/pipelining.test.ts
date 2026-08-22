import * as assert from "node:assert/strict";
import { describe, it } from "node:test";
import { closeServer, RawHttpClient, startTestServer } from "../helpers";

async function pipeline(action: (client: RawHttpClient) => Promise<void>): Promise<void> {
  const { server, port } = await startTestServer();
  const client = await RawHttpClient.connect(port);
  try {
    await action(client);
  } finally {
    client.destroy();
    await closeServer(server);
  }
}

describe("persistent connections and pipelining", () => {
  it("returns two responses for two requests in one write", async () => {
    await pipeline(async (client) => {
      client.write("GET /bytes/1 HTTP/1.1\r\nHost: x\r\n\r\nGET /bytes/2 HTTP/1.1\r\nHost: x\r\n\r\n");
      assert.equal((await client.readResponse()).body.length, 1);
      assert.equal((await client.readResponse()).body.length, 2);
    });
  });

  it("keeps ten pipelined responses in request order", async () => {
    await pipeline(async (client) => {
      const requests = Array.from({ length: 10 }, (_, index) =>
        `GET /bytes/${index + 1} HTTP/1.1\r\nHost: x\r\n\r\n`,
      ).join("");
      client.write(requests);
      for (let expected = 1; expected <= 10; expected += 1) {
        assert.equal((await client.readResponse()).body.length, expected);
      }
    });
  });

  it("does not let a fixed body consume the next request", async () => {
    await pipeline(async (client) => {
      client.write(
        "POST /echo HTTP/1.1\r\nHost: x\r\nContent-Length: 5\r\n\r\n" +
        "hello" +
        "GET / HTTP/1.1\r\nHost: x\r\n\r\n",
      );
      assert.equal((await client.readResponse()).body.toString(), "hello");
      assert.equal((await client.readResponse()).status, 200);
    });
  });

  it("discards an unread route body before parsing the next request", async () => {
    await pipeline(async (client) => {
      client.write(
        "POST /missing HTTP/1.1\r\nHost: x\r\nContent-Length: 5\r\n\r\n" +
        "hello" +
        "GET / HTTP/1.1\r\nHost: x\r\n\r\n",
      );
      assert.equal((await client.readResponse()).status, 404);
      assert.equal((await client.readResponse()).status, 200);
    });
  });

  it("does not let a chunked body consume a pipelined request", async () => {
    await pipeline(async (client) => {
      client.write(
        "POST /echo HTTP/1.1\r\nHost: x\r\nTransfer-Encoding: chunked\r\n\r\n" +
        "5\r\nhello\r\n0\r\nX-Trace: yes\r\n\r\n" +
        "GET / HTTP/1.1\r\nHost: x\r\n\r\n",
      );
      assert.equal((await client.readResponse()).body.toString(), "hello");
      assert.equal((await client.readResponse()).status, 200);
    });
  });
});

