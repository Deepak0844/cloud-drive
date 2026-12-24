import { readFileSync, readdirSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { drizzle } from "drizzle-orm/sqlite-proxy";
import { beforeEach, describe, expect, it, vi } from "vitest";

const MIGRATIONS = new URL("../src/db/migrations/", import.meta.url);
const LAST_BEFORE_QUEUE = "0004_transfer_folder.sql";

const { connection } = vi.hoisted(() => ({ connection: {} }));

// expo-sqlite needs a phone; the queries run on a real database either way
vi.mock("@db/client", () => ({
  db: drizzle(async (sql, params, method) => {
    const statement = connection.sqlite.prepare(sql);
    if (method === "run") {
      statement.run(...params);
      return { rows: [] };
    }
    const rows = statement.all(...params).map(Object.values);
    return { rows: method === "get" ? rows[0] : rows };
  }),
}));

const { default: transfersRepository } = await import("@db/repositories/transfersRepository");
const { default: photoBackupsRepository } = await import("@db/repositories/photoBackupsRepository");

const migrationFiles = readdirSync(MIGRATIONS)
  .filter((name) => name.endsWith(".sql"))
  .sort();

function migrate(files) {
  files.forEach((name) =>
    readFileSync(new URL(name, MIGRATIONS), "utf8")
      .split("--> statement-breakpoint")
      .forEach((statement) => connection.sqlite.exec(statement))
  );
}

function addTransfer({ id, status, type = "upload", createdAt = "1", cloudFileId = null }) {
  connection.sqlite
    .prepare(
      "INSERT INTO transfers (id, file_id, type, status, name, dest, created_at, updated_at) VALUES (?, ?, ?, ?, 'n', 'd', ?, '1')"
    )
    .run(id, `asset-${id}`, type, status, createdAt);
  if (cloudFileId) {
    connection.sqlite.prepare("UPDATE transfers SET cloud_file_id = ? WHERE id = ?").run(cloudFileId, id);
  }
}

const getStatuses = () =>
  Object.fromEntries(
    connection.sqlite
      .prepare("SELECT id, status FROM transfers")
      .all()
      .map(({ id, status }) => [id, status])
  );

describe("transfer tables", () => {
  beforeEach(() => {
    connection.sqlite = new DatabaseSync(":memory:");
  });

  it("hides failures from before the queue, but keeps failed photos", () => {
    const firstQueueMigration = migrationFiles.indexOf(LAST_BEFORE_QUEUE) + 1;
    migrate(migrationFiles.slice(0, firstQueueMigration));
    addTransfer({ id: "file", status: "failed" });
    addTransfer({ id: "photo-1", status: "failed" });
    migrate(migrationFiles.slice(firstQueueMigration));
    expect(getStatuses()).toEqual({ file: "cancelled", "photo-1": "failed" });
  });

  it("returns waiting files oldest first and photos separately", async () => {
    migrate(migrationFiles);
    addTransfer({ id: "second", status: "pending", createdAt: "2" });
    addTransfer({ id: "first", status: "pending", createdAt: "1" });
    addTransfer({ id: "photo-1", status: "pending" });
    addTransfer({ id: "download", status: "pending", type: "download" });
    const files = await transfersRepository.getPendingUploads({ photos: false });
    expect(files.map(({ id }) => id)).toEqual(["first", "second"]);
    expect(await transfersRepository.getPendingUploads({ photos: true, limit: 0 })).toEqual([]);
    expect(await transfersRepository.getPendingUploads({ photos: true, limit: 5 })).toHaveLength(1);
  });

  it("does not queue an upload that was cancelled while it was prepared", async () => {
    migrate(migrationFiles);
    addTransfer({ id: "file", status: "cancelled" });
    await transfersRepository.markQueued("file", { dest: "d", uploadId: null, uploadedChunks: null });
    expect(getStatuses()).toEqual({ file: "cancelled" });
  });

  it("reports an upload that finished unnoticed once", async () => {
    migrate(migrationFiles);
    addTransfer({ id: "file", status: "complete" });
    expect(await transfersRepository.takeFinishedUploads()).toEqual(["file"]);
    expect(await transfersRepository.takeFinishedUploads()).toEqual([]);
  });

  it("marks a photo as backed up with the id of its own file", async () => {
    migrate(migrationFiles);
    addTransfer({ id: "photo-1", status: "queued" });
    addTransfer({ id: "photo-2", status: "complete", cloudFileId: "cloud-2" });
    await photoBackupsRepository.insertMissing([
      { assetId: "asset-photo-1", fileName: "n" },
      { assetId: "asset-photo-2", fileName: "n" },
    ]);
    await photoBackupsRepository.reconcileWithTransfers();
    const rows = connection.sqlite
      .prepare("SELECT status, cloud_file_id AS id FROM photo_backups ORDER BY asset_id")
      .all();
    expect(rows.map(({ status, id }) => [status, id])).toEqual([
      ["pending", null],
      ["backed_up", "cloud-2"],
    ]);
  });
});
