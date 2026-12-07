import type { PublicPortraitPage, PublicPortraitPageInput, PlatformPortrait } from "../shared/contracts";

export interface PublicPortraitBrowserState {
  portraits: PlatformPortrait[];
  total: number | null;
  nextCursor: string | null;
  loading: boolean;
  loaded: boolean;
  error: unknown;
}
const empty = (): PublicPortraitBrowserState => ({ portraits: [], total: null, nextCursor: null, loading: false, loaded: false, error: null });

/** One read at a time. Obsolete searches/targets never publish results, and
 * typing while a read is in flight coalesces to the latest queued search. */
export class PublicPortraitBrowser {
  state = empty();
  private generation = 0;
  private target = "";
  private projectId: string | null = null;
  private keyword = "";
  private queue: Promise<void> = Promise.resolve();
  constructor(private read: (projectId: string, input: PublicPortraitPageInput) => Promise<PublicPortraitPage>,
    private changed: (state: PublicPortraitBrowserState) => void) {}
  select(projectId: string | null, keyword: string, identity = ""): void {
    const normalized = keyword.trim(), target = JSON.stringify([projectId, normalized, identity]);
    if (this.target === target) return;
    this.target = target; this.projectId = projectId; this.keyword = normalized; this.generation++;
    this.state = empty(); this.changed(this.state);
    if (projectId) this.enqueue();
  }
  more(): void {
    if (this.state.loading || !this.state.nextCursor) return;
    this.enqueue(this.state.nextCursor);
  }
  retry(): void {
    if (this.state.loading || !this.state.error) return;
    this.enqueue(this.state.nextCursor ?? undefined);
  }
  private enqueue(afterPortraitId?: string): void {
    const generation = this.generation, projectId = this.projectId, keyword = this.keyword;
    if (!projectId) return;
    this.state = { ...this.state, loading: true, error: null }; this.changed(this.state);
    this.queue = this.queue.then(async () => {
      if (generation !== this.generation) return;
      try {
        const page = await this.read(projectId, { ...(keyword ? { keyword } : {}), ...(afterPortraitId ? { afterPortraitId } : {}) });
        if (generation !== this.generation) return;
        if (afterPortraitId && this.state.total !== page.total
          || page.hasMore !== Boolean(page.nextCursor) || page.nextCursor === afterPortraitId
          || page.portraits.some(row => row.ownerType !== "public")
          || page.portraits.some(row => this.state.portraits.some(old => old.id === row.id)))
          throw new Error("公共人像分页已变化，请关闭公共库后重新打开；已载入素材保留");
        this.state = { portraits: [...this.state.portraits, ...page.portraits], total: page.total,
          nextCursor: page.nextCursor, loading: false, loaded: true, error: null };
      } catch (error) {
        if (generation !== this.generation) return;
        this.state = { ...this.state, loading: false, error };
      }
      this.changed(this.state);
    });
  }
}
