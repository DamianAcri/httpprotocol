import http from "node:http";

let peakRss = process.memoryUsage().rss;
const sampler = setInterval(() => {
  peakRss = Math.max(peakRss, process.memoryUsage().rss);
}, 25);
sampler.unref();

const server = http.createServer((request, response) => {
  const path = new URL(request.url ?? "/", "http://localhost").pathname;
  if (path === "/") {
    const body = Buffer.from("hello from HTTP/1.1 over TCP\n");
    response.writeHead(200, { "Content-Type": "text/plain; charset=utf-8", "Content-Length": body.length });
    response.end(body);
    return;
  }
  if (path === "/echo") {
    response.writeHead(200, { "Content-Type": "application/octet-stream" });
    request.pipe(response);
    return;
  }
  const bytes = /^\/bytes\/([0-9]+)$/.exec(path);
  if (bytes !== null) {
    const length = Number(bytes[1]);
    response.writeHead(200, { "Content-Type": "application/octet-stream", "Content-Length": length });
    response.end(Buffer.alloc(length, 0x78));
    return;
  }
  response.writeHead(404, { "Content-Length": 10 });
  response.end("not found\n");
});

server.listen(0, "127.0.0.1", () => {
  const address = server.address();
  process.send?.({ type: "ready", port: address.port });
});

process.on("message", (message) => {
  if (message?.type !== "shutdown") return;
  clearInterval(sampler);
  server.close(() => {
    process.send?.({ type: "stopped", peakRss });
    process.exit(0);
  });
});

