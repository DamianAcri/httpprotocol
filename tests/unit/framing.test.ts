import * as assert from "node:assert/strict";
import { describe, it } from "node:test";
import { determineRequestFraming } from "../../src/framing";
import { parseRequestHead } from "../../src/parser";
import { DEFAULT_LIMITS } from "../../src/server";
import { expectHttpError } from "../helpers";

function framing(fields = "", version = "HTTP/1.1") {
  const head = parseRequestHead(Buffer.from(`POST / HTTP/1.1\r\nHost: x\r\n${fields}\r\n`, "ascii"));
  if (version === "HTTP/1.0") {
    return determineRequestFraming({ ...head, version: "HTTP/1.0" }, DEFAULT_LIMITS);
  }
  return determineRequestFraming(head, DEFAULT_LIMITS);
}

describe("request framing", () => {
  it("selects no body when framing fields are absent", () => {
    assert.deepEqual(framing(), { kind: "none" });
  });

  it("selects a fixed-length body", () => {
    assert.deepEqual(framing("Content-Length: 5\r\n"), { kind: "content-length", length: 5 });
  });

  it("normalizes repeated identical Content-Length fields", () => {
    assert.deepEqual(framing("Content-Length: 5\r\nContent-Length: 5\r\n"), { kind: "content-length", length: 5 });
  });

  it("normalizes an identical comma-list Content-Length", () => {
    assert.deepEqual(framing("Content-Length: 5, 5\r\n"), { kind: "content-length", length: 5 });
  });

  it("rejects conflicting Content-Length values", () => {
    expectHttpError(400, () => framing("Content-Length: 5\r\nContent-Length: 6\r\n"));
  });

  for (const invalid of ["", "+5", "-1", "5x", "5,,5", "1.0"]) {
    it(`rejects invalid Content-Length ${JSON.stringify(invalid)}`, () => {
      expectHttpError(400, () => framing(`Content-Length: ${invalid}\r\n`));
    });
  }

  it("rejects Content-Length outside the safe integer range", () => {
    expectHttpError(400, () => framing("Content-Length: 9007199254740992\r\n"));
  });

  it("does not treat non-OWS bytes as Content-Length whitespace", () => {
    expectHttpError(400, () => framing("Content-Length: \u00a05\r\n"));
  });

  it("rejects Content-Length over the configured body limit", () => {
    expectHttpError(413, () => framing(`Content-Length: ${DEFAULT_LIMITS.maxBodyBytes + 1}\r\n`));
  });

  it("selects chunked framing case-insensitively", () => {
    assert.deepEqual(framing("Transfer-Encoding: Chunked\r\n"), { kind: "chunked" });
  });

  it("rejects Transfer-Encoding together with Content-Length", () => {
    expectHttpError(400, () => framing("Transfer-Encoding: chunked\r\nContent-Length: 5\r\n"));
  });

  it("rejects transfer coding sequences not ending in chunked", () => {
    expectHttpError(400, () => framing("Transfer-Encoding: chunked, gzip\r\n"));
  });

  it("returns 501 for an unsupported coding before chunked", () => {
    expectHttpError(501, () => framing("Transfer-Encoding: gzip, chunked\r\n"));
  });

  it("rejects duplicate chunked codings", () => {
    expectHttpError(400, () => framing("Transfer-Encoding: chunked, chunked\r\n"));
  });

  it("rejects Transfer-Encoding on HTTP/1.0", () => {
    expectHttpError(400, () => framing("Transfer-Encoding: chunked\r\n", "HTTP/1.0"));
  });
});
