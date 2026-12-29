# Testing strategy

The suite exercises the server at three levels.

1. Unit tests for the byte queue, request parser, framing decision and header deadline.
2. Incremental state-machine tests for chunked decoding and deterministic tests
   for write backpressure.
3. Raw `net.Socket` integration tests against a real ephemeral server.

The integration tests split application writes at chosen byte offsets. TCP can
combine or split those writes on receipt. The tests check that each write pattern
produces the same HTTP response. [RFC 9293 Section 2.2](https://www.rfc-editor.org/rfc/rfc9293#section-2.2)

The [connection tests](../tests/unit/connection.test.ts) control the bytes
the reader receives on each read. They split a line at its exact length limit
between CR and LF, check that the next line is still readable and exercise
every split of a request head followed by a body.

## Covered cases

- Basic GET, HEAD, OPTIONS, 404 and fixed-length echo.
- Absolute-form targets and HTTP/1.0 connection behaviour.
- Request split at every byte and a full request/body written byte-by-byte.
- Header delimiter, field, chunk-size, CR/LF and chunk-data boundaries.
- Bytes from a body and the following pipelined request in one TCP write.
- Response order for two and ten requests sent before reading any responses.
- Identical, conflicting, malformed, overflowing and oversized Content-Length.
- Transfer-Encoding conflicts, ordering and unsupported codings.
- Chunk extensions, trailers, malformed sizes and incomplete bodies.
- Exact resource-limit boundaries and one-byte-over failures.
- Expired header budget on a fragmented read, stalled request bodies, idle
  keep-alive closure and a separate 408 on the second request.
- `write() === false`, `drain`, premature close and a paused real client.

The [deadline test](../tests/unit/deadline.test.ts) advances a controlled clock
to the header deadline as a fragment arrives. It checks that the reader reports
408 before requesting another fragment. The [socket tests](../tests/integration/timeouts.test.ts)
check the response and closure using real timers.

Run `npm test` to compile the project and execute the compiled suite.
CI runs the type checker and suite on Node 20, 22 and 24 on Windows and Linux.

