import { request as http } from "node:http";
import { request as https } from "node:https";
import { pinnedRequestOptions, type PublicAddress } from "./public-page";

export interface BrowserHttpResponse {
  status: number;
  headers: Record<string, string>;
  body: Buffer;
}

export function readBrowserResponse(
  url: URL, address: PublicAddress, signal: AbortSignal, method: "GET" | "HEAD", bytesLimit: number,
): Promise<BrowserHttpResponse> {
  return new Promise((resolve, reject) => {
    const send = url.protocol === "https:" ? https : http;
    const outgoing = send({
      ...pinnedRequestOptions(url, address, signal, method),
      headers: {
        Host: url.host, Accept: "*/*", "Accept-Encoding": "identity", "User-Agent": "PreReleaseSiteAuditor/1.0",
      },
    }, (response) => {
      const status = response.statusCode ?? 502;
      const headers: Record<string, string> = {};
      const ignored = new Set(["set-cookie", "set-cookie2", "connection", "transfer-encoding", "content-length", "keep-alive", "proxy-authenticate", "upgrade"]);
      for (const [key, value] of Object.entries(response.headers)) {
        if (!ignored.has(key) && value) headers[key] = Array.isArray(value) ? value.join(", ") : value;
      }
      if (method === "HEAD" || (status >= 300 && status < 400)) {
        resolve({ status, headers, body: Buffer.alloc(0) });
        response.destroy();
        return;
      }
      let bytes = 0;
      const chunks: Buffer[] = [];
      response.on("data", (chunk: Buffer) => {
        bytes += chunk.length;
        if (bytes > bytesLimit) {
          reject(new Error("response_limit"));
          response.destroy();
          return;
        }
        chunks.push(chunk);
      });
      response.once("end", () => resolve({ status, headers, body: Buffer.concat(chunks) }));
      response.once("error", reject);
      response.once("aborted", () => reject(new Error("response_aborted")));
    });
    outgoing.once("error", reject);
    outgoing.end();
  });
}
