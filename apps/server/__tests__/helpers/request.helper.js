import { once } from "events";
import http from "http";
import supertest from "supertest";

// App
import app from "#app";

/**
 * Supertest starts the app on a free port of all addresses and then calls 127.0.0.1. On macOS another program
 * can already use that port on 127.0.0.1 and would answer instead. Listening on 127.0.0.1 itself rules that out.
 */
const server = http.createServer(app).listen(0, "127.0.0.1");
await once(server, "listening");
server.unref();

/** Starts a request to the app. It takes the place of supertest's request(app) and needs no argument. */
export default function request() {
  return supertest(server);
}
