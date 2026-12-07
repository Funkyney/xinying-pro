import { websiteHistoryReadNotice, type WebsiteHistoryAccessState } from "../website-history-access";

/** Optional read-side availability is an actionable status, not a generation error. */
export function WebsiteHistoryReadNotice({ state, detail }: { state: WebsiteHistoryAccessState; detail: string }) {
  return <section className="project-conversation-notice website-history-read-notice" aria-label="官网历史读取状态">
    <p role="status">{websiteHistoryReadNotice(state)}</p>
    {state !== "login-required" && <details><summary>查看详情</summary><p>{detail}</p></details>}
  </section>;
}
