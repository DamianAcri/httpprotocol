# HTTP/1.1 over TCP

[![CI](https://github.com/DamianAcri/http11-tcp-server/actions/workflows/ci.yml/badge.svg)](https://github.com/DamianAcri/http11-tcp-server/actions/workflows/ci.yml)

I built an HTTP/1.1 server in TypeScript using TCP sockets (`node:net`).
I wanted to see how a server figures out where one request ends and the
next one starts. One read from a socket might contain half a header or
several requests at once.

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

## What happens when a request arrives in pieces?

HTTP uses two bytes, `\r\n`, to end a line. The reader used to get this wrong
when a line was exactly at its size limit. With a four-byte limit, the reader accepted
`abcd\r\n` in one go but rejected `abcd\r` followed by `\n`. It counted the
first byte of the line ending as part of the text.

The [reader](src/connection.ts) now waits for the next byte in that case.
The [unit tests](tests/unit/connection.test.ts) feed it the same bytes split
at every position. The [integration tests](tests/integration/fragmentation.test.ts)
send requests over real TCP connections, where the OS can combine writes.

Once the server has read the headers, it [chooses how to read the body](src/framing.ts).
For example, the echo request above has a `Content-Length` of five. Any bytes
after `hello` stay in the queue for the next request.

## How fast is it?

I compared the server with `node:http` on the same machine. In the 1 KiB echo
test with ten connections, mine handled a median of 3,924 requests per
second and Node handled 4,115. The gap was larger for GET requests, especially when
clients sent several requests before waiting for a response.

[Measurements and CPU profiles](docs/BENCHMARKING.md) · [Run the tests](docs/TESTING.md)

## Scope

The server streams fixed-length and chunked bodies, sends responses in
request order and pauses writes when a client falls behind. It serves
HTTP directly over TCP. It doesn't handle TLS, HTTP/2, HTTP/3 or proxying.

[Architecture and limits](docs/ARCHITECTURE.md) · [Request parsing rules](docs/SECURITY.md)
