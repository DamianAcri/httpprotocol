import * as assert from "node:assert/strict";
import { describe, it } from "node:test";
import { fieldValue, getFields, parseRequestHead } from "../../src/parser";
import { expectHttpError } from "../helpers";

const wire = (value: string): Buffer => Buffer.from(value, "latin1");

describe("request-head parser", () => {
  it("parses a basic HTTP/1.1 request as octets", () => {
    const head = parseRequestHead(wire("GET /x?q=1 HTTP/1.1\r\nHost: example\r\nX-Test: yes\r\n\r\n"));
    assert.equal(head.method, "GET");
    assert.equal(head.target.toString("latin1"), "/x?q=1");
    assert.equal(head.version, "HTTP/1.1");
    assert.equal(fieldValue(getFields(head, "x-test")[0]!), "yes");
  });

  it("preserves repeated fields", () => {
    const head = parseRequestHead(wire("GET / HTTP/1.1\r\nHost: x\r\nX-A: one\r\nX-A: two\r\n\r\n"));
    assert.deepEqual(getFields(head, "x-a").map(fieldValue), ["one", "two"]);
  });

  it("trims only optional whitespace around values", () => {
    const head = parseRequestHead(wire("GET / HTTP/1.1\r\nHost:\t x \t\r\n\r\n"));
    assert.equal(fieldValue(getFields(head, "host")[0]!), "x");
  });

  it("accepts HTTP/1.0 without Host", () => {
    assert.equal(parseRequestHead(wire("GET / HTTP/1.0\r\n\r\n")).version, "HTTP/1.0");
  });

  it("rejects a missing HTTP/1.1 Host", () => {
    expectHttpError(400, () => parseRequestHead(wire("GET / HTTP/1.1\r\n\r\n")));
  });

  it("rejects duplicate Host fields", () => {
    expectHttpError(400, () => parseRequestHead(wire("GET / HTTP/1.1\r\nHost: a\r\nHost: b\r\n\r\n")));
  });

  for (const malformed of [
    "GET  / HTTP/1.1",
    "GET /  HTTP/1.1",
    " GET / HTTP/1.1",
    "GET / HTTP/1.1 ",
    "GET\t/ HTTP/1.1",
  ]) {
    it(`rejects malformed request-line whitespace: ${JSON.stringify(malformed)}`, () => {
      expectHttpError(400, () => parseRequestHead(wire(`${malformed}\r\nHost: x\r\n\r\n`)));
    });
  }

  it("rejects an invalid method token", () => {
    expectHttpError(400, () => parseRequestHead(wire("G@T / HTTP/1.1\r\nHost: x\r\n\r\n")));
  });

  it("rejects control bytes in the request target", () => {
    expectHttpError(400, () => parseRequestHead(wire("GET /\u0001 HTTP/1.1\r\nHost: x\r\n\r\n")));
  });

  it("rejects unsupported HTTP versions", () => {
    expectHttpError(505, () => parseRequestHead(wire("GET / HTTP/2.0\r\nHost: x\r\n\r\n")));
  });

  it("rejects a field without a colon", () => {
    expectHttpError(400, () => parseRequestHead(wire("GET / HTTP/1.1\r\nHost x\r\n\r\n")));
  });

  it("rejects whitespace before the field-name colon", () => {
    expectHttpError(400, () => parseRequestHead(wire("GET / HTTP/1.1\r\nHost : x\r\n\r\n")));
  });

  it("rejects obsolete folded fields", () => {
    expectHttpError(400, () => parseRequestHead(wire("GET / HTTP/1.1\r\nHost: x\r\n continuation\r\n\r\n")));
  });

  it("rejects whitespace between the request line and fields", () => {
    expectHttpError(400, () => parseRequestHead(wire("GET / HTTP/1.1\r\n \r\nHost: x\r\n\r\n")));
  });

  it("rejects control bytes in field values", () => {
    expectHttpError(400, () => parseRequestHead(wire("GET / HTTP/1.1\r\nHost: x\r\nX: a\u0001b\r\n\r\n")));
  });

  it("retains obs-text bytes without Unicode decoding", () => {
    const head = parseRequestHead(Buffer.concat([
      wire("GET / HTTP/1.1\r\nHost: x\r\nX-Raw: "),
      Buffer.from([0x80, 0xff]),
      wire("\r\n\r\n"),
    ]));
    assert.deepEqual(getFields(head, "x-raw")[0]!.value, Buffer.from([0x80, 0xff]));
  });
});
