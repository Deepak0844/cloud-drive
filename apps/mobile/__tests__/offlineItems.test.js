import { readFileSync, readdirSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { drizzle } from "drizzle-orm/sqlite-proxy";
import { beforeEach, describe, expect, it, vi } from "vitest";

const MIGRATIONS = new URL("../src/db/migrations/", import.meta.url);

const { connection } = vi.hoisted(() => ({ connection: {} }));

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
// Only used for the size of the database file and for the addresses of a file
vi.mock("expo-file-system/next", () => ({}));
vi.mock("@config", () => ({ default: {} }));
vi.mock("@api/fileTransformer", () => ({ default: { normalizeItem: (item) => item } }));

const { default: itemsRepository } = await import("@db/repositories/itemsRepository");

const rootFile = { id: "f1", folderId: null, name: "a.pdf", size: 5, mimeType: "application/pdf" };
const nestedFile = { id: "f2", folderId: "d1", name: "b.jpg", size: 6, mimeType: "image/jpeg" };
const rootFolder = { id: "d1", parent: null, name: "Docs", type: "folder" };
const nestedFolder = { id: "d2", parent: "d1", name: "Old", type: "folder" };

const getIds = (rows) => rows.map(({ id }) => id).sort();

describe("offline items", () => {
  beforeEach(() => {
    connection.sqlite = new DatabaseSync(":memory:");
    readdirSync(MIGRATIONS)
      .filter((name) => name.endsWith(".sql"))
      .sort()
      .flatMap((name) => readFileSync(new URL(name, MIGRATIONS), "utf8").split("--> statement-breakpoint"))
      .forEach((statement) => connection.sqlite.exec(statement));
  });

  it("lists the top level under root and the rest under their folder", async () => {
    await itemsRepository.upsertItems([rootFolder, nestedFolder, rootFile, nestedFile]);

    expect(getIds(await itemsRepository.queryItems("root"))).toEqual(["d1", "f1"]);
    expect(getIds(await itemsRepository.queryItems("d1"))).toEqual(["d2", "f2"]);
  });

  it("keeps a file marked when its list is saved again with new data", async () => {
    await itemsRepository.upsertItems([rootFile]);
    await itemsRepository.markOffline(rootFile);
    await itemsRepository.upsertItems([{ ...rootFile, name: "renamed.pdf" }]);

    expect(await itemsRepository.getMarkedFiles()).toMatchObject([{ id: "f1", name: "renamed.pdf" }]);
  });

  it("marks a file that no list has saved, and unmarks it", async () => {
    await itemsRepository.markOffline(nestedFile);
    expect(await itemsRepository.getMarkedFile("f2")).toMatchObject([{ id: "f2", parentId: "d1", type: "file" }]);

    await itemsRepository.unmarkOffline("f2");
    expect(await itemsRepository.getMarkedFile("f2")).toEqual([]);
  });

  it("does not list a wanted file as offline and keeps the wish when its list is saved again", async () => {
    await itemsRepository.wantOffline(rootFile);
    await itemsRepository.upsertItems([rootFile]);

    expect(await itemsRepository.getMarkedFiles()).toEqual([]);
    expect(await itemsRepository.getWantedFiles()).toMatchObject([{ id: "f1" }]);
  });
});
