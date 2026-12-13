import { describe, expect, it } from "vitest";
import type { AccountGenerationProgress } from "../src/shared/contracts";
import { accountTaskListScript } from "../src/main/account-task-bridge";
import { AccountGenerationMonitor, parseAccountTaskList } from "../src/main/account-task-progress";

const runningTask = (id: number, created: string, projectId = "project-a", projectName = "测试项目") => ({
  task_id: id,
  task_name: `任务 ${id}`,
  task_type_name: "Seedance2.5 视频",
  status: "PROCESSING",
  progress: 42,
  project_id: projectId,
  project_name: projectName,
  create_time: created,
  is_canceled: false,
});

describe("parseAccountTaskList", () => {
  it("maps live PROCESSING task rows and clamps progress", () => {
    const parsed = parseAccountTaskList({
      code: 0,
      data: {
        tasks_list: [
          { ...runningTask(11, "2026-12-10T07:20:00.000Z"), progress: 140 },
          { task_id: "", status: "PROCESS" },
          { task_id: 12, status: "BROKEN" },
          { task_id: 13, status: "FAIL", progress: -4, is_canceled: 1, create_time: "not-a-date" },
        ],
        page_info: { total_page: 3 },
      },
    });
    expect(parsed.totalPage).toBe(3);
    expect(parsed.records).toHaveLength(2);
    expect(parsed.records[0]).toMatchObject({ id: "11", progress: 100, status: "PROCESS", projectName: "测试项目" });
    expect(parseAccountTaskList({ tasks_list: [{ ...runningTask(14, "2026-12-10T07:20:00.000Z"), status: "PROCESS" }] }).records[0]?.status).toBe("PROCESS");
    expect(parsed.records[1]).toMatchObject({ id: "13", progress: 0, status: "FAIL", canceled: true, createdAt: "" });
  });

  it("accepts the inner data object and tolerates missing lists", () => {
    expect(parseAccountTaskList({ tasks_list: [] }).records).toEqual([]);
    expect(parseAccountTaskList(null).totalPage).toBe(1);
  });
});

describe("accountTaskListScript", () => {
  it("only allows the fixed status and bounded pages", () => {
    expect(() => accountTaskListScript({ status: "PROCESS", pageIndex: 0, pageSize: 30 })).toThrow();
    expect(() => accountTaskListScript({ status: "SUCCESS", pageIndex: 1, pageSize: 500 })).toThrow();
    const script = accountTaskListScript({ status: "FAIL", pageIndex: 2, pageSize: 30 });
    expect(script).toContain('client("/task/list"');
    expect(script).not.toMatch(/localStorage|sessionStorage|document\.cookie|authorization|mb-token|fetch\(/i);
    expect(script).not.toContain("Bearer ey");
  });
});

describe("AccountGenerationMonitor", () => {
  it("opens a wave, tracks running work and completes it with the terminal status", async () => {
    let clock = 0;
    const now = () => new Date(Date.UTC(2026, 11, 10, 8, 0, clock++)).toISOString();
    const snapshots: AccountGenerationProgress[] = [];
    let phase: "running" | "done" = "running";
    const read = async (request: { status: string }) => {
      if (request.status === "PROCESS") {
        return { data: { tasks_list: phase === "running" ? [runningTask(21, "2026-12-10T07:59:00.000Z")] : [], page_info: { total_page: 1 } } };
      }
      if (request.status === "SUCCESS" && phase === "done") {
        return { data: { tasks_list: [{ ...runningTask(21, "2026-12-10T07:59:00.000Z"), status: "SUCCESS", progress: 100 }], page_info: { total_page: 1 } } };
      }
      return { data: { tasks_list: [], page_info: { total_page: 1 } } };
    };
    const monitor = new AccountGenerationMonitor(read, snapshot => snapshots.push(snapshot), 600_000, now);

    const first = await monitor.start();
    monitor.stop();
    expect(first.runningCount).toBe(1);
    expect(first.waveStartedAt).toBeTruthy();
    expect(first.waveCompletedAt).toBeNull();
    expect(first.tasks[0]).toMatchObject({ id: "21", state: "running", progress: 42 });

    phase = "done";
    const second = await monitor.start();
    monitor.stop();
    expect(second.runningCount).toBe(0);
    expect(second.succeededCount).toBe(1);
    expect(second.waveCompletedAt).toBeTruthy();
    expect(second.tasks[0]).toMatchObject({ id: "21", state: "succeeded", progress: 100 });
    expect(snapshots.length).toBeGreaterThanOrEqual(2);
  });

  it("reports login-required without inventing tasks", async () => {
    const snapshots: AccountGenerationProgress[] = [];
    const monitor = new AccountGenerationMonitor(
      async () => { throw Object.assign(new Error("login"), { code: "ACCOUNT_PROGRESS_LOGIN_REQUIRED" }); },
      snapshot => snapshots.push(snapshot),
      600_000,
    );
    const snapshot = await monitor.start();
    monitor.stop();
    expect(snapshot.phase).toBe("login-required");
    expect(snapshot.tasks).toEqual([]);
    expect(snapshot.waveCompletedAt).toBeNull();
  });

  it("ignores old finished history that was never running in this session", async () => {
    const monitor = new AccountGenerationMonitor(
      async (request) => request.status === "SUCCESS"
        ? { data: { tasks_list: [{ ...runningTask(31, "2026-01-01T00:00:00.000Z"), status: "SUCCESS" }], page_info: { total_page: 1 } } }
        : { data: { tasks_list: [], page_info: { total_page: 1 } } },
      () => undefined,
      600_000,
    );
    const snapshot = await monitor.start();
    monitor.stop();
    expect(snapshot.tasks).toEqual([]);
    expect(snapshot.waveCompletedAt).toBeNull();
  });

  it("completes a project wave independently while another project still has running tasks", async () => {
    let clock = 0;
    const now = () => new Date(Date.UTC(2026, 11, 10, 9, 0, clock++)).toISOString();
    let stage: "both-running" | "a-done" | "a-restarted" | "all-done" = "both-running";
    const read = async (request: { status: string }) => {
      if (request.status === "PROCESS") {
        if (stage === "both-running") {
          return {
            data: {
              tasks_list: [
                runningTask(101, "2026-12-10T08:59:00.000Z", "project-a", "项目 A"),
                runningTask(201, "2026-12-10T08:59:10.000Z", "project-b", "项目 B"),
              ],
              page_info: { total_page: 1 },
            },
          };
        }
        if (stage === "a-done") {
          return {
            data: {
              tasks_list: [runningTask(201, "2026-12-10T08:59:10.000Z", "project-b", "项目 B")],
              page_info: { total_page: 1 },
            },
          };
        }
        if (stage === "a-restarted") {
          return {
            data: {
              tasks_list: [
                runningTask(102, "2026-12-10T09:00:30.000Z", "project-a", "项目 A"),
                runningTask(201, "2026-12-10T08:59:10.000Z", "project-b", "项目 B"),
              ],
              page_info: { total_page: 1 },
            },
          };
        }
        return { data: { tasks_list: [], page_info: { total_page: 1 } } };
      }
      if (request.status === "SUCCESS") {
        if (stage === "a-done" || stage === "a-restarted") {
          return {
            data: {
              tasks_list: [{ ...runningTask(101, "2026-12-10T08:59:00.000Z", "project-a", "项目 A"), status: "SUCCESS", progress: 100 }],
              page_info: { total_page: 1 },
            },
          };
        }
        if (stage === "all-done") {
          return {
            data: {
              tasks_list: [
                { ...runningTask(101, "2026-12-10T08:59:00.000Z", "project-a", "项目 A"), status: "SUCCESS", progress: 100 },
                { ...runningTask(102, "2026-12-10T09:00:30.000Z", "project-a", "项目 A"), status: "SUCCESS", progress: 100 },
                { ...runningTask(201, "2026-12-10T08:59:10.000Z", "project-b", "项目 B"), status: "SUCCESS", progress: 100 },
              ],
              page_info: { total_page: 1 },
            },
          };
        }
      }
      return { data: { tasks_list: [], page_info: { total_page: 1 } } };
    };

    const monitor = new AccountGenerationMonitor(read, () => undefined, 600_000, now);

    const s1 = await monitor.start();
    monitor.stop();
    expect(s1.runningCount).toBe(2);
    expect(s1.waveCompletedAt).toBeNull();
    expect(s1.projectWaves["project-a"]).toMatchObject({ runningCount: 1, waveCompletedAt: null });
    expect(s1.projectWaves["project-b"]).toMatchObject({ runningCount: 1, waveCompletedAt: null });

    stage = "a-done";
    const s2 = await monitor.start();
    monitor.stop();
    expect(s2.runningCount).toBe(1);
    expect(s2.waveCompletedAt).toBeNull();
    expect(s2.projectWaves["project-a"]?.runningCount).toBe(0);
    expect(s2.projectWaves["project-a"]?.waveCompletedAt).toBeTruthy();
    expect(s2.projectWaves["project-b"]).toMatchObject({ runningCount: 1, waveCompletedAt: null });

    const firstACompletedAt = s2.projectWaves["project-a"]!.waveCompletedAt!;

    stage = "a-restarted";
    const s3 = await monitor.start();
    monitor.stop();
    expect(s3.projectWaves["project-a"]).toMatchObject({ runningCount: 1, waveCompletedAt: null });
    expect(s3.projectWaves["project-b"]).toMatchObject({ runningCount: 1, waveCompletedAt: null });

    stage = "all-done";
    const s4 = await monitor.start();
    monitor.stop();
    expect(s4.runningCount).toBe(0);
    expect(s4.waveCompletedAt).toBeTruthy();
    expect(s4.projectWaves["project-a"]?.runningCount).toBe(0);
    expect(s4.projectWaves["project-a"]?.waveCompletedAt).toBeTruthy();
    expect(s4.projectWaves["project-a"]?.waveCompletedAt).not.toBe(firstACompletedAt);
    expect(s4.projectWaves["project-b"]?.runningCount).toBe(0);
    expect(s4.projectWaves["project-b"]?.waveCompletedAt).toBeTruthy();
  });
});

