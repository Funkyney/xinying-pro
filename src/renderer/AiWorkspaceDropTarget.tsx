import { useEffect, useId, useState, type DragEvent, type ReactNode } from "react";

// A drop only stages a native path. Directory validation and permission changes
// still belong to the existing, explicit Apply action in the main process.
export function AiWorkspaceDropTarget({ blocked, contextKey, onPath, onError, children }: {
  blocked: boolean;
  contextKey: string;
  onPath(path: string): void;
  onError(message: string): void;
  children: ReactNode;
}) {
  const [dragging, setDragging] = useState(false);
  const hintId = useId();
  useEffect(() => setDragging(false), [blocked, contextKey]);
  const over = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault(); event.stopPropagation();
    const files = event.dataTransfer.types.includes("Files") || event.dataTransfer.files.length > 0;
    event.dataTransfer.dropEffect = !blocked && files ? "copy" : "none";
    setDragging(!blocked && files);
  };
  return <div className="ai-workspace-drop-target" role="group" aria-label="拖入本地工作区目录" aria-describedby={hintId} data-dragging={dragging || undefined}
    onDragEnter={over} onDragOver={over}
    onDragLeave={event => {
      event.stopPropagation();
      if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) setDragging(false);
    }}
    onDrop={event => {
      event.preventDefault(); event.stopPropagation(); setDragging(false);
      if (blocked) return;
      const files = Array.from(event.dataTransfer.files);
      const itemCount = Array.from(event.dataTransfer.items ?? []).filter(item => item.kind === "file").length;
      if (files.length !== 1 || itemCount > 1) {
        onError(files.length > 1 || itemCount > 1 ? "每次只拖入一个工作区文件夹。参考素材请拖到消息输入区。" : "请从电脑拖入一个文件夹；网页链接和文字不会作为工作区路径。");
        return;
      }
      try {
        const path = window.xinying.ai.droppedFilePath(files[0]);
        if (!path || !path.trim() || path.length > 2048 || path.includes("\0") || !/^(?:[a-z]:[\\/]|\\\\|\/)/i.test(path)) {
          onError("无法取得本地路径，请使用“选择文件夹”或粘贴路径。"); return;
        }
        onPath(path);
      } catch {
        onError("无法取得本地路径，请使用“选择文件夹”或粘贴路径。");
      }
    }}>
    {children}
    <p id={hintId} className="ai-caption ai-workspace-drop-hint">{blocked ? "本地处理或文本编辑中，暂不能拖入替换目录。" : dragging ? "松开以填入路径 · 不会自动授权或上传" : "可拖入一个本地文件夹，点击应用后校验；参考文件请拖到消息输入区。"}</p>
  </div>;
}
