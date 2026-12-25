import { readFileSync, readdirSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { drizzle } from "drizzle-orm/sqlite-proxy";
import { beforeEach, describe, expect, it, vi } from "vitest";

const MIGRATIONS = new URL("../src/db/migrations/", import.meta.url);
const OWNER_KEY = "transfer_queue_owner";

const { connection, phone } = vi.hoisted(() => ({ connection: {}, phone: { store: new Map(), deleted: [] } }));

// expo-sqlite needs a phone; the queries run on a real database either way
vi.mock("@db/client", () => ({
  db: drizzle(async (sql, params, method) => {
    const statement = connection.sqlite.prepare(sql);
    if (method === "run") {
      statement.run(...params);
      return { rows: [] };
    }
    return { rows: statement.all(...params).map(Object.values) };
  }),
}));
// Everything below exists only on a phone
vi.mock("expo-secure-store", () => ({
  getItemAsync: async (key) => phone.store.get(key) ?? null,
  setItemAsync: async (key, value) => phone.store.set(key, value),
  deleteItemAsync: async (key) => phone.store.delete(key),
}));
vi.mock("@lib/nativeTransfer", () => ({ default: { cancelAll: async () => phone.deleted.push("queue") } }));
vi.mock("@lib/pendingUploads", () => ({ default: { removeAll: async () => phone.deleted.push("pending-uploads") } }));
vi.mock("@lib/localFiles", () => ({ deleteAllLocalFiles: () => phone.deleted.push("downloads") }));
vi.mock("expo-file-system/next", () => ({}));
vi.mock("@config", () => ({ default: {} }));
vi.mock("@api/fileTransformer", () => ({ default: { normalizeItem: (item) => item } }));

const { claimPhoneData, releasePhoneData } = await import("@lib/transferOwner");

function addTransfer({ id, fileId, status }) {
  connection.sqlite
    .prepare(
      "INSERT INTO transfers (id, file_id, type, status, name, created_at, updated_at) VALUES (?, ?, 'upload', ?, 'n', '1', '1')"
    )
    .run(id, fileId, status);
}

function addPhoto({ assetId, status, transferStatus }) {
  connection.sqlite
    .prepare("INSERT INTO photo_backups (asset_id, file_name, status) VALUES (?, 'n', ?)")
    .run(assetId, status);
  if (transferStatus) addTransfer({ id: `photo-${assetId}`, fileId: assetId, status: transferStatus });
}

const countRows = () =>
  ["transfers", "photo_backups", "items"].map(
    (table) => connection.sqlite.prepare(`SELECT count(*) AS n FROM ${table}`).get().n
  );
const getBackedUp = () =>
  connection.sqlite
    .prepare("SELECT asset_id AS id FROM photo_backups WHERE status = 'backed_up' ORDER BY asset_id")
    .all()
    .map(({ id }) => id);

describe("data on a phone that several people use", () => {
  beforeEach(() => {
    phone.store.clear();
    phone.deleted = [];
    connection.sqlite = new DatabaseSync(":memory:");
    readdirSync(MIGRATIONS)
      .filter((name) => name.endsWith(".sql"))
      .sort()
      .flatMap((name) => readFileSync(new URL(name, MIGRATIONS), "utf8").split("--> statement-breakpoint"))
      .forEach((statement) => connection.sqlite.exec(statement));
    addTransfer({ id: "file", fileId: "f1", status: "pending" });
    addPhoto({ assetId: "p1", status: "backed_up" });
    connection.sqlite.exec("INSERT INTO items (id, name, type, is_offline) VALUES ('f2', 'a.pdf', 'file', 1)");
  });

  it("deletes everything if another user signs in", async () => {
    phone.store.set(OWNER_KEY, "a");
    expect(await claimPhoneData("b", { isSigningIn: true })).toBe(true);
    expect(countRows()).toEqual([0, 0, 0]);
    expect(phone.deleted).toEqual(["queue", "pending-uploads", "downloads"]);
    expect(phone.store.get(OWNER_KEY)).toBe("b");
  });

  it("deletes everything at a sign-in if nobody knows whose data it is", async () => {
    expect(await claimPhoneData("b", { isSigningIn: true })).toBe(true);
    expect(countRows()).toEqual([0, 0, 0]);
    expect(phone.store.get(OWNER_KEY)).toBe("b");
  });

  it("keeps everything if the same user signs in again", async () => {
    phone.store.set(OWNER_KEY, "a");
    expect(await claimPhoneData("a", { isSigningIn: true })).toBe(false);
    expect(countRows()).toEqual([1, 1, 1]);
    expect(phone.deleted).toEqual([]);
  });

  it("gives data without an owner to a user who is still signed in", async () => {
    expect(await claimPhoneData("a", { isSigningIn: false })).toBe(false);
    expect(countRows()).toEqual([1, 1, 1]);
    expect(phone.store.get(OWNER_KEY)).toBe("a");
  });

  it("deletes the queue and the files at a sign-out", async () => {
    phone.store.set(OWNER_KEY, "a");
    await releasePhoneData();
    expect(countRows()).toEqual([0, 1, 0]);
    expect(phone.deleted).toEqual(["queue", "pending-uploads", "downloads"]);
  });

  it("remembers after a sign-out which photos of this user are backed up", async () => {
    phone.store.set(OWNER_KEY, "a");
    addPhoto({ assetId: "p2", status: "pending", transferStatus: "complete" }); // finished without JavaScript
    await releasePhoneData();
    expect(await claimPhoneData("a", { isSigningIn: true })).toBe(false);
    expect(getBackedUp()).toEqual(["p1", "p2"]);
  });
});
