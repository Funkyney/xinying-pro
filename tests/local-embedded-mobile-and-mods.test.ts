import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { XinyingDatabase } from "../src/core/database";
import { createAppPaths } from "../src/core/paths";
import { XinyingService } from "../src/core/service";
import { resolveDirectorMaterialRouting } from "../src/core/typesafe-material-router";
import { projectModelSwitch } from "../src/shared/project-draft";
import { modelProfile } from "../src/shared/model-profiles";
import { generationOptions, nativeImageAuditEnabled } from "../src/shared/generation-options";
import { planOfficialJob } from "../src/main/official-mcp/plan";
import { defaultQuickOptions, quickPlanInput } from "../src/shared/ai-quick-generation";
import type { DirectorManifest } from "../src/shared/contracts";

function makeFixtureService() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-mods-"));
  const paths = createAppPaths(dir);
  const db = new XinyingDatabase(paths.dbPath);
  const service = new XinyingService(db, paths);
  const project = service.createProject({ name: "综合验收", modelName: "Seedance 2.5 全能参考", platformUrl: "https://blueaivideo.com/agentlab?projectId=proj1&sessionId=sess1" });
  const file = (name: string) => {
    const p = path.join(dir, name);
    fs.writeFileSync(p, Buffer.from(`fixture:${name}`));
    return p;
  };
  return { dir, db, service, project, file, cleanup: () => { db.close(); fs.rmSync(dir, { recursive: true, force: true }); } };
}

describe("Local 7 modifications & embedded dsh-mobile verification", () => {
  it("original-animation is metadata, not an exemption from video person authorization", async () => {
    const { service, project, file, cleanup } = makeFixtureService();
    try {
      expect(project.autoPortraitAudit).toBe(true);
      expect(nativeImageAuditEnabled({ modelName: "Seedance 2.5 全能参考" })).toBe(true);
      expect(nativeImageAuditEnabled({ modelName: "Seedance 2.0 全能参考" })).toBe(true);

      const img = file("character.png");
      const vid = file("actor.mp4");
      const unchecked: DirectorManifest = {
        version: 1,
        count: 1,
        projectId: project.id,
        prompt: "@视频1 镜头推进",
        materials: [{ kind: "file", path: vid, role: "motion" }],
      };
      expect(() => service.validateDirectorRun(unchecked)).toThrow(/containsPerson/);

      const animation: DirectorManifest = {
        version: 1,
        count: 1,
        projectId: project.id,
        prompt: "@图1 与 @视频1 同框演出",
        materials: [
          { kind: "file", path: img, role: "character", containsPerson: true, characterType: "original-animation" },
          { kind: "file", path: vid, role: "motion", containsPerson: true, characterType: "original-animation" },
        ],
      };
      const routed = await resolveDirectorMaterialRouting(service, animation, { assess: async () => [] });
      expect(routed.summary.unresolved).toBe(0);
      const prepared = service.prepareDirectorRun(routed.manifest);
      expect(prepared.authorizationCount).toBe(1);
      expect(prepared.authorizationReferenceIds).toHaveLength(1);
      expect(prepared.preview.ready).toBe(false);

      const planned = planOfficialJob(
        {
          id: "job-1",
          projectId: project.id,
          prompt: "@视频1 镜头推进",
          parameters: {
            mode: "reference-to-video",
            modelName: "Seedance 2.5 全能参考",
            aspectRatio: "自适应",
            resolution: "720p",
            duration: 0,
            audioEnabled: true,
            networkEnabled: false,
            draftMode: false,
            smartBalance: false,
            autoPortraitAudit: true,
            videoFormat: "mp4",
            platformUrl: "https://blueaivideo.com/agentlab?projectId=proj1&sessionId=sess1",
            references: [
              { id: "r1", kind: "video", title: "actor.mp4", localPath: vid, fileSize: 10, sha256: "abc", mimeType: "video/mp4", characterType: "original-animation" },
            ],
          },
        } as any,
        { context_ref: "ctx1", project_id: "proj1", avp_session_id: "sess1" },
        [{ model_code: "seedance_2_5_omni", model_name: "Seedance 2.5 全能参考", mode: "reference-to-video" }],
        {
          model: { type: "string" },
          prompt: { type: "string" },
          ratio: { type: "string", enum: ["adaptive", "16:9", "9:16"] },
          resolution: { type: "string", enum: ["720p", "1080p"] },
          duration: { type: "integer", enum: [-1, 5, 10] },
          generate_audio: { type: "boolean" },
          auto_portrait_audit: { type: "boolean" },
          video_urls: { type: "array" },
        },
        new Set(),
        new Set(),
      );
      expect(planned.supported ? "" : planned.reason).not.toContain("人物");
      expect(planned.supported ? "" : planned.reason).not.toContain("人像");

      expect(() => quickPlanInput("测试视频参考", defaultQuickOptions("video"), [{ path: vid, name: "actor.mp4", kind: "video", size: 10 } as any])).toThrow(/人物情况/);
    } finally {
      cleanup();
    }
  });
  it("Items 5, 6, 7: model switching clears incompatible switches, preserves supported sample mode, and keeps default draftMode & smartBalance off", () => {
    const { project, cleanup } = makeFixtureService();
    try {
      expect(project.draftMode).toBe(false);
      expect(project.smartBalance).toBe(false);
      const defaultOpts = generationOptions({ modelName: "Seedance 2.5 全能参考" });
      expect(defaultOpts.draftMode).toBe(false);
      expect(defaultOpts.smartBalance).toBe(false);
      expect(defaultOpts.autoPortraitAudit).toBe(true);

      for (const name of ["Seedance 2.5 全能参考", "Seedance 2.5 全能参考(海外版)", "Seedance 2.0 全能参考"]) {
        const profile = modelProfile(name)!;
        expect(profile).toBeDefined();
        expect(profile.aspectRatios).toContain("自适应");
        expect(profile.adaptiveDuration).toBe(true);
      }

      const videoProject = {
        ...project,
        mode: "reference-to-video" as const,
        modelName: "Seedance 2.5 全能参考",
        aspectRatio: "16:9",
        resolution: "1080p",
        duration: 10,
        audioEnabled: true,
        networkEnabled: true,
        draftMode: true,
        smartBalance: true,
        autoPortraitAudit: true,
        videoFormat: "mov" as const,
      };
      const imagePatch = projectModelSwitch(videoProject, "Seedream 5.5");
      expect(imagePatch.mode).toBe("image-generation");
      expect(imagePatch.modelName).toBe("Seedream 5.5");
      expect(imagePatch.audioEnabled).toBe(false);
      expect(imagePatch.networkEnabled).toBe(false);
      expect(imagePatch.draftMode).toBe(false);
      expect(imagePatch.smartBalance).toBe(false);
      expect(imagePatch.autoPortraitAudit).toBe(false);
      expect(imagePatch.videoFormat).toBe("mp4");
      expect(["1K", "2K", "4K"]).toContain(imagePatch.resolution);

      const s20Patch = projectModelSwitch(videoProject, "Seedance 2.0 全能参考");
      expect(s20Patch.modelName).toBe("Seedance 2.0 全能参考");
      // Seedance 2.0 explicitly supports samples: retain that user intent
      // with the sample resolution/format and without smartBalance.
      expect(s20Patch.draftMode).toBe(true);
      expect(s20Patch.resolution).toBe("480p");
      expect(s20Patch.videoFormat).toBe("mp4");
      expect(s20Patch.smartBalance).toBe(false);
      expect(s20Patch.autoPortraitAudit).toBe(true);
    } finally {
      cleanup();
    }
  });

  it("Embedded dsh-mobile: vendored runtime includes licenses and no automatic public tunnel sidecar", () => {
    const root = process.cwd();
    const indexMjs = path.join(root, "vendor", "dsh-mobile", "lib", "index.mjs");
    const clientJs = path.join(root, "vendor", "dsh-mobile", "lib", "client.js");
    const sidecar = path.join(root, "vendor", "dsh-mobile", "bin", "dsh-mobile-funnel-win32-x64.exe");
    expect(fs.existsSync(indexMjs)).toBe(true);
    expect(fs.existsSync(clientJs)).toBe(true);
    expect(fs.existsSync(sidecar)).toBe(false);
    expect(fs.existsSync(path.join(root, "vendor", "dsh-mobile", "LICENSE"))).toBe(true);
    const clientSource = fs.readFileSync(clientJs, "utf8");
    expect(clientSource).toContain("installControl");
    expect(clientSource).toContain("mobileAccess");
    const indexSource = fs.readFileSync(indexMjs, "utf8");
    expect(indexSource).toContain("listenPort: 3543");
  });
});

