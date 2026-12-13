import { describe, expect, it } from "vitest";
import { InteractionGate, userFacingError } from "../src/renderer/interaction";

describe("InteractionGate", () => {
  it("rejects a repeated entry until the first operation leaves", () => {
    const gate = new InteractionGate();
    expect(gate.tryEnter()).toBe(true);
    expect(gate.tryEnter()).toBe(false);
    gate.leave();
    expect(gate.tryEnter()).toBe(true);
  });
});

describe("userFacingError", () => {
  it("removes Electron IPC implementation details", () => {
    expect(userFacingError(new Error("Error invoking remote method 'platform-projects:sync': Error: 同步失败"))).toBe("同步失败");
    expect(userFacingError(new Error("Error invoking remote method 'official-mcp:create-directory-conversation': AppError: 绑定官方会话失败"))).toBe("绑定官方会话失败");
  });

  it("keeps a regular application error intact", () => {
    expect(userFacingError(new Error("请先登录心影"))).toBe("请先登录心影");
  });

  it.each(["SqliteError: database is locked", "Error invoking remote method 'dashboard:get': SqliteError: database table is locked", "SQLITE_BUSY", "SQLITE_LOCKED"])("explains transient local contention without claiming a database repair: %s", message => {
    expect(userFacingError(new Error(message))).toBe("本地数据暂时忙碌，请稍后重试；若持续出现，请先保存当前内容并重启心影Pro。");
  });
});
