import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
import { spawn } from "node:child_process";
import { callApi, ApiRequestError } from "./api-client.mjs";
import { createEndpointStore } from "./endpoint-store.mjs";

const indexPath = fileURLToPath(
  new URL("../public/index.html", import.meta.url),
);
const pdfScriptPath = fileURLToPath(
  new URL("../scripts/generate-interface-pdf.py", import.meta.url),
);

function generatePdf(item) {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(process.env.PDF_PYTHON ?? "python", [pdfScriptPath], {
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
    });
    const output = [],
      errors = [];
    child.stdout.on("data", (chunk) => output.push(chunk));
    child.stderr.on("data", (chunk) => errors.push(chunk));
    child.on("error", reject);
    child.on("close", (code) =>
      code === 0
        ? resolvePromise(Buffer.concat(output))
        : reject(
            new Error(
              Buffer.concat(errors).toString("utf8") ||
                `PDF 생성 실패 (${code})`,
            ),
          ),
    );
    child.stdin.end(JSON.stringify(item));
  });
}

function sendJson(response, status, data) {
  response.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
  });
  response.end(JSON.stringify(data));
}

async function readJson(request) {
  let raw = "";
  for await (const chunk of request) {
    raw += chunk;
    // File inputs are transferred from the browser as base64 before this server
    // reconstructs multipart/form-data. Allow enough room for realistic HOX/body files.
    if (Buffer.byteLength(raw) > 10_000_000)
      throw new Error("요청 설정이 너무 큽니다. (최대 10MB)");
  }
  return raw ? JSON.parse(raw) : {};
}

async function readIncomingBody(request) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > 10_000_000)
      throw new Error("수신 요청이 너무 큽니다. (최대 10MB)");
    chunks.push(chunk);
  }
  const buffer = Buffer.concat(chunks);
  const contentType = String(
    request.headers["content-type"] ?? "",
  ).toLowerCase();
  const textLike =
    /json|xml|html|text|x-www-form-urlencoded|multipart\/form-data/.test(
      contentType,
    );
  const text = textLike ? buffer.toString("utf8") : undefined;
  let parsed;
  if (contentType.includes("json") && text)
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = undefined;
    }
  return {
    contentType,
    size,
    encoding: "base64",
    base64: buffer.toString("base64"),
    ...(text !== undefined ? { text } : {}),
    ...(parsed !== undefined ? { parsed } : {}),
  };
}

export function createInterfaceTestServer({
  dbPath = resolve("data/interface-test.db"),
} = {}) {
  const endpointStore = createEndpointStore(dbPath);
  const server = createServer(async (request, response) => {
    try {
      const url = new URL(request.url, "http://localhost");
      if (request.method === "GET" && url.pathname === "/") {
        const html = await readFile(indexPath);
        response.writeHead(200, {
          "content-type": "text/html; charset=utf-8",
          "cache-control": "no-store",
        });
        response.end(html);
        return;
      }
      const receiveMatch = url.pathname.match(/^\/receive\/(\d+)$/);
      if (receiveMatch) {
        const endpointId = Number(receiveMatch[1]);
        const endpoint = endpointStore.get(endpointId);
        if (!endpoint) {
          sendJson(response, 404, {
            ok: false,
            error: "수신 대상 인터페이스를 찾을 수 없습니다.",
          });
          return;
        }
        const startedAt = performance.now();
        const body = await readIncomingBody(request);
        const receivedRequest = {
          method: request.method,
          url: request.url,
          headers: request.headers,
          query: Object.fromEntries(url.searchParams.entries()),
          body,
        };
        const storedResponse = {
          ok: true,
          received: true,
          status: 200,
          interfaceId: endpointId,
          interfaceName: endpoint.name,
        };
        const durationMs =
          Math.round((performance.now() - startedAt) * 100) / 100;
        const historyId = endpointStore.addHistory(
          endpointId,
          receivedRequest,
          { ...storedResponse, durationMs },
          "inbound",
        );
        response.writeHead(200, {
          "content-type": "application/json; charset=utf-8",
          "cache-control": "no-store",
          "access-control-allow-origin": "*",
          "access-control-allow-methods": "GET,POST,PUT,PATCH,DELETE,OPTIONS",
          "access-control-allow-headers": "*",
        });
        response.end(JSON.stringify({ ...storedResponse, historyId }));
        return;
      }
      if (request.method === "POST" && url.pathname === "/api/request") {
        const requestData = await readJson(request);
        const endpointId =
          Number(requestData.endpointId) ||
          endpointStore.findByEndpoint(requestData.endpoint, requestData.method)
            ?.id ||
          null;
        try {
          const result = await callApi(requestData);
          if (endpointId)
            endpointStore.addHistory(endpointId, requestData, result);
          sendJson(response, 200, result);
        } catch (error) {
          const result = {
            ok: false,
            error: error.message,
            ...(error.response ? { response: error.response } : {}),
          };
          if (endpointId)
            endpointStore.addHistory(
              endpointId,
              requestData,
              error.response ?? result,
            );
          sendJson(
            response,
            error instanceof ApiRequestError && error.response ? 422 : 400,
            result,
          );
        }
        return;
      }
      if (request.method === "GET" && url.pathname === "/api/endpoints") {
        sendJson(response, 200, endpointStore.list());
        return;
      }
      if (request.method === "POST" && url.pathname === "/api/endpoints") {
        sendJson(response, 201, endpointStore.create(await readJson(request)));
        return;
      }
      const endpointMatch = url.pathname.match(/^\/api\/endpoints\/(\d+)$/);
      const pdfMatch = url.pathname.match(/^\/api\/endpoints\/(\d+)\/pdf$/);
      const historyListMatch = url.pathname.match(
        /^\/api\/endpoints\/(\d+)\/history$/,
      );
      const historyMatch = url.pathname.match(/^\/api\/history\/(\d+)$/);
      if (historyListMatch && request.method === "GET") {
        const endpointId = Number(historyListMatch[1]);
        if (!endpointStore.get(endpointId)) {
          sendJson(response, 404, {
            ok: false,
            error: "연동 URL을 찾을 수 없습니다.",
          });
          return;
        }
        sendJson(response, 200, endpointStore.listHistory(endpointId));
        return;
      }
      if (historyMatch && request.method === "GET") {
        const item = endpointStore.getHistory(Number(historyMatch[1]));
        sendJson(
          response,
          item ? 200 : 404,
          item ?? { ok: false, error: "요청 이력을 찾을 수 없습니다." },
        );
        return;
      }
      if (pdfMatch && request.method === "GET") {
        const item = endpointStore.get(Number(pdfMatch[1]));
        if (!item) {
          sendJson(response, 404, {
            ok: false,
            error: "연동 URL을 찾을 수 없습니다.",
          });
          return;
        }
        const pdf = await generatePdf(item);
        response.writeHead(200, {
          "content-type": "application/pdf",
          "content-disposition": `attachment; filename="interface-${item.id}.pdf"`,
          "content-length": pdf.length,
        });
        response.end(pdf);
        return;
      }
      if (endpointMatch && request.method === "GET") {
        const item = endpointStore.get(Number(endpointMatch[1]));
        sendJson(
          response,
          item ? 200 : 404,
          item ?? { ok: false, error: "연동 URL을 찾을 수 없습니다." },
        );
        return;
      }
      if (endpointMatch && request.method === "PUT") {
        const item = endpointStore.update(
          Number(endpointMatch[1]),
          await readJson(request),
        );
        sendJson(
          response,
          item ? 200 : 404,
          item ?? { ok: false, error: "연동 URL을 찾을 수 없습니다." },
        );
        return;
      }
      if (endpointMatch && request.method === "DELETE") {
        const removed = endpointStore.remove(Number(endpointMatch[1]));
        sendJson(
          response,
          removed ? 200 : 404,
          removed
            ? { ok: true }
            : { ok: false, error: "연동 URL을 찾을 수 없습니다." },
        );
        return;
      }
      sendJson(response, 404, {
        ok: false,
        error: "요청한 경로를 찾을 수 없습니다.",
      });
    } catch (error) {
      sendJson(response, 400, { ok: false, error: error.message });
    }
  });
  server.on("close", () => endpointStore.close());
  return server;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const port = Number(process.env.PORT ?? 4300);
  createInterfaceTestServer().listen(port, "0.0.0.0", () => {
    console.log(`API 연동 테스트 UI: http://127.0.0.1:${port}`);
  });
}
