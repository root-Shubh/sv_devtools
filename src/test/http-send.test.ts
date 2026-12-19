import { test } from "node:test";
import * as assert from "node:assert/strict";
import * as http from "node:http";
import * as zlib from "node:zlib";
import { AddressInfo } from "node:net";
import { SendError, sendRequest } from "../http/send";
import { PreparedRequest } from "../http/types";
import { buildResponseView } from "../http/response";

// All requests go to a local server on an OS-assigned port: no internet, no fixed ports.

type Handler = (req: http.IncomingMessage, res: http.ServerResponse, body: Buffer) => void;

async function withServer<T>(handler: Handler, fn: (base: string) => Promise<T>): Promise<T> {
  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => handler(req, res, Buffer.concat(chunks)));
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const { port } = server.address() as AddressInfo;
  try {
    return await fn(`http://127.0.0.1:${port}`);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((r) => server.close(() => r()));
  }
}

const req = (url: string, over: Partial<PreparedRequest> = {}): PreparedRequest => ({
  method: "GET",
  url,
  headers: [],
  body: { type: "none" },
  options: { timeoutMs: 5000, followRedirects: true, insecureTls: false },
  ...over
});

test("GET returns status, headers, body and timings", async () => {
  await withServer(
    (_q, res) => {
      res.writeHead(200, {
        "Content-Type": "text/plain",
        "X-Test": "1",
        "Set-Cookie": ["a=1; Path=/; HttpOnly", "b=2; Secure"]
      });
      res.end("hello");
    },
    async (base) => {
      const r = await sendRequest(req(base + "/x"), { readFile: () => Buffer.alloc(0) });
      assert.equal(r.status, 200);
      assert.equal(r.body.toString(), "hello");
      assert.equal(r.truncated, false);
      assert.ok(r.headers.some(([k, v]) => k.toLowerCase() === "x-test" && v === "1"));
      assert.ok(r.timings.ttfb >= 0 && r.timings.download >= 0 && r.timings.total >= r.timings.ttfb);
      assert.equal(r.timings.dns, undefined); // IP literal: no lookup
      const view = buildResponseView(r);
      assert.equal(view.family, "2xx");
      assert.deepEqual(
        view.cookies.map((c) => [c.name, c.httpOnly, c.secure]),
        [
          ["a", true, false],
          ["b", false, true]
        ]
      );
      assert.equal(view.body.kind, "text");
    }
  );
});

test("the response body is capped and marked truncated", async () => {
  await withServer(
    (_q, res) => {
      res.writeHead(200, { "Content-Type": "application/octet-stream", "Content-Length": "200000" });
      res.end(Buffer.alloc(200_000, 65));
    },
    async (base) => {
      const r = await sendRequest(req(base), { maxBodyBytes: 1000 });
      assert.equal(r.truncated, true);
      assert.equal(r.body.length, 1000);
      assert.equal(r.declaredLength, 200_000);
    }
  );
});

test("a compressed response is decoded, and the cap applies after decompression", async () => {
  const big = zlib.gzipSync(Buffer.alloc(5_000_000, 48));
  await withServer(
    (_q, res) => {
      res.writeHead(200, { "Content-Encoding": "gzip", "Content-Type": "text/plain" });
      res.end(big);
    },
    async (base) => {
      const r = await sendRequest(req(base), { maxBodyBytes: 4096 });
      assert.equal(r.truncated, true);
      assert.equal(r.body.length, 4096);
    }
  );
  await withServer(
    (_q, res) => {
      res.writeHead(200, { "Content-Encoding": "br", "Content-Type": "application/json" });
      res.end(zlib.brotliCompressSync(Buffer.from('{"a":[1,2,3]}')));
    },
    async (base) => {
      const r = await sendRequest(req(base));
      assert.equal(r.body.toString(), '{"a":[1,2,3]}');
      const view = buildResponseView(r);
      assert.equal(view.body.kind, "json");
    }
  );
});

test("a slow server hits the timeout", async () => {
  await withServer(
    () => {
      /* never answers */
    },
    async (base) => {
      const started = Date.now();
      await assert.rejects(
        sendRequest(req(base, { options: { timeoutMs: 150, followRedirects: true, insecureTls: false } })),
        (e: unknown) => e instanceof SendError && e.code === "timeout"
      );
      assert.ok(Date.now() - started < 3000);
    }
  );
});

test("cancel aborts a pending request", async () => {
  await withServer(
    () => {
      /* never answers */
    },
    async (base) => {
      const controller = new AbortController();
      setTimeout(() => controller.abort(), 50);
      await assert.rejects(
        sendRequest(req(base), { signal: controller.signal }),
        (e: unknown) => e instanceof SendError && e.code === "aborted"
      );
    }
  );
});

test("redirects are followed, or reported when following is off", async () => {
  await withServer(
    (q, res) => {
      if (q.url === "/a") {
        res.writeHead(302, { Location: "/b" });
        res.end();
      } else res.end("final");
    },
    async (base) => {
      const followed = await sendRequest(req(base + "/a"));
      assert.equal(followed.status, 200);
      assert.equal(followed.body.toString(), "final");
      assert.equal(followed.redirects.length, 1);
      assert.equal(followed.finalUrl, base + "/b");
      const kept = await sendRequest(
        req(base + "/a", { options: { timeoutMs: 5000, followRedirects: false, insecureTls: false } })
      );
      assert.equal(kept.status, 302);
      assert.equal(kept.redirects.length, 0);
    }
  );
});

test("a redirect loop stops", async () => {
  await withServer(
    (_q, res) => {
      res.writeHead(302, { Location: "/again" });
      res.end();
    },
    async (base) => {
      await assert.rejects(
        sendRequest(req(base), { maxRedirects: 3 }),
        (e: unknown) => e instanceof SendError && e.code === "redirects"
      );
    }
  );
});

test("credentials are not forwarded to another origin on redirect", async () => {
  await withServer(
    (q, res) => {
      res.end(
        JSON.stringify({
          auth: q.headers.authorization ?? null,
          key: q.headers["x-api-key"] ?? null,
          trace: q.headers["x-trace"] ?? null
        })
      );
    },
    async (target) => {
      await withServer(
        (_q, res) => {
          res.writeHead(307, { Location: target + "/echo" });
          res.end();
        },
        async (origin) => {
          const r = await sendRequest(
            req(origin, {
              headers: [
                ["Authorization", "Bearer secret"],
                ["X-API-Key", "k"],
                ["X-Trace", "t1"]
              ]
            })
          );
          assert.deepEqual(JSON.parse(r.body.toString()), { auth: null, key: null, trace: "t1" });
        }
      );
    }
  );
});

test("303 turns a POST into a GET without the body", async () => {
  await withServer(
    (q, res, body) => {
      if (q.url === "/post") {
        res.writeHead(303, { Location: "/done" });
        res.end();
      } else res.end(`${q.method}:${body.length}`);
    },
    async (base) => {
      const r = await sendRequest(req(base + "/post", { method: "POST", body: { type: "text", text: "abc" } }));
      assert.equal(r.body.toString(), "GET:0");
    }
  );
});

test("request bodies: text, form and multipart", async () => {
  await withServer(
    (q, res, body) => {
      res.setHeader("Content-Type", "application/json");
      res.end(
        JSON.stringify({
          ct: q.headers["content-type"],
          len: q.headers["content-length"],
          body: body.toString("latin1")
        })
      );
    },
    async (base) => {
      const text = JSON.parse(
        (
          await sendRequest(
            req(base, {
              method: "POST",
              headers: [["Content-Type", "application/json"]],
              body: { type: "text", text: '{"a":1}' }
            })
          )
        ).body.toString()
      );
      assert.equal(text.body, '{"a":1}');
      assert.equal(text.len, "7");
      const form = JSON.parse(
        (
          await sendRequest(req(base, { method: "POST", body: { type: "form", fields: [["a b", "c&d"]] } }))
        ).body.toString()
      );
      assert.equal(form.body, "a+b=c%26d");
      const multi = JSON.parse(
        (
          await sendRequest(
            req(base, {
              method: "POST",
              body: {
                type: "multipart",
                fields: [
                  { name: "t", value: "v", isFile: false },
                  { name: "f", value: "/x/file.txt", isFile: true }
                ]
              }
            }),
            { readFile: () => Buffer.from("FILEDATA") }
          )
        ).body.toString()
      );
      assert.match(multi.ct, /^multipart\/form-data; boundary=/);
      assert.match(multi.body, /name="t"\r\n\r\nv/);
      assert.match(multi.body, /name="f"; filename="file.txt"/);
      assert.match(multi.body, /FILEDATA/);
    }
  );
});

test("requests to metadata addresses are refused before any connection", async () => {
  await assert.rejects(
    sendRequest(req("http://169.254.169.254/latest/meta-data/")),
    (e: unknown) => e instanceof SendError && e.code === "blocked" && /169\.254\.169\.254/.test(e.message)
  );
});

test("a redirect into a metadata address is refused", async () => {
  await withServer(
    (_q, res) => {
      res.writeHead(302, { Location: "http://169.254.169.254/latest/meta-data/" });
      res.end();
    },
    async (base) => {
      await assert.rejects(sendRequest(req(base)), (e: unknown) => e instanceof SendError && e.code === "blocked");
    }
  );
});

test("a refused connection gives a readable error", async () => {
  const closed = await withServer(
    () => undefined,
    async (base) => base
  );
  await assert.rejects(
    sendRequest(req(closed)),
    (e: unknown) => e instanceof SendError && e.code === "network" && /refused/i.test(e.message)
  );
});

test("an unreadable body file is reported, not thrown raw", async () => {
  await assert.rejects(
    sendRequest(req("http://127.0.0.1:9/", { method: "POST", body: { type: "file", path: "/nope" } }), {
      readFile: () => {
        throw new Error("ENOENT");
      }
    }),
    (e: unknown) => e instanceof SendError && e.code === "invalid"
  );
});
