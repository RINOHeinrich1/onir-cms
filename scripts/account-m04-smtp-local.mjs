// Test-only SMTP sink. Loopback only, no forwarding, no files, no secret logs.

import http from "node:http";
import net from "node:net";

const SMTP_PORT = Number(process.env.ONIR_ACCOUNT_M04_SMTP_PORT ?? 51025);
const HTTP_PORT = Number(process.env.ONIR_ACCOUNT_M04_SMTP_HTTP_PORT ?? 51026);
if (
  !Number.isInteger(SMTP_PORT) ||
  !Number.isInteger(HTTP_PORT) ||
  SMTP_PORT < 1024 ||
  HTTP_PORT < 1024 ||
  SMTP_PORT === HTTP_PORT
)
  throw new Error("Ports locaux invalides");
let reject = false,
  sequence = 0;
const messages = [];
const smtp = net.createServer((socket) => {
  let pending = "",
    data = false,
    recipient = "",
    lines = [];
  const send = (text) => socket.write(`${text}\r\n`);
  socket.setTimeout(20000, () => socket.destroy());
  socket.on("error", () => {});
  send("220 localhost ONIR M04 local sink");
  socket.on("data", (chunk) => {
    pending += chunk.toString("utf8");
    if (pending.length > 128_000) {
      socket.destroy();
      return;
    }
    for (;;) {
      const i = pending.indexOf("\n");
      if (i < 0) break;
      const line = pending.slice(0, i).replace(/\r$/, "");
      pending = pending.slice(i + 1);
      if (data) {
        if (line !== ".") {
          lines.push(line.startsWith("..") ? line.slice(1) : line);
          if (lines.length > 10000) {
            socket.destroy();
            return;
          }
          continue;
        }
        data = false;
        if (reject) {
          send("451 local test failure");
          continue;
        }
        const raw = lines
          .join("\n")
          .replace(/=\n/g, "")
          .replace(/=([0-9a-f]{2})/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
        const encoded = lines.join("\n");
        const decodedParts = [
          ...encoded.matchAll(
            /Content-Transfer-Encoding:\s*base64[^\n]*\n(?:[^\n]+\n)*?\n([a-z0-9+/=\n]+)(?=\n--|$)/gi,
          ),
        ].map((match) => Buffer.from(match[1].replace(/\s/g, ""), "base64").toString("utf8"));
        const code =
          [raw, ...decodedParts]
            .map((part) => part.match(/est\s*:\s*(\d{6})\b/)?.[1])
            .find(Boolean) ?? null;
        messages.push({ sequence: ++sequence, recipient, code });
        if (messages.length > 200) messages.shift();
        send("250 queued locally");
        continue;
      }
      if (/^(EHLO|HELO) /i.test(line)) send("250 localhost");
      else if (/^MAIL FROM:/i.test(line)) {
        recipient = "";
        send("250 OK");
      } else if (/^RCPT TO:/i.test(line)) {
        recipient = line.match(/<([^>]+)>/)?.[1]?.toLowerCase() ?? "";
        send("250 OK");
      } else if (/^DATA$/i.test(line)) {
        if (reject) send("451 local test failure");
        else {
          lines = [];
          data = true;
          send("354 end with dot");
        }
      } else if (/^QUIT$/i.test(line)) {
        send("221 bye");
        socket.end();
      } else if (/^(RSET|NOOP)$/i.test(line)) {
        send("250 OK");
      } else send("502 not supported");
    }
  });
});
const control = http.createServer((req, res) => {
  res.setHeader("Content-Type", "application/json");
  res.setHeader("Cache-Control", "no-store");
  const url = new URL(req.url ?? "/", "http://127.0.0.1");
  if (
    req.method === "POST" &&
    url.pathname === "/mode" &&
    ["accept", "reject"].includes(url.searchParams.get("mode"))
  ) {
    reject = url.searchParams.get("mode") === "reject";
    res.end(JSON.stringify({ ok: true }));
    return;
  }
  if (req.method === "GET" && url.pathname === "/health") {
    res.end(JSON.stringify({ ok: true, reject }));
    return;
  }
  if (req.method === "GET" && url.pathname === "/latest") {
    const recipient = url.searchParams.get("to")?.toLowerCase();
    const item = messages.findLast((m) => m.recipient === recipient);
    if (!item) {
      res.statusCode = 404;
      res.end("{}");
      return;
    }
    res.end(JSON.stringify(item));
    return;
  }
  res.statusCode = 404;
  res.end("{}");
});
smtp.listen(SMTP_PORT, "127.0.0.1", () => console.log("M04 SMTP local prêt"));
control.listen(HTTP_PORT, "127.0.0.1", () => console.log("M04 contrôle local prêt"));
for (const signal of ["SIGINT", "SIGTERM"])
  process.on(signal, () => {
    smtp.close();
    control.close();
    process.exit(0);
  });
