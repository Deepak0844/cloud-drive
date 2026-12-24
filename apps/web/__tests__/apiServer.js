import http from "node:http";

/**
 * Starts a real HTTP server for one test file and points the browser environment at it, so requests
 * travel the same path as in the app.
 *
 * @param {(req: { method: string, path: string, params: URLSearchParams }) => object|Promise<object>} respond
 * @returns {Promise<{ requests: string[], close: () => Promise<void> }>}
 */
export async function startApiServer(respond) {
  const requests = [];
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, "http://localhost");
    requests.push(`${req.method} ${url.pathname}${url.search}`);
    req.resume();
    const body = await respond({ method: req.method, path: url.pathname, params: url.searchParams });
    res.writeHead(200, { "Content-Type": "application/json", Connection: "close" });
    res.end(JSON.stringify(body));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  window.happyDOM.setURL(`http://127.0.0.1:${server.address().port}/`);

  return {
    requests,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}
