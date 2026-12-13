const labels = {
  "mobile-access": "手机访问网关", "ai-engine": "AI引擎", browser: "网页连接", "task-queue": "任务队列",
  "result-edits": "结果编辑", "local-ipc": "本机请求", "official-upload": "官方上传进程", "idle-check": "最终空闲核对",
} as const;
type AppDrainOwner = keyof typeof labels;
interface AppDrainStep { owner: AppDrainOwner; run(): void | Promise<void> }

/** Only fixed owner labels cross the UI boundary. Never include a raw error,
 * credential, URL, path or provider response in an exit diagnostic. */
export class AppDrainError extends Error {
  readonly owners: readonly AppDrainOwner[];
  constructor(owners: readonly AppDrainOwner[]) {
    super(`尚未确认释放：${owners.map(owner => labels[owner]).join("、")}`);
    this.name = "AppDrainError"; this.owners = Object.freeze([...owners]);
  }
}

/** Drain parallel owners fully before moving to dependent groups. A rejected
 * owner is not a reason to skip other cleanup, nor proof that it is released.
 * There is no timeout, retry, force exit or successful handoff on failure. */
export async function drainAppResources(groups: readonly (readonly AppDrainStep[])[]): Promise<void> {
  const failures: AppDrainOwner[] = [];
  for (const group of groups) {
    const results = await Promise.allSettled(group.map(step => Promise.resolve().then(() => step.run())));
    results.forEach((result, index) => { if (result.status === "rejected" && !failures.includes(group[index].owner)) failures.push(group[index].owner); });
  }
  if (failures.length) throw new AppDrainError(failures);
}
