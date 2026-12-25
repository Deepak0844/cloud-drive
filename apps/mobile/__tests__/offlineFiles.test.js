import { readFileSync, readdirSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { drizzle } from "drizzle-orm/sqlite-proxy";
import { beforeEach, describe, expect, it, vi } from "vitest";

const MIGRATIONS = new URL("../src/db/migrations/", import.meta.url);

const { connection, phone } = vi.hoisted(() => ({ connection: {}, phone: { copies: [], send: null } }));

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
vi.mock("@lib/nativeTransfer", () => ({
  default: {
    addTransferListener: (listener) => {
      phone.send = listener;
    },
  },
}));
vi.mock("@lib/localFiles", () => ({
  getLocalUri: ({ id }) => (phone.copies.includes(id) ? `file:///downloads/${id}/n` : null),
}));
vi.mock("expo-file-system/next", () => ({}));
vi.mock("@config", () => ({ default: {} }));
vi.mock("@api/fileTransformer", () => ({ default: { normalizeItem: (item) => item } }));

const { default: itemsRepository } = await import("@db/repositories/itemsRepository");
const { default: offlineFiles } = await import("@lib/offlineFiles");

const file = { id: "f1", folderId: null, name: "a.pdf", size: 5, mimeType: "application/pdf" };
const otherFile = { ...file, id: "f2", name: "b.pdf" };

function addDownload({ id, fileId }) {
  connection.sqlite
    .prepare(
      "INSERT INTO transfers (id, file_id, type, status, name, created_at, updated_at) VALUES (?, ?, 'download', 'active', 'n', '1', '1')"
    )
    .run(id, fileId);
}

describe("files the user wants to keep offline", () => {
  beforeEach(() => {
    phone.copies = [];
    connection.sqlite = new DatabaseSync(":memory:");
    readdirSync(MIGRATIONS)
      .filter((name) => name.endsWith(".sql"))
      .sort()
      .flatMap((name) => readFileSync(new URL(name, MIGRATIONS), "utf8").split("--> statement-breakpoint"))
      .forEach((statement) => connection.sqlite.exec(statement));
  });

  it("keeps a wanted file once its download is complete", async () => {
    await itemsRepository.wantOffline(file);
    addDownload({ id: "t1", fileId: file.id });
    phone.send({ transferId: "t1", type: "download", status: "paused" });
    phone.send({ transferId: "t1", type: "download", status: "complete" });
    await vi.waitFor(async () => expect(await itemsRepository.getMarkedFile(file.id)).toHaveLength(1));
  });

  it("forgets the wish if the download is stopped", async () => {
    await itemsRepository.wantOffline(file);
    addDownload({ id: "t1", fileId: file.id });
    phone.send({ transferId: "t1", type: "download", status: "cancelled" });
    await vi.waitFor(async () => expect(await itemsRepository.getWantedFiles()).toEqual([]));
    expect(await itemsRepository.getMarkedFile(file.id)).toEqual([]);
  });

  it("keeps only files that are there after a restart", async () => {
    await itemsRepository.wantOffline(file);
    await itemsRepository.wantOffline(otherFile);
    phone.copies = [file.id];
    await offlineFiles.keepFinished();
    expect((await itemsRepository.getMarkedFiles()).map(({ id }) => id)).toEqual([file.id]);
    expect((await itemsRepository.getWantedFiles()).map(({ id }) => id)).toEqual([otherFile.id]);
  });
});
