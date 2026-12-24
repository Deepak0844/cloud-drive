import crypto from "crypto";
import fs from "fs";
import os from "os";
import path from "path";

// Utils
import { decryptToTemp } from "#utils/mediaCore.js";
import TempFileUtils from "#utils/tempFileUtils.js";

describe("Temp file isolation", () => {
  let workDir;

  beforeEach(() => {
    workDir = fs.mkdtempSync(path.join(os.tmpdir(), "temp-file-test-"));
  });

  afterEach(() => {
    fs.rmSync(workDir, { recursive: true, force: true });
  });

  function encryptFixture(name, fillByte) {
    const key = crypto.randomBytes(32);
    const iv = crypto.randomBytes(16);
    const cipher = crypto.createCipheriv("aes-256-ctr", key, iv);
    const plaintext = Buffer.alloc(200_000, fillByte);
    const sourcePath = path.join(workDir, name);
    fs.writeFileSync(sourcePath, Buffer.concat([cipher.update(plaintext), cipher.final()]));
    return { sourcePath, key, iv, plaintext };
  }

  it("test_createTempPath_sameMillisecond_returnsDistinctPathsWithExtension", () => {
    const paths = Array.from({ length: 1000 }, () => TempFileUtils.createTempPath("upload", ".jpg"));

    expect(new Set(paths).size).toBe(1000);
    expect(paths.every((p) => path.dirname(p) === os.tmpdir() && p.endsWith(".jpg"))).toBe(true);
  });

  it("test_decryptToTemp_concurrentFiles_keepsContentSeparateAndPrivate", async () => {
    const fixtures = Array.from({ length: 20 }, (_, i) => encryptFixture(`${i}.jpg`, i + 1));

    const outputs = await Promise.all(fixtures.map((f) => decryptToTemp(f.sourcePath, f.key, f.iv)));

    try {
      expect(new Set(outputs).size).toBe(20);
      outputs.forEach((output, i) => {
        expect(fs.readFileSync(output).equals(fixtures[i].plaintext)).toBe(true);
        expect(fs.statSync(output).mode & 0o777).toBe(0o600);
      });
    } finally {
      new Set(outputs).forEach((output) => fs.rmSync(output, { force: true }));
    }
  });
});
