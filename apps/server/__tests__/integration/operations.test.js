import { execFile, spawn } from "child_process";
import { once } from "events";
import net from "net";
import path from "path";
import { promisify } from "util";
import { jest } from "@jest/globals";
import mongoose from "mongoose";
import request from "#test-helpers/request.helper.js";

// App
import app from "#app";

// Config
import Env from "#config/env.js";

// Models
import Folder from "#models/Folder.js";
import User from "#models/User.js";

// Helpers
import { setupTests, teardownTests, resetTests } from "#test-helpers/db.helper.js";
import { createTestUser, getAuthHeader } from "#test-helpers/auth.helper.js";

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

describe("Operations", () => {
  beforeAll(async () => {
    await setupTests();
  });

  afterAll(async () => {
    await teardownTests();
  });

  afterEach(async () => {
    await resetTests();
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

  it.each([
    ["notHex", { STORAGE_ENCRYPTION_KEY: "z".repeat(64) }, "must be a 64-character hex string"],
    ["sameKeyTwice", { STORAGE_ENCRYPTION_KEY_PREVIOUS: Env.STORAGE_ENCRYPTION_KEY.toUpperCase() }, "must differ from"],
  ])("test_start_encryptionKey_%s_exitsWithError", async (_name, env, message) => {
    const { exited, readOutput } = await startServer({ STORAGE_ENCRYPTION_KEY: Env.STORAGE_ENCRYPTION_KEY, ...env });

    expect(await exited).toEqual([1, null]);
    expect(readOutput()).toContain(message);
  });
});
