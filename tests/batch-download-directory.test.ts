import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { XinyingDatabase } from "../src/core/database";
import { createAppPaths } from "../src/core/paths";
import { XinyingService } from "../src/core/service";

describe("batch download folder preference", () => {
  let temporary: string | undefined;

  afterEach(() => {
    if (temporary && path.dirname(temporary) === os.tmpdir() && path.basename(temporary).startsWith("xinying-batch-folder-")) {
      fs.rmSync(temporary, { recursive: true, force: true });
    }
  });

  it("persists the explicitly chosen folder across service restarts", () => {
    temporary = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-batch-folder-"));
    const paths = createAppPaths(path.join(temporary, "data"));
    const chosen = path.join(temporary, "导出 文件夹");
    let db = new XinyingDatabase(paths.databasePath);
    try {
      let service = new XinyingService(db, paths);
      expect(service.batchDownloadDirectory()).toBeNull();
      service.rememberBatchDownloadDirectory(chosen);
      expect(service.batchDownloadDirectory()).toBe(path.resolve(chosen));
    } finally {
      db.close();
    }

    db = new XinyingDatabase(paths.databasePath);
    try {
      expect(new XinyingService(db, paths).batchDownloadDirectory()).toBe(path.resolve(chosen));
    } finally {
      db.close();
    }
  });
});

