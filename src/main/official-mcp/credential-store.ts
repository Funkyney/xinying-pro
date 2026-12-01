import { safeStorage } from "electron";
import type { XinyingDatabase } from "../../core/database";
import type { OfficialCredential, OfficialCredentialStore } from "./oauth";

const KEY = "official_mcp_oauth_v1";

/** Nothing in this store is exposed over renderer IPC or included in project exports. */
export function officialCredentialStore(database: XinyingDatabase): OfficialCredentialStore {
  return {
    available: () => {
      try { return safeStorage.isEncryptionAvailable() && (process.platform !== "linux" || safeStorage.getSelectedStorageBackend() !== "basic_text"); }
      catch { return false; }
    },
    read() {
      if (!this.available()) return null;
      const row = database.db.prepare("SELECT value_json FROM settings WHERE key = ?").get(KEY) as { value_json: string } | undefined;
      if (!row) return null;
      try {
        const stored = JSON.parse(row.value_json);
        const credential = JSON.parse(safeStorage.decryptString(Buffer.from(stored.encrypted, "base64")));
        return typeof credential.accessToken === "string" && typeof credential.clientId === "string" ? credential as OfficialCredential : null;
      } catch { return null; }
    },
    write(credential) {
      if (!this.available()) throw new Error("系统安全存储不可用，未保存官方授权");
      const encrypted = safeStorage.encryptString(JSON.stringify(credential)).toString("base64");
      database.db.prepare(`INSERT INTO settings (key, value_json, updated_at) VALUES (?, ?, ?)
        ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at`).run(KEY, JSON.stringify({ version: 1, encrypted }), new Date().toISOString());
    },
    clear() { database.db.prepare("DELETE FROM settings WHERE key = ?").run(KEY); },
  };
}
