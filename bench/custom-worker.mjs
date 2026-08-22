import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { createHttp11Server } = require("../dist/src/server.js");

let peakRss = process.memoryUsage().rss;
const sampler = setInterval(() => {
  peakRss = Math.max(peakRss, process.memoryUsage().rss);
}, 25);
sampler.unref();

const server = createHttp11Server();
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

