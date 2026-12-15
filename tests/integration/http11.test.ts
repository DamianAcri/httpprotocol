import * as assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { ServerLimits } from "../../src/types";
import { closeServer, RawHttpClient, startTestServer } from "../helpers";

async function withClient(
  action: (client: RawHttpClient) => Promise<void>,
  limits: Partial<ServerLimits> = {},
): Promise<void> {
  const { server, port } = await startTestServer(limits);
  const client = await RawHttpClient.connect(port);
  try {
    await action(client);
  } finally {
    client.destroy();
    await closeServer(server);
  }
}

describe("HTTP/1.1 raw-socket integration", () => {
  it("serves the root route", async () => {
    await withClient(async (client) => {
      client.write("GET / HTTP/1.1\r\nHost: localhost\r\n\r\n");
      const response = await client.readResponse();
      assert.equal(response.status, 200);
      assert.equal(response.body.toString(), "hello from HTTP/1.1 over TCP\n");
      assert.equal(response.headers.get("server")?.[0], "http11-tcp-server");
    });
  });

  it("returns 404 for an unknown route", async () => {
    await withClient(async (client) => {
      client.write("GET /missing HTTP/1.1\r\nHost: localhost\r\n\r\n");
      const response = await client.readResponse();
      assert.equal(response.status, 404);
      assert.equal(response.body.toString(), "not found\n");
    });
  });

  it("streams a Content-Length request body through /echo", async () => {
    await withClient(async (client) => {
      client.write("POST /echo HTTP/1.1\r\nHost: localhost\r\nContent-Length: 11\r\n\r\nhello world");
      const response = await client.readResponse();
      assert.equal(response.status, 200);
      assert.equal(response.body.toString(), "hello world");
      assert.equal(response.headers.get("content-length")?.[0], "11");
    });
  });

  it("accepts absolute-form request targets", async () => {
    await withClient(async (client) => {
      client.write("GET http://localhost/ HTTP/1.1\r\nHost: localhost\r\n\r\n");
      assert.equal((await client.readResponse()).status, 200);
    });
  });

  it("closes HTTP/1.0 connections by default", async () => {
    await withClient(async (client) => {
      client.write("GET / HTTP/1.0\r\n\r\n");
      const response = await client.readResponse();
      assert.equal(response.status, 200);
      assert.equal(response.headers.get("connection")?.[0], "close");
      await client.waitForClose();
    });
  });

  it("honours Connection: close on HTTP/1.1", async () => {
    await withClient(async (client) => {
      client.write("GET / HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n");
      assert.equal((await client.readResponse()).status, 200);
      await client.waitForClose();
    });
  });

  it("rejects a missing Host and closes", async () => {
    await withClient(async (client) => {
      client.write("GET / HTTP/1.1\r\n\r\n");
      assert.equal((await client.readResponse()).status, 400);
      await client.waitForClose();
    });
  });

  it("rejects malformed field syntax and closes", async () => {
    await withClient(async (client) => {
      client.write("GET / HTTP/1.1\r\nHost x\r\n\r\n");
      assert.equal((await client.readResponse()).status, 400);
      await client.waitForClose();
    });
  });

  it("supports OPTIONS asterisk-form", async () => {
    await withClient(async (client) => {
      client.write("OPTIONS * HTTP/1.1\r\nHost: x\r\n\r\n");
      const response = await client.readResponse();
      assert.equal(response.status, 204);
      assert.equal(response.headers.has("content-length"), false);
      assert.equal(response.headers.has("transfer-encoding"), false);
      assert.match(response.headers.get("allow")?.[0] ?? "", /OPTIONS/);
    });
  });

  it("sends metadata without a body for HEAD", async () => {
    await withClient(async (client) => {
      client.write("HEAD / HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n");
      const response = await client.readResponse({ noBody: true });
      assert.equal(response.status, 200);
      assert.equal(Number(response.headers.get("content-length")?.[0]), Buffer.byteLength("hello from HTTP/1.1 over TCP\n"));
    });
  });

  it("accepts identical duplicate Content-Length fields", async () => {
    await withClient(async (client) => {
      client.write("POST /echo HTTP/1.1\r\nHost: x\r\nContent-Length: 3\r\nContent-Length: 3\r\n\r\nabc");
      assert.equal((await client.readResponse()).body.toString(), "abc");
    });
  });

  it("rejects Transfer-Encoding plus Content-Length", async () => {
    await withClient(async (client) => {
      client.write("POST /echo HTTP/1.1\r\nHost: x\r\nTransfer-Encoding: chunked\r\nContent-Length: 3\r\n\r\n0\r\n\r\n");
      assert.equal((await client.readResponse()).status, 400);
      await client.waitForClose();
    });
  });

  it("accepts a request head exactly at the configured limit", async () => {
    const maxHeaderBytes = 80;
    await withClient(async (client) => {
      const prefix = "GET / HTTP/1.1\r\nHost: x\r\nX-Pad: ";
      const suffix = "\r\n\r\n";
      const request = prefix + "a".repeat(maxHeaderBytes - Buffer.byteLength(prefix + suffix)) + suffix;
      assert.equal(Buffer.byteLength(request), maxHeaderBytes);
      client.write(request);
      assert.equal((await client.readResponse()).status, 200);
    }, { maxHeaderBytes });
  });

  it("rejects a request head one byte over the configured limit", async () => {
    const maxHeaderBytes = 80;
    await withClient(async (client) => {
      const prefix = "GET / HTTP/1.1\r\nHost: x\r\nX-Pad: ";
      const suffix = "\r\n\r\n";
      client.write(prefix + "a".repeat(maxHeaderBytes + 1 - Buffer.byteLength(prefix + suffix)) + suffix);
      assert.equal((await client.readResponse()).status, 431);
      await client.waitForClose();
    }, { maxHeaderBytes });
  });

  it("rejects unsupported expectations explicitly", async () => {
    await withClient(async (client) => {
      client.write("POST /echo HTTP/1.1\r\nHost: x\r\nExpect: 100-continue\r\nContent-Length: 1\r\n\r\n");
      assert.equal((await client.readResponse()).status, 417);
      await client.waitForClose();
    });
  });
});

