export class InteractionGate {
  private active = false;

  tryEnter(): boolean {
    if (this.active) return false;
    this.active = true;
    return true;
  }

  leave(): void {
    this.active = false;
  }

  get isActive(): boolean {
    return this.active;
  }
}

export function userFacingError(cause: unknown): string {
  const raw = cause instanceof Error ? cause.message : String(cause);
  if (/\bSQLITE_(?:BUSY|LOCKED)\b|\bdatabase (?:table )?is locked\b/i.test(raw)) {
    return "本地数据暂时忙碌，请稍后重试；若持续出现，请先保存当前内容并重启心影Pro。";
  }
  return raw
    .replace(/^Error invoking remote method '[^']+':\s*/i, "")
    .replace(/^(?:(?:Error|AppError):\s*)+/i, "")
    .trim() || "操作未完成，请稍后重试";
}
