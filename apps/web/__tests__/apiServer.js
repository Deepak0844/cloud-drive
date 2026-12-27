import { once } from "node:events";
import http from "node:http";

/**
 * Starts a real HTTP server for one test file and points the browser environment at it, so requests
 * travel the same path as in the app.
 *
 * @param {(req: { method: string, path: string, params: URLSearchParams }) => object|null|Promise<object|null>} respond
 *   Returns the reply, or null for "404 Not Found". A `status` in the reply replaces "200 OK".
 * @returns {Promise<{ requests: string[], closeConnections: () => void, close: () => Promise<void> }>}
 */
export async function startApiServer(respond) {
  const requests = [];
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, "http://localhost");
    requests.push(`${req.method} ${url.pathname}${url.search}`);
    req.resume();
    await once(req, "end"); // a reply before the whole request has arrived breaks large uploads
    const body = await respond({ method: req.method, path: url.pathname, params: url.searchParams });
    res.writeHead(body?.status ?? (body ? 200 : 404), { "Content-Type": "application/json", Connection: "close" });
    res.end(JSON.stringify(body ?? {}));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  window.happyDOM.setURL(`http://127.0.0.1:${server.address().port}/`);

  return {
    requests,
    closeConnections: () => server.closeAllConnections(),
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}
