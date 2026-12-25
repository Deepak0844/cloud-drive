import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { phone } = vi.hoisted(() => ({ phone: { documents: "" } }));

// expo-file-system needs a phone; the stand-in works on a real folder
vi.mock("expo-file-system/next", () => ({
  Paths: {
    get document() {
      return phone.documents;
    },
  },
  Directory: class {
    constructor(...parts) {
      this.path = join(...parts);
    }
    get exists() {
      return existsSync(this.path);
    }
    list() {
      return readdirSync(this.path)
        .map((name) => join(this.path, name))
        .map((path) => ({ uri: `file://${path}`, size: statSync(path).size }));
    }
    delete() {
      rmSync(this.path, { recursive: true });
    }
  },
}));

const { deleteAllLocalFiles, getLocalUri } = await import("@lib/localFiles");

function writeCopy(fileId, name, size) {
  const directory = join(phone.documents, "downloads", fileId);
  mkdirSync(directory, { recursive: true });
  writeFileSync(join(directory, name), new Uint8Array(size));
}

describe("copies on the phone", () => {
  beforeEach(() => {
    phone.documents = mkdtempSync(join(tmpdir(), "local-files-"));
  });

  afterEach(() => rmSync(phone.documents, { recursive: true }));

  it("ignores a copy that is shorter than the file on the server", () => {
    writeCopy("f1", "video.mp4", 40);
    expect(getLocalUri({ id: "f1", size: 100 })).toBeNull();
  });

  it("finds a complete copy next to an incomplete one", () => {
    writeCopy("f1", "a-old.mp4", 40);
    writeCopy("f1", "video.mp4", 100);
    writeCopy("f1", "video.mp4.part", 100);
    expect(getLocalUri({ id: "f1", size: 100 })).toMatch(/\/video\.mp4$/);
  });

  it("accepts a copy if the size on the server is not known", () => {
    writeCopy("f1", "video.mp4", 40);
    expect(getLocalUri({ id: "f1", size: null })).toMatch(/\/video\.mp4$/);
  });

  it("deletes the copies of all files", () => {
    writeCopy("f1", "a.pdf", 1);
    writeCopy("f2", "b.pdf", 1);
    deleteAllLocalFiles();
    expect([getLocalUri({ id: "f1", size: 1 }), getLocalUri({ id: "f2", size: 1 })]).toEqual([null, null]);
    expect(deleteAllLocalFiles).not.toThrow(); // nothing left to delete
  });
});
