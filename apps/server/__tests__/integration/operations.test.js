import { execFile, spawn } from "child_process";
import { once } from "events";
import fs from "fs";
import http from "http";
import net from "net";
import os from "os";
import path from "path";
import { promisify } from "util";
import { jest } from "@jest/globals";
import mongoose from "mongoose";
import { MongoMemoryServer } from "mongodb-memory-server";
import request from "#test-helpers/request.helper.js";

// App
import app from "#app";

// Config
import Env from "#config/env.js";

// Models
import Folder from "#models/Folder.js";
import User from "#models/User.js";

// Utils
import HlsSessionUtils from "#utils/hlsSessionUtils.js";

// Helpers
import { setupTests, teardownTests, resetTests } from "#test-helpers/db.helper.js";
import { createTestUser, getAuthHeader } from "#test-helpers/auth.helper.js";

const HEALTH_URL = "/api/v1/health";
const SERVER_DIR = path.resolve(import.meta.dirname, "../..");
const run = promisify(execFile);

jest.setTimeout(60000);

/** Runs a script the way the server runs, so what reaches the log can be read. */
async function readLog(script) {
  const code = `const { default: logger } = await import("#utils/logger.js"); ${script}`;
  const { stdout } = await run(process.execPath, ["--input-type=module", "-e", code], { cwd: SERVER_DIR });
  return stdout;
}

async function getFreePort() {
  const server = net.createServer().listen(0);
  await once(server, "listening");
  const { port } = server.address();
  server.close();
  return port;
}

/** Starts the real server process. */
async function startServer(env) {
  const port = await getFreePort();
  const child = spawn(process.execPath, ["bin/www.js"], {
    cwd: SERVER_DIR,
    // No mail server, so nothing is sent whatever the local settings are
    env: { ...process.env, NODE_ENV: "production", PORT: String(port), SMTP_HOST: "127.0.0.1", SMTP_PORT: "1", ...env },
  });
  const output = [];
  child.stdout.on("data", (chunk) => output.push(chunk));
  child.stderr.on("data", (chunk) => output.push(chunk));
  return {
    child,
    exited: once(child, "exit"),
    url: `http://127.0.0.1:${port}`,
    readOutput: () => output.join(""),
  };
}

async function waitFor(isDone) {
  for (let attempt = 0; attempt < 400; attempt++) {
    if (await isDone()) {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error(`#waitFor :: did not happen within 20 seconds - ${isDone}`);
}

const isHealthy = async (url) => (await fetch(`${url}${HEALTH_URL}`).catch(() => null))?.ok;

describe("Operations", () => {
  const storagePath = Env.NAS_STORAGE_PATH;

  beforeAll(async () => {
    await setupTests();
  });

  afterAll(async () => {
    await teardownTests();
  });

  afterEach(async () => {
    Env.NAS_STORAGE_PATH = storagePath;
    await resetTests();
  });

  it("test_health_everythingAvailable_isOk", async () => {
    const { body } = await request(app).get(HEALTH_URL).expect(200);

    expect(body.status).toBe("ok");
  });

  it("test_health_storageMissing_reportsStorage", async () => {
    Env.NAS_STORAGE_PATH = path.join(os.tmpdir(), "does-not-exist");

    const { body } = await request(app).get(HEALTH_URL).expect(503);

    expect(body).toEqual({ status: "error", problems: ["storage"] });
  });

  it("test_health_databaseLost_reportsDatabase", async () => {
    const uri = mongoose.connection.client.s.url;
    await mongoose.disconnect();

    const { body } = await request(app).get(HEALTH_URL).expect(503);
    await mongoose.connect(uri);

    expect(body).toEqual({ status: "error", problems: ["database"] });
  });

  it("test_logger_valueAfterMessage_isKept", async () => {
    const log = await readLog(
      'logger.error("Cleanup failed:", new Error("disk is full")); logger.warn("Stopped:", "no space");'
    );

    expect(log).toContain("Cleanup failed:");
    expect(log).toContain("disk is full");
    expect(log).toMatch(/at .*:\d+:\d+/); // the stack
    expect(log).toContain("Stopped: no space");
  });

  it("test_logger_errorAfterMessageWithPlaceholder_keepsStack", async () => {
    const log = await readLog('logger.error("500 - /files/%s:", new Error("disk is full"));');

    expect(log).toMatch(/at .*:\d+:\d+/); // the stack
  });

  it("test_errorHandler_unexpectedError_hidesDetails", async () => {
    const auth = getAuthHeader(await createTestUser());
    const find = jest.spyOn(User, "findByIdAndUpdate").mockRejectedValue(new Error("EACCES: /storage/users/1"));

    const { body } = await request(app).put("/api/v1/auth/me").set(auth).send({ name: "New name" }).expect(500);
    find.mockRestore();

    expect(body.message).toBe("Server Error");
  });

  it("test_errorHandler_uploadWithWrongField_saysSo", async () => {
    const auth = getAuthHeader(await createTestUser());

    const { body } = await request(app)
      .post("/api/v1/files/upload")
      .set(auth)
      .attach("wrong", Buffer.from("text"), "note.txt")
      .expect(400);

    expect(body.message).toBe("Unexpected file field");
  });

  it("test_bulkOperation_unexpectedError_hidesDetails", async () => {
    const auth = getAuthHeader(await createTestUser());
    const items = [{ id: String(new mongoose.Types.ObjectId()), type: "folder" }];
    const find = jest.spyOn(Folder, "findOne").mockImplementation(() => {
      throw new Error("EACCES: /storage/users/1");
    });

    const { body } = await request(app)
      .post("/api/v1/items/bulk-operation")
      .set(auth)
      .send({ action: "delete", items });
    find.mockRestore();

    expect(body.data.errors).toEqual([{ id: items[0].id, error: "Server Error" }]);
  });

  it("test_shutDown_requestRunning_finishesItFirst", async () => {
    const database = await MongoMemoryServer.create();
    const { child, exited, url, readOutput } = await startServer({ MONGODB_URI: database.getUri() });
    await waitFor(() => isHealthy(url));

    // The request is running until its second half arrives
    const body = JSON.stringify({ name: "Test User", email: "stop@example.com", password: "TestPass@123!" });
    const headers = { "Content-Type": "application/json", "Content-Length": body.length };
    const call = http.request(`${url}/api/v1/auth/register`, { method: "POST", headers });
    const answered = once(call, "response");
    call.write(body.slice(0, 20));
    await waitFor(() => readOutput().includes("POST /api/v1/auth/register"));
    child.kill("SIGTERM");
    await waitFor(() => readOutput().includes("SIGTERM received"));
    call.end(body.slice(20));

    const [answer] = await answered;
    expect(answer.statusCode).toBe(201);
    answer.resume();
    expect(await exited).toEqual([0, null]);
    expect(readOutput()).toContain("Shutdown complete");
    await database.stop();
  });

  it("test_shutDown_databaseHangs_exitsAnyway", async () => {
    const database = await MongoMemoryServer.create({
      instance: { args: ["--setParameter", "enableTestCommands=1"] },
    });
    const { pid } = database.instanceInfo.instance.mongodProcess;
    const connection = await mongoose.createConnection(database.getUri()).asPromise();
    const admin = connection.db.admin();
    const { count } = await admin.command({
      configureFailPoint: "failCommand",
      mode: "alwaysOn",
      data: { failCommands: ["find"], blockConnection: true, blockTimeMS: 60000 },
    });
    const { child, exited, url, readOutput } = await startServer({
      // The login keeps the only connection busy. With an idle one left, the server can stop although the database hangs.
      MONGODB_URI: `${database.getUri()}?maxPoolSize=1`,
      // In development running requests are cut at once, so this takes 5 seconds and not 25
      NODE_ENV: "development",
    });
    await waitFor(() => isHealthy(url));

    const login = fetch(`${url}/api/v1/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "stop@example.com", password: "TestPass@123!" }),
    }).catch(() => null);
    await admin.command({ waitForFailPoint: "failCommand", timesEntered: count + 1, maxTimeMS: 20000 });
    process.kill(pid, "SIGSTOP");
    child.kill("SIGTERM");
    const result = await exited;
    process.kill(pid, "SIGCONT");
    await login;
    await connection.close();
    await database.stop();

    expect(result).toEqual([1, null]);
    expect(readOutput()).toContain("Shutdown took too long");
  });

  it("test_killAllSessions_videoAboutToStart_startsNothing", async () => {
    const source = path.join(os.tmpdir(), `cloud-drive-decrypt-${process.pid}.mp4`);
    fs.writeFileSync(source, "video");
    let finishDecrypting;
    const getSource = jest.fn(() => new Promise((resolve) => (finishDecrypting = () => resolve(source))));

    const video = HlsSessionUtils.ensureSegment(storagePath, "file", 0, getSource, false);
    await waitFor(() => getSource.mock.calls.length > 0);
    await HlsSessionUtils.killAllSessions();
    finishDecrypting();

    expect(await video).toEqual({ ready: false, reason: "stopping" });
    expect(HlsSessionUtils.getActiveSessionCount()).toBe(0);
    expect(fs.existsSync(source)).toBe(false);
  });

  it.each([
    ["notHex", { STORAGE_ENCRYPTION_KEY: "z".repeat(64) }, "must be a 64-character hex string"],
    ["sameKeyTwice", { STORAGE_ENCRYPTION_KEY_PREVIOUS: Env.STORAGE_ENCRYPTION_KEY.toUpperCase() }, "must differ from"],
  ])("test_start_encryptionKey_%s_exitsWithError", async (_name, env, message) => {
    const { exited, readOutput } = await startServer({ STORAGE_ENCRYPTION_KEY: Env.STORAGE_ENCRYPTION_KEY, ...env });

    expect(await exited).toEqual([1, null]);
    expect(readOutput()).toContain(message);
  });

  it("test_start_databaseUnreachable_exitsWithError", async () => {
    const uri = `mongodb://127.0.0.1:${await getFreePort()}/x?serverSelectionTimeoutMS=500`;
    const { exited, readOutput } = await startServer({ MONGODB_URI: uri });

    expect(await exited).toEqual([1, null]);
    expect(readOutput()).toContain("ECONNREFUSED");
  });
});
