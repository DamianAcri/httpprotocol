# Testing strategy

The suite has three layers:

1. Pure unit tests for the byte queue, request parser and framing decision.
2. Incremental state-machine tests for chunked decoding and deterministic tests
   for write backpressure.
3. Raw `net.Socket` integration tests against a real ephemeral server.

The integration layer does not claim to force TCP packets. It deliberately
fragments application writes and proves the parser is independent of receive
buffer boundaries, consistent with TCP's ordered byte-stream abstraction in
[RFC 9293 Section 2.2](https://www.rfc-editor.org/rfc/rfc9293#section-2.2).

## Covered cases

- Basic GET, HEAD, OPTIONS, 404 and fixed-length echo.
- Absolute-form targets and HTTP/1.0 connection behaviour.
- Request split at every byte and a full request/body written byte-by-byte.
- Header delimiter, field, chunk-size, CR/LF and chunk-data boundaries.
- Bytes from a body and the following pipelined request in one TCP write.
- Two and ten requests sent without waiting for responses; order is asserted.
- Identical, conflicting, malformed, overflowing and oversized Content-Length.
- Transfer-Encoding conflicts, ordering and unsupported codings.
- Chunk extensions, trailers, malformed sizes and incomplete bodies.
- Exact resource-limit boundaries and one-byte-over failures.
- Total header/request deadlines, trickle input and idle keep-alive closure.
- `write() === false`, `drain`, premature close and a paused real client.

Run everything with `npm test`; CI repeats typecheck, tests and build on Node 22
and Node 24.

