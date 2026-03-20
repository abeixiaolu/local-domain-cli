import http from "node:http";
import https from "node:https";
import net from "node:net";
import tls from "node:tls";
import { listMappings } from "./config.js";

function getHostHeader(headers) {
  return String(headers.host || "").split(":")[0].trim().toLowerCase();
}

async function resolveTarget(headers) {
  const host = getHostHeader(headers);

  if (!host) {
    return { host, target: null };
  }

  const mappings = await listMappings();
  const match = mappings.find((entry) => entry.domain === host);

  return {
    host,
    target: match ? match.target : null
  };
}

function writeNotFound(res, host) {
  res.statusCode = 404;
  res.setHeader("content-type", "text/plain; charset=utf-8");
  res.end(
    host
      ? `No mapping found for ${host}.\n`
      : "Missing Host header. Request cannot be routed.\n"
  );
}

function getTargetClient(target) {
  return target.protocol === "https:" ? https : http;
}

function appendForwardedHeaders(headers, req) {
  const nextHeaders = { ...headers };
  const remoteAddress = req.socket.remoteAddress;

  nextHeaders.host = headers.host;
  nextHeaders["x-forwarded-host"] = String(req.headers.host || "");
  nextHeaders["x-forwarded-proto"] = req.socket.encrypted ? "https" : "http";

  if (remoteAddress) {
    const existing = req.headers["x-forwarded-for"];
    nextHeaders["x-forwarded-for"] = existing
      ? `${existing}, ${remoteAddress}`
      : remoteAddress;
  }

  return nextHeaders;
}

function buildRequestHeaders(req, target) {
  return appendForwardedHeaders(
    {
      ...req.headers,
      host: target.host
    },
    req
  );
}

function buildUpgradeHeaders(req, target) {
  const lines = [];
  const forwarded = appendForwardedHeaders(
    {
      ...req.headers,
      host: target.host
    },
    req
  );

  for (const [name, value] of Object.entries(forwarded)) {
    if (value === undefined) {
      continue;
    }

    if (Array.isArray(value)) {
      for (const item of value) {
        lines.push(`${name}: ${item}`);
      }

      continue;
    }

    lines.push(`${name}: ${value}`);
  }

  return lines.join("\r\n");
}

function proxyHttpRequest(req, res, target) {
  const client = getTargetClient(target);
  const upstreamReq = client.request(
    {
      protocol: target.protocol,
      hostname: target.hostname,
      port: target.port,
      method: req.method,
      path: req.url,
      headers: buildRequestHeaders(req, target)
    },
    (upstreamRes) => {
      res.writeHead(upstreamRes.statusCode || 502, upstreamRes.headers);
      upstreamRes.pipe(res);
    }
  );

  upstreamReq.on("error", (error) => {
    if (res.headersSent) {
      res.destroy(error);
      return;
    }

    res.statusCode = 502;
    res.setHeader("content-type", "text/plain; charset=utf-8");
    res.end(`Proxy error: ${error.message}\n`);
  });

  req.pipe(upstreamReq);
}

function createUpstreamSocket(target, callback) {
  const port = Number.parseInt(target.port, 10);

  if (target.protocol === "https:") {
    return tls.connect(
      {
        host: target.hostname,
        port,
        servername: target.hostname
      },
      callback
    );
  }

  return net.connect(
    {
      host: target.hostname,
      port
    },
    callback
  );
}

function proxyUpgrade(req, socket, head, target) {
  const upstreamSocket = createUpstreamSocket(target, () => {
    upstreamSocket.write(
      `${req.method} ${req.url} HTTP/${req.httpVersion}\r\n` +
        `${buildUpgradeHeaders(req, target)}\r\n\r\n`
    );

    if (head?.length) {
      upstreamSocket.write(head);
    }

    socket.pipe(upstreamSocket);
    upstreamSocket.pipe(socket);
  });

  upstreamSocket.on("error", (error) => {
    socket.write(
      "HTTP/1.1 502 Bad Gateway\r\n" +
        "Content-Type: text/plain; charset=utf-8\r\n" +
        "Connection: close\r\n" +
        "\r\n" +
        `Proxy error: ${error.message}\n`
    );
    socket.destroy();
  });
}

export async function serveMappings({ port = 80, host = "127.0.0.1" } = {}) {
  const server = http.createServer((req, res) => {
    void (async () => {
      const { host: requestHost, target } = await resolveTarget(req.headers);

      if (!target) {
        writeNotFound(res, requestHost);
        return;
      }

      proxyHttpRequest(req, res, new URL(target));
    })().catch((error) => {
      res.statusCode = 500;
      res.setHeader("content-type", "text/plain; charset=utf-8");
      res.end(`Internal error: ${error.message}\n`);
    });
  });

  server.on("upgrade", (req, socket, head) => {
    void (async () => {
      const { host: requestHost, target } = await resolveTarget(req.headers);

      if (!target) {
        socket.write(
          "HTTP/1.1 404 Not Found\r\n" +
            "Content-Type: text/plain; charset=utf-8\r\n" +
            "Connection: close\r\n" +
            "\r\n" +
            (requestHost
              ? `No mapping found for ${requestHost}.\n`
              : "Missing Host header. Request cannot be routed.\n")
        );
        socket.destroy();
        return;
      }

      proxyUpgrade(req, socket, head, new URL(target));
    })().catch((error) => {
      socket.write(
        "HTTP/1.1 500 Internal Server Error\r\n" +
          "Content-Type: text/plain; charset=utf-8\r\n" +
          "Connection: close\r\n" +
          "\r\n" +
          `Internal error: ${error.message}\n`
      );
      socket.destroy();
    });
  });

  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, host, resolve);
  });

  return {
    close: () =>
      new Promise((resolveClose, rejectClose) => {
        server.close((error) => {
          if (error) {
            rejectClose(error);
            return;
          }

          resolveClose();
        });
      })
  };
}
