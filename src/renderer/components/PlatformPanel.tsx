import { useEffect, useRef, useState } from "react";
import { ExternalLink, RefreshCw, ShieldCheck } from "lucide-react";
import { InteractionGate, userFacingError } from "../interaction";

export const PLATFORM_BOTTOM_SAFE_AREA = 96;

export function fitPlatformPanelBounds(
  bounds: { x: number; y: number; width: number; height: number },
  viewport: { width: number; height: number },
) {
  const x = Math.max(0, Math.round(bounds.x));
  const y = Math.max(0, Math.round(bounds.y));
  return {
    x,
    y,
    width: Math.max(320, Math.round(Math.min(bounds.width, viewport.width - x))),
    height: Math.max(240, Math.round(Math.min(bounds.height, viewport.height - PLATFORM_BOTTOM_SAFE_AREA - y))),
  };
}

export function PlatformPanel() {
  const isMobileWeb = typeof document !== "undefined" && document.documentElement.dataset.xinyingMobile === "1";
  const containerRef = useRef<HTMLDivElement>(null);
  const refreshGateRef = useRef(new InteractionGate());
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (isMobileWeb) return;
    let active = true;
    void window.xinying.session.showPlatform().catch((cause) => {
      if (active) setError(userFacingError(cause));
    });
    const updateBounds = () => {
      const rect = containerRef.current?.getBoundingClientRect();
      if (!rect) return;
      void window.xinying.platformView.setBounds(fitPlatformPanelBounds(
        { x: rect.x, y: rect.y, width: rect.width, height: rect.height },
        { width: window.innerWidth, height: window.innerHeight },
      ));
    };
    const observer = new ResizeObserver(updateBounds);
    if (containerRef.current) observer.observe(containerRef.current);
    window.addEventListener("resize", updateBounds);
    updateBounds();
    return () => {
      active = false;
      observer.disconnect();
      window.removeEventListener("resize", updateBounds);
      void window.xinying.platformView.setVisible(false);
    };
  }, []);

  const refresh = async () => {
    if (!refreshGateRef.current.tryEnter()) return;
    setRefreshing(true);
    setError("");
    try {
      await window.xinying.session.reloadPlatform();
    } catch (cause) {
      setError(userFacingError(cause));
    } finally {
      refreshGateRef.current.leave();
      setRefreshing(false);
    }
  };

  if (isMobileWeb) {
    return (
      <div className="platform-page platform-page-mobile">
        <div className="platform-toolbar">
          <div>
            <span className="eyebrow">OFFICIAL WEB FALLBACK</span>
            <h1>心影原网页模式</h1>
          </div>
          <div className="toolbar-note"><ShieldCheck size={15} />仅在桌面端内嵌展示</div>
        </div>
        <section className="panel platform-mobile-notice">
          <div className="platform-mobile-notice-icon"><ExternalLink size={26} /></div>
          <h2>桌面端原生窗口功能</h2>
          <p>「原网页模式」依赖桌面端内置浏览器登录态，无法在手机浏览器内嵌套显示；此页面已自动隔离，不会遮挡桌面端主界面。</p>
          <p>如需在手机上直接访问心影官网，可点下方按钮在新标签页打开。</p>
          <div className="platform-mobile-notice-actions">
            <a className="button primary" href="https://www.blueaivideo.com/home" target="_blank" rel="noopener noreferrer">
              <ExternalLink size={16} />在浏览器中打开心影官网
            </a>
          </div>
        </section>
      </div>
    );
  }

  return (
    <div className="platform-page">
      <div className="platform-toolbar">
        <div>
          <span className="eyebrow">OFFICIAL WEB FALLBACK</span>
          <h1>心影原网页兼容模式</h1>
        </div>
        <div className="toolbar-note"><ShieldCheck size={15} />使用独立持久登录会话</div>
        <button className="button ghost" disabled={refreshing} onClick={() => void refresh()}><RefreshCw size={16} className={refreshing ? "spinning" : ""} />{refreshing ? "刷新中…" : "刷新"}</button>
      </div>
      {error && <div className="platform-inline-error" role="alert">{error}</div>}
      <div className="platform-container" ref={containerRef}>
        <div className="platform-placeholder"><ExternalLink size={28} /><span>正在加载心影官方页面…</span></div>
      </div>
    </div>
  );
}
