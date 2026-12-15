# HTTP/1.1 over TCP

[![CI](https://github.com/DamianAcri/http11-tcp-server/actions/workflows/ci.yml/badge.svg)](https://github.com/DamianAcri/http11-tcp-server/actions/workflows/ci.yml)

A TypeScript HTTP/1.1 origin server built directly on TCP sockets with `node:net`.
It finds message boundaries across socket reads, streams fixed-length and chunked bodies, and
preserves response order when several requests share a connection.

## Try it

Start the server from the repository root with Node.js 20 or newer.

```sh
npm ci
npm run build
npm start
```

In a second terminal, send five bytes to the echo route. In Windows PowerShell, use `curl.exe` for this command.

```sh
curl -i --data-binary "hello" http://127.0.0.1:8080/echo
```

```http
HTTP/1.1 200 OK
Server: http11-tcp-server
Content-Type: application/octet-stream
Content-Length: 5

hello
```

The response writer reads from the request body as it sends each piece back.
Set `HOST` and `PORT` to change the listener. Run `npm test` to build and run the suite.

## Inside the implementation

- **Where does a request end?** The parser must handle the same bytes across different socket reads. One test splits a request at every possible byte boundary and checks the response for each split. [Fragmentation tests](tests/integration/fragmentation.test.ts)
- **Which bytes belong to the next request?** Before routing, the server selects one body reader. That reader consumes exactly the declared length or reads through the final chunk and trailers before the connection is reused. [Framing decision](docs/decisions/0003-reject-ambiguous-framing.md)
- **Where did CPU time go?** A profile of pipelined GETs showed the server allocating temporary collections to inspect a header those requests did not carry. A single pass through the fields removed those allocations. The benchmark compares the resulting server with `node:http` on four loopback workloads. [Profiles and benchmark results](docs/BENCHMARKING.md)

## Scope

The server handles fixed-length and chunked bodies, persistent connections, ordered pipelining and write backpressure. TLS termination, HTTP/2, HTTP/3 and proxying are outside the scope of this implementation. The architecture guide lists supported request forms, limits and deliberate protocol choices. [Architecture and protocol support](docs/ARCHITECTURE.md) · [Testing](docs/TESTING.md) · [Framing and resource policy](docs/SECURITY.md)
