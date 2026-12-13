window.__ModuleLoader__.load({
	id: "@deepseek-ai/dsh-client-ui-layout",
	factory: (require) => {
		var module = { exports: {} };
		var exports = module.exports;
		Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });
		let react = require("react");
		// src/mobile-layout-attributes.ts
		/**
		* Root marker the dedicated layout publishes for its wide/narrow band.
		*
		* The band depends on the device screen size, which a media query cannot read,
		* so the layout decides it in JS and writes this attribute on `.dshm-shell`:
		* `"1"` docks the sidebar, anything else — `"0"`, or no marker — is the overlay
		* drawer. The stylesheet and the sidebar scroll adapter both follow the marker,
		* so the band has exactly one owner.
		*
		* This module stays free of imports: the dedicated layout bundle and the native
		* client bundle both use it, and neither should pull the other in.
		*/
		const WIDE_LAYOUT_ATTRIBUTE = "data-dshm-wide";
		// src/mobile-layout-messages.ts
		const MOBILE_LAYOUT_MESSAGES = Object.freeze({
			it: Object.freeze({
				closePanels: "Chiudi pannelli",
				workspaceNavigation: "Navigazione area di lavoro e sessioni",
				backToConversation: "Torna alla conversazione",
				composerRestore: "Mostra il campo di scrittura",
				resizeSidebar: "Ridimensiona la barra laterale",
				resizeRightbar: "Ridimensiona il pannello laterale"
			}),
			en: Object.freeze({
				closePanels: "Close panels",
				workspaceNavigation: "Workspace and session navigation",
				backToConversation: "Back to conversation",
				composerRestore: "Show composer",
				resizeSidebar: "Resize sidebar",
				resizeRightbar: "Resize panel"
			}),
			zh: Object.freeze({
				closePanels: "关闭浮层",
				workspaceNavigation: "工作区与会话导航",
				backToConversation: "返回会话",
				composerRestore: "展开输入框",
				resizeSidebar: "调整侧栏宽度",
				resizeRightbar: "调整右侧面板宽度"
			}),
			ja: Object.freeze({
				closePanels: "パネルを閉じる",
				workspaceNavigation: "ワークスペースとセッションのナビゲーション",
				backToConversation: "会話に戻る",
				composerRestore: "入力欄を表示",
				resizeSidebar: "サイドバーの幅を調整",
				resizeRightbar: "サイドパネルの幅を調整"
			}),
			ko: Object.freeze({
				closePanels: "패널 닫기",
				workspaceNavigation: "워크스페이스 및 세션 탐색",
				backToConversation: "대화로 돌아가기",
				composerRestore: "입력창 표시",
				resizeSidebar: "사이드바 너비 조정",
				resizeRightbar: "오른쪽 패널 너비 조정"
			}),
			es: Object.freeze({
				closePanels: "Cierra los paneles",
				workspaceNavigation: "Navegación del área de trabajo y las sesiones",
				backToConversation: "Vuelve a la conversación",
				composerRestore: "Muestra el campo de escritura",
				resizeSidebar: "Ajusta el ancho de la barra lateral",
				resizeRightbar: "Ajusta el ancho del panel lateral"
			}),
			fr: Object.freeze({
				closePanels: "Fermer les panneaux",
				workspaceNavigation: "Navigation dans l’espace de travail et les sessions",
				backToConversation: "Revenir à la conversation",
				composerRestore: "Afficher le champ de saisie",
				resizeSidebar: "Redimensionner la barre latérale",
				resizeRightbar: "Redimensionner le panneau latéral"
			}),
			de: Object.freeze({
				closePanels: "Panels schließen",
				workspaceNavigation: "Navigation in Arbeitsbereich und Sitzungen",
				backToConversation: "Zurück zur Unterhaltung",
				composerRestore: "Eingabefeld anzeigen",
				resizeSidebar: "Breite der Seitenleiste anpassen",
				resizeRightbar: "Breite des Seitenpanels anpassen"
			})
		});
		// src/composer-collapse.ts
		const COMPOSER_COLLAPSE_DEFAULTS = {
			enabled: false,
			collapseThresholdPx: 480,
			reverseResetPx: 80
		};
		/**
		* Track cumulative reading progress across scroll events. This is the only
		* collapse policy: a decision table plus accumulated progress, kept out of the
		* component so it stays testable without a DOM.
		*/
		var ComposerCollapseTracker = class {
			readingProgress = 0;
			reverseProgress = 0;
			state = "expanded";
			config;
			constructor(config) {
				this.config = config;
			}
			/** Whether the opt-in switch is currently on. */
			get enabled() {
				return this.config.enabled;
			}
			/** Update whether collapse is enabled (the user's settings toggle). */
			setEnabled(enabled) {
				this.config = {
					...this.config,
					enabled
				};
				if (!enabled) this.reset();
			}
			/**
			* Feed one scroll sample; returns the resulting presentation state.
			*
			* reverseResetPx is a deliberate dead zone: a collapsed composer stays
			* collapsed until the user scrolls back up at least that far, so a 1px jitter
			* does not flip the layout on every frame.
			*/
			sample(deltaY) {
				if (!this.config.enabled) {
					this.reset();
					return this.state;
				}
				if (this.state === "collapsed") {
					if (deltaY > 0) {
						this.reverseProgress = 0;
						return this.state;
					}
					this.reverseProgress += -deltaY;
					if (this.reverseProgress >= Math.max(this.config.reverseResetPx, 1)) this.reset();
					return this.state;
				}
				if (deltaY < 0) {
					this.readingProgress = Math.max(0, this.readingProgress + deltaY);
					this.reverseProgress = 0;
					return this.state;
				}
				this.readingProgress += deltaY;
				this.reverseProgress = 0;
				if (this.readingProgress >= this.config.collapseThresholdPx) this.state = "collapsed";
				return this.state;
			}
			/** User interacted with the composer (focus, tap, keyboard, draft): expand. */
			expand() {
				this.reset();
			}
			get stateValue() {
				return this.state;
			}
			/** @internal exposed for tests */
			progress() {
				return this.readingProgress;
			}
			reset() {
				this.state = "expanded";
				this.readingProgress = 0;
				this.reverseProgress = 0;
			}
		};
		const COMPOSER_COLLAPSE_EVENT = "dsh-mobile:composer-collapse-change";
		/** Read the persisted opt-in. Defaults to off; unreadable storage keeps it off. */
		function readComposerCollapseEnabled(storage) {
			try {
				const stored = (storage === void 0 ? globalThis.localStorage : storage)?.getItem("dsh-mobile.composer-collapse.enabled") ?? null;
				if (stored !== null) return stored === "true";
				return storage === void 0 ? false : false;
			} catch {
				return storage === void 0 ? false : false;
			}
		}
		/**
		* Subscribe to opt-in changes coming from either bundle. The listener is not
		* called with the initial value; read it once with readComposerCollapseEnabled().
		*/
		function subscribeComposerCollapseEnabled(listener) {
			const onStorage = (event) => {
				if (event.key !== null && event.key !== "dsh-mobile.composer-collapse.enabled") return;
				listener(readComposerCollapseEnabled());
			};
			const onCustom = (event) => {
				const detail = event.detail;
				listener(detail?.enabled ?? readComposerCollapseEnabled());
			};
			globalThis.addEventListener?.("storage", onStorage);
			globalThis.addEventListener?.(COMPOSER_COLLAPSE_EVENT, onCustom);
			return () => {
				globalThis.removeEventListener?.("storage", onStorage);
				globalThis.removeEventListener?.(COMPOSER_COLLAPSE_EVENT, onCustom);
			};
		}
		/** Apply the persisted opt-in onto a base config. */
		function composerCollapseConfigFrom(enabled, base = COMPOSER_COLLAPSE_DEFAULTS) {
			return {
				...base,
				enabled
			};
		}
		/**
		* 软键盘开合监听。
		* 键盘弹起（visualViewport 缩小）意味着用户要输入，应展开收起态。
		* 封装在这里而不是 layout，是为了让 layout 源码不含 visualViewport——
		* 那里只用 window.innerWidth 判宽屏，否则软键盘缩小可视视口会把手机误判成宽屏。
		*/
		function onViewportResize(handler) {
			const viewport = globalThis.visualViewport;
			if (viewport === null || viewport === void 0) return () => {};
			viewport.addEventListener("resize", handler);
			return () => {
				viewport.removeEventListener("resize", handler);
			};
		}
		const COLLAPSED_ATTRIBUTE = "data-dsh-mobile-composer-collapsed";
		const RESTORE_LABEL_PROPERTY = "--dshm-composer-restore-label";
		const CONVERSATION_SCROLL_SELECTOR = "[data-conversation-scroll]";
		const COMPOSER_CARD_SELECTOR$1 = "[data-composer-card]";
		const COMPOSER_EDITOR_SELECTOR$1 = `${COMPOSER_CARD_SELECTOR$1} :is([contenteditable="true"],[contenteditable="plaintext-only"],[contenteditable=""],textarea)`;
		/**
		* Install the reading-mode collapse. Opt-in through the persisted switch, off by
		* default; the composer and its draft stay owned by DSH, this only toggles a
		* presentation attribute on the document element.
		*/
		function installComposerReadingMode(options) {
			const doc = options.doc ?? globalThis.document;
			const root = doc.documentElement;
			const tracker = new ComposerCollapseTracker(composerCollapseConfigFrom(readComposerCollapseEnabled()));
			let collapsed = false;
			const view = doc.defaultView;
			const apply = (next) => {
				if (collapsed === next) return;
				collapsed = next;
				root.setAttribute(COLLAPSED_ATTRIBUTE, next ? "true" : "false");
			};
			const expand = () => {
				tracker.expand();
				apply(false);
			};
			root.style.setProperty(RESTORE_LABEL_PROPERTY, JSON.stringify(options.restoreLabel));
			const scroller = () => {
				const found = doc.querySelector(CONVERSATION_SCROLL_SELECTOR);
				return found instanceof (view?.HTMLElement ?? Object) ? found : void 0;
			};
			let lastTop = scroller()?.scrollTop ?? 0;
			let rafPending = false;
			const sample = () => {
				rafPending = false;
				const port = scroller();
				if (port === void 0) return;
				const top = port.scrollTop;
				const delta = top - lastTop;
				lastTop = top;
				if (busy()) {
					expand();
					return;
				}
				apply(tracker.sample(delta) === "collapsed");
			};
			const onScroll = (event) => {
				const target = event.target;
				if (target === null || !target.hasAttribute?.(CONVERSATION_SCROLL_SELECTOR.slice(1, -1))) return;
				if (rafPending) return;
				rafPending = true;
				if (view === null) {
					sample();
					return;
				}
				view.requestAnimationFrame(sample);
			};
			const busy = () => {
				if (options.isRunning()) return true;
				const card = doc.querySelector(COMPOSER_CARD_SELECTOR$1);
				const editor = card?.querySelector(COMPOSER_EDITOR_SELECTOR$1) ?? null;
				if (editor === null) return false;
				const phase = editor.dataset.phase ?? "";
				if (phase !== "" && phase !== "plain") return true;
				const focused = doc.activeElement;
				if (focused !== null && card !== null && card.contains(focused)) return true;
				return (editor.value ?? editor.textContent ?? "").trim() !== "";
			};
			const guard = () => {
				if (busy()) expand();
			};
			const onPointerDown = (event) => {
				if (!collapsed) return;
				const target = event.target;
				if (target === null || !(target instanceof (view?.Element ?? Object))) return;
				if (target.closest(COMPOSER_CARD_SELECTOR$1) === null) return;
				expand();
			};
			const onFocusIn = () => {
				expand();
			};
			let observed = [];
			const observeCards = () => {
				const cards = [...doc.querySelectorAll(COMPOSER_CARD_SELECTOR$1)];
				if (cards.length === observed.length && cards.every((card, index) => card === observed[index])) return;
				observer.disconnect();
				for (const card of cards) observer.observe(card, {
					childList: true,
					subtree: true,
					characterData: true,
					attributes: true,
					attributeFilter: ["data-phase"]
				});
				observed = cards;
			};
			const observer = new ((view?.MutationObserver) ?? MutationObserver)(() => {
				observeCards();
				guard();
			});
			observeCards();
			doc.addEventListener("scroll", onScroll, {
				passive: true,
				capture: true
			});
			doc.addEventListener("pointerdown", onPointerDown, true);
			doc.addEventListener("focusin", onFocusIn, true);
			const stopPreference = subscribeComposerCollapseEnabled((enabled) => {
				tracker.setEnabled(enabled);
				if (!enabled) expand();
			});
			const stopViewport = onViewportResize(onFocusIn);
			return {
				expand,
				dispose() {
					doc.removeEventListener("scroll", onScroll, { capture: true });
					doc.removeEventListener("pointerdown", onPointerDown, true);
					doc.removeEventListener("focusin", onFocusIn, true);
					stopViewport();
					stopPreference();
					observer.disconnect();
					root.style.removeProperty(RESTORE_LABEL_PROPERTY);
					apply(false);
				}
			};
		}
		/**
		* Whether the active session is streaming a reply. A running reply is not a
		* composer phase: `data-phase` returns to `plain` as soon as the submission is
		* accepted, so this flag is the only truthful signal for the streaming window.
		*/
		function selectActiveSessionRunning(state) {
			const current = state.current;
			return current !== void 0 && state.byId[current]?.running === true;
		}
		// src/session-prefetch.ts
		const SESSION_PREFETCH_DEFAULTS = {
			enabled: false,
			settleMs: 1500,
			cooldownMs: 6e4,
			timeoutMs: 2e4,
			maxTargetsPerSwitch: 1
		};
		/**
		* Storage key for the opt-in switch.
		*
		* The setting row lives in the client bundle while the tracker lives in the
		* layout bundle (tsdown.config.ts emits them separately and inlines this module
		* into each), so a module-level singleton cannot carry the value across. The
		* layout bundle owns the persisted state instead; the row notifies it through
		* both the storage event (other tabs) and a custom event (same page).
		*/
		const SESSION_PREFETCH_STORAGE_KEY = "dsh-mobile.session-prefetch.enabled";
		const SESSION_PREFETCH_EVENT = "dsh-mobile:session-prefetch-change";
		/** Read the persisted opt-in. Defaults to off; unreadable storage keeps it off. */
		function readSessionPrefetchEnabled(storage) {
			try {
				return (storage ?? globalThis.localStorage)?.getItem(SESSION_PREFETCH_STORAGE_KEY) === "true";
			} catch {
				return false;
			}
		}
		/**
		* Subscribe to opt-in changes coming from either bundle. The listener is not
		* called with the initial value; read it once with readSessionPrefetchEnabled().
		*/
		function subscribeSessionPrefetchEnabled(listener) {
			const onStorage = (event) => {
				if (event.key !== null && event.key !== "dsh-mobile.session-prefetch.enabled") return;
				listener(readSessionPrefetchEnabled());
			};
			const onCustom = (event) => {
				const detail = event.detail;
				listener(detail?.enabled ?? readSessionPrefetchEnabled());
			};
			globalThis.addEventListener?.("storage", onStorage);
			globalThis.addEventListener?.(SESSION_PREFETCH_EVENT, onCustom);
			return () => {
				globalThis.removeEventListener?.("storage", onStorage);
				globalThis.removeEventListener?.(SESSION_PREFETCH_EVENT, onCustom);
			};
		}
		/** Apply the persisted opt-in onto a base config. */
		function sessionPrefetchConfigFrom(enabled, base = SESSION_PREFETCH_DEFAULTS) {
			return {
				...base,
				enabled
			};
		}
		/** In-memory per-session cooldown ledger plus MRU switch tracking (pure). */
		var SessionPrefetchTracker = class {
			config;
			clock;
			cooldownUntil = /* @__PURE__ */ new Map();
			previousSession;
			lastSwitchAt = 0;
			constructor(config, clock = { now: () => Date.now() }) {
				this.config = config;
				this.clock = clock;
			}
			/** The effective opt-in this tracker was built with (read-only, for rebuilds). */
			get enabled() {
				return this.config.enabled;
			}
			/** Record that the UI switched to `sessionId`; returns the switch outcome. */
			switchTo(sessionId) {
				if (sessionId === "") return {
					action: "skip",
					reason: "no-previous"
				};
				const previous = this.previousSession;
				this.previousSession = sessionId;
				this.lastSwitchAt = this.clock.now();
				if (previous === void 0) return {
					action: "skip",
					reason: "no-previous"
				};
				if (previous === sessionId) return {
					action: "skip",
					reason: "same-session"
				};
				if (!this.config.enabled) return {
					action: "skip",
					reason: "disabled"
				};
				const cooldownUntil = this.cooldownUntil.get(previous) ?? 0;
				if (this.clock.now() < cooldownUntil) return {
					action: "skip",
					reason: "cooldown"
				};
				this.cooldownUntil.set(previous, this.clock.now() + this.config.cooldownMs);
				return {
					action: "warm",
					target: previous
				};
			}
			/** Whether the switch already passed the settle window (pure predicate). */
			settled(now = this.clock.now()) {
				return now - this.lastSwitchAt >= this.config.settleMs;
			}
			/** Forget state (used when the client unmounts). */
			reset() {
				this.cooldownUntil.clear();
				this.previousSession = void 0;
				this.lastSwitchAt = 0;
			}
		};
		/**
		* Fire a read-only `session/projections` prefetch, silently ignoring failures.
		*
		* The upstream RPC takes a single `request` parameter and the gateway validates
		* wire names exactly (`assertExactArguments`), so the envelope must be
		* `payload.args.request.sessionId` — the same shape every other call site in
		* this repo uses (scripts/smoke-client-module-settings.mjs, smoke-draft-transfer.mjs).
		* A bare `args.sessionId` is rejected with `gateway/arguments-invalid`.
		*/
		function prefetchSession(request, sessionId, timeoutMs) {
			const controller = new AbortController();
			const timer = setTimeout(() => controller.abort(), timeoutMs);
			(async () => {
				try {
					if (!(await request("/api/session/projections", {
						method: "POST",
						headers: { "content-type": "application/json" },
						body: JSON.stringify({
							type: "client-request",
							rpcId: prefetchRpcId(),
							method: "session/projections",
							payload: { args: { request: { sessionId } } }
						}),
						signal: controller.signal
					})).ok) return;
				} catch {} finally {
					clearTimeout(timer);
				}
			})();
			return () => {
				controller.abort();
				clearTimeout(timer);
			};
		}
		/** Unique per attempt; the upstream does not document a format, so prefer a real UUID. */
		function prefetchRpcId() {
			const cryptoApi = globalThis.crypto;
			if (cryptoApi?.randomUUID !== void 0) return cryptoApi.randomUUID();
			return `dsh-mobile-prefetch-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
		}
		// src/mobile-layout.ts
		/** Whether an optional service value supports the public right-Sidebar controls. */
		function isSidebarRightControl(value) {
			if (typeof value !== "object" || value === null) return false;
			const candidate = value;
			return typeof candidate.isExpanded === "function" && typeof candidate.toggleExpanded === "function";
		}
		/**
		* Viewport width at which the dedicated layout treats the sidebar as a
		* persistent desktop panel instead of an overlay drawer. Narrow screens
		* keep the overlay behavior byte-for-byte.
		*/
		const WIDE_LAYOUT_MIN_WIDTH_PX = 900;
		/**
		* Shorter-side floor for the persistent sidebar, measured on the *device*: a
		* landscape phone is wider than the width threshold while its screen's short
		* side is still a phone's. Docking a 932x430 phone hid the conversation behind a
		* permanent rail and removed the panel return bar, so width alone is not enough
		* evidence of a tablet-sized viewport.
		*
		* The measurement must come from `screen`, not the viewport: a Pad 9 Pro Max in
		* landscape (1363x860 viewport, 1364x909 screen) reports `innerHeight: 441`
		* while the soft keyboard is open, and a viewport-height floor would flip a
		* docked tablet into the drawer layout mid-sentence.
		*/
		const WIDE_LAYOUT_MIN_SHORTER_SIDE_PX = 600;
		/**
		* Narrow band that still has room for a folded 56px rail beside the
		* conversation: the narrow band just above the overlay query plus any narrow viewport
		* that is wide enough for the rail, such as a landscape phone.
		*/
		const FOLDED_RAIL_OFFSET_QUERY = "(min-width:769px)";
		const RIGHTBAR_MIN_WIDTH_PX = 300;
		const RIGHTBAR_MAX_WIDTH_PX = 460;
		const RIGHTBAR_CENTER_MIN_WIDTH_PX = 400;
		const RIGHTBAR_DEFAULT_RATIO = .45;
		const SIDEBAR_EXPANDED_WIDTH_PX = 340;
		const SIDEBAR_COLLAPSED_WIDTH_PX = 56;
		/**
		* Bounds for the wide band's draggable sidebar width.
		*
		* The docked sidebar was a fixed 340px column, so a wide window could not give
		* the conversation more room by narrowing it (#465). The floor keeps the
		* workspace rows readable and the ceiling stops the sidebar from swallowing the
		* conversation on a small tablet.
		*/
		const SIDEBAR_MIN_WIDTH_PX = 220;
		const SIDEBAR_MAX_WIDTH_PX = 520;
		/** localStorage key holding the user's dragged sidebar width, in CSS pixels. */
		const SIDEBAR_WIDTH_STORAGE_KEY = "dsh-mobile.sidebarWidth";
		/** Clamp a requested sidebar width into the supported range, ignoring garbage. */
		function resolveSidebarWidth(requested) {
			if (typeof requested !== "number" || !Number.isFinite(requested)) return SIDEBAR_EXPANDED_WIDTH_PX;
			return Math.min(520, Math.max(220, Math.round(requested)));
		}
		/**
		* Bounds for the docked right panel's draggable width.
		*
		* The docked panel was a fixed share of the viewport, so a wide window could not
		* give the conversation more room by narrowing it (#465). The floor keeps a file
		* preview readable and the ceiling keeps the conversation usable.
		*/
		const RIGHTBAR_MIN_DRAG_WIDTH_PX = 300;
		const RIGHTBAR_MAX_DRAG_WIDTH_PX = 760;
		/** localStorage key holding the user's dragged right-panel width, in CSS pixels. */
		const RIGHTBAR_WIDTH_STORAGE_KEY = "dsh-mobile.rightbarWidth";
		/** Clamp a requested right-panel width into the supported range, ignoring garbage. */
		function resolveRightbarWidth(requested) {
			if (typeof requested !== "number" || !Number.isFinite(requested)) return void 0;
			return Math.min(760, Math.max(300, Math.round(requested)));
		}
		/** Read the width the user last dragged the docked right panel to. */
		function readStoredRightbarWidth() {
			try {
				const raw = window.localStorage.getItem(RIGHTBAR_WIDTH_STORAGE_KEY);
				return resolveRightbarWidth(raw === null ? void 0 : Number(raw));
			} catch {
				return;
			}
		}
		/** Read the width the user last dragged the wide sidebar to. */
		function readStoredSidebarWidth() {
			try {
				const raw = window.localStorage.getItem(SIDEBAR_WIDTH_STORAGE_KEY);
				return resolveSidebarWidth(raw === null ? null : Number(raw));
			} catch {
				return SIDEBAR_EXPANDED_WIDTH_PX;
			}
		}
		/**
		* The device's shorter side in CSS pixels, independent of rotation and of the
		* soft keyboard. Falls back to the viewport only where `screen` reports nothing
		* usable (SSR, minimal DOM stubs).
		* @param screenWidth - `screen.width`, or `undefined` without a screen.
		* @param screenHeight - `screen.height`, or `undefined` without a screen.
		* @param viewportWidth - the viewport width, used for the fallback.
		* @param viewportHeight - the viewport height, used for the fallback.
		* @returns the shorter side in CSS pixels.
		*/
		function resolveDeviceShortSide(screenWidth, screenHeight, viewportWidth, viewportHeight) {
			return typeof screenWidth === "number" && typeof screenHeight === "number" && screenWidth > 0 && screenHeight > 0 ? Math.min(screenWidth, screenHeight) : Math.min(viewportWidth, viewportHeight);
		}
		/**
		* Whether the dedicated layout should dock the sidebar as a persistent column.
		* @param viewportWidth - the viewport width in CSS pixels; a narrow window is
		* never wide, whatever the screen behind it measures.
		* @param deviceShortSide - the device's shorter side, from {@link resolveDeviceShortSide}.
		* @returns whether the viewport and the device are both large enough.
		*/
		function isWideViewportLayout(viewportWidth, deviceShortSide) {
			return viewportWidth >= 900 && deviceShortSide >= 600;
		}
		/** Preserve a readable conversation width before turning a requested right track into a docked column. */
		function resolveMobileRightbarLayout(viewportWidth, wideViewport, sidebarOpen, track, fullscreen, sidebarWidth = SIDEBAR_EXPANDED_WIDTH_PX, rightbarWidth) {
			const overlayWidth = wideViewport ? Math.min(viewportWidth * .94, RIGHTBAR_MAX_WIDTH_PX) : viewportWidth;
			if (!track || fullscreen || !wideViewport) return Object.freeze({
				docked: false,
				width: overlayWidth
			});
			const dockedSidebarWidth = wideViewport && sidebarOpen ? resolveSidebarWidth(sidebarWidth) : SIDEBAR_COLLAPSED_WIDTH_PX;
			const available = Math.floor(viewportWidth - dockedSidebarWidth - RIGHTBAR_CENTER_MIN_WIDTH_PX);
			if (available < RIGHTBAR_MIN_WIDTH_PX) return Object.freeze({
				docked: false,
				width: overlayWidth
			});
			const preferred = resolveRightbarWidth(rightbarWidth) ?? Math.min(RIGHTBAR_MAX_WIDTH_PX, Math.max(RIGHTBAR_MIN_WIDTH_PX, Math.round(viewportWidth * RIGHTBAR_DEFAULT_RATIO)));
			return Object.freeze({
				docked: true,
				width: Math.min(preferred, available)
			});
		}
		/** Whether an overlay drawer needs the modal scrim without dimming a docked desktop panel. */
		function isMobileScrimOpen(sidebarOpen, detailsModalOpen, wideViewport) {
			return !wideViewport && sidebarOpen || detailsModalOpen;
		}
		/**
		* Query matching devices whose primary pointer cannot hover: the phones and
		* tablets where focusing an editor raises a soft keyboard the user did not ask
		* for. A desktop keeps stock behaviour because it has a real keyboard already.
		*/
		const TOUCH_PRIMARY_QUERY = "(hover: none), (pointer: coarse)";
		/** The stock composer wrapper, which owns everything the phone adapter edits. */
		const COMPOSER_CARD_SELECTOR = "[data-composer-card]";
		/** The composer's editing host, whichever contenteditable flavour it boots with. */
		const COMPOSER_EDITOR_SELECTOR = `${COMPOSER_CARD_SELECTOR} :is([contenteditable="true"],[contenteditable="plaintext-only"],[contenteditable=""])`;
		/** The composer's Add trigger, whose menu must open without summoning the IME. */
		const COMPOSER_COMMAND_TRIGGER_SELECTOR = `${COMPOSER_CARD_SELECTOR} button[aria-haspopup="listbox"]`;
		/**
		* Whether a focus target belongs to the composer, which owns its own keyboard
		* decision and must never be blurred by a suppression window.
		* @param target - the focus target, already narrowed to an element.
		* @returns whether the target sits inside the composer card.
		*/
		function isComposerOwnedFocus(target) {
			return target !== null && target.closest(COMPOSER_CARD_SELECTOR) !== null;
		}
		/**
		* Whether a click opens a different Session, rather than its menu or current row.
		* @param target - the click target in the workspace sidebar.
		* @returns whether the Session selection can change.
		*/
		function isSessionRowNavigation(target) {
			if (target === null) return false;
			const row = target.closest("[role=\"treeitem\"][aria-selected]");
			if (row === null || row.getAttribute("aria-selected") === "true") return false;
			const action = target.closest("button,[role=\"button\"]");
			return action === null || action === row;
		}
		/**
		* Decide how one pointer event changes the composer's soft keyboard.
		*
		* The Add button's own mousedown calls `keepDraftFocus`, which focuses the draft
		* on purpose so the caret survives the menu; on a phone that focus is what
		* raises the keyboard. `inputmode="none"` withholds the IME without moving focus
		* or the caret, so the menu, the caret, and the draft all keep stock behaviour.
		* @param target - the pointer target, already narrowed to an element.
		* @param touchPrimary - whether the device's primary pointer cannot hover.
		* @returns `withhold` for the Add trigger, `restore` for any other tap, and
		* `ignore` where no soft keyboard exists to withhold.
		*/
		function resolveComposerImePolicy(target, touchPrimary) {
			if (!touchPrimary || target === null) return "ignore";
			return target.closest(COMPOSER_COMMAND_TRIGGER_SELECTOR) === null ? "restore" : "withhold";
		}
		/**
		* Whether a tap landed on the stock Send, Queue, or Steer primary button.
		* Stop uses a square SVG; Add, attachment, and plugin buttons are separate actions.
		* @param target - the click target in the composer card.
		* @returns whether the enabled primary action carries the send arrow.
		*/
		function isComposerActionTap(target) {
			if (target === null) return false;
			const action = target.closest("button[class*=\"_primary\"]");
			return action !== null && action.closest(COMPOSER_CARD_SELECTOR) !== null && !action.hasAttribute("disabled") && action.getAttribute("aria-disabled") !== "true" && action.querySelector("svg path") !== null;
		}
		/** Text, reference chips, and the stock attachment rail all contribute to a draft. */
		function composerHasDraft(editor, card) {
			return (editor.textContent ?? "").replaceAll("​", "").trim() !== "" || editor.querySelector("[contenteditable=\"false\"],[data-lexical-decorator],img") !== null || card.querySelector("[data-slot=\"conversation.input.attachments\"] [role=\"group\"] > *") !== null;
		}
		/**
		* Collapse an on-screen keyboard after a trusted touch Send consumes the focused
		* draft. Consumption may be asynchronous; input, navigation, composition, or
		* another gesture cancels the observation. DSH owns optimistic sends and any
		* later failure restoration; this listener never submits or modifies the draft.
		* @param onConsumed - called immediately before blurring to suppress DSH autofocus.
		* @returns disposer for pointer, composition, focus, and draft observations.
		*/
		function installComposerSendKeyboardPolicy(onConsumed) {
			let touchButton = null;
			let cancelPending = () => {};
			const composing = /* @__PURE__ */ new WeakSet();
			let compositionEndedAt = -Infinity;
			const elementTarget = (target) => target instanceof Element ? target : null;
			const onPointerDown = (event) => {
				cancelPending();
				const target = elementTarget(event.target);
				touchButton = event.isTrusted && (event.pointerType === "touch" || event.pointerType === "pen") && isComposerActionTap(target) ? target?.closest("button") ?? null : null;
			};
			const onClick = (event) => {
				const action = touchButton;
				touchButton = null;
				const target = elementTarget(event.target);
				const active = document.activeElement;
				const nativeState = window.__DSH_MOBILE_KEYBOARD_STATE__;
				if (!event.isTrusted || event.detail === 0 || action === null || target?.closest("button") !== action || !isComposerActionTap(target) || !window.matchMedia("(hover: none), (pointer: coarse)").matches || window.__DSH_MOBILE_NATIVE__ !== void 0 && (nativeState?.noHardwareKeyboard !== true || nativeState.imeVisible !== true) || !(active instanceof HTMLElement) || !active.matches(COMPOSER_EDITOR_SELECTOR) || composing.has(active) || performance.now() - compositionEndedAt < 10) return;
				const editor = active;
				const composerCard = editor.closest(COMPOSER_CARD_SELECTOR);
				if (composerCard === null || action.closest(COMPOSER_CARD_SELECTOR) !== composerCard || !composerHasDraft(editor, composerCard)) return;
				const card = composerCard;
				const sessionOwner = card.closest("[data-conversation-session]");
				const sessionId = sessionOwner?.getAttribute("data-conversation-session");
				const currentEditor = () => editor.isConnected && editor.closest(COMPOSER_CARD_SELECTOR) === card && card.closest("[data-conversation-session]") === sessionOwner && sessionOwner?.getAttribute("data-conversation-session") === sessionId && document.activeElement === editor;
				cancelPending();
				let frame = 0;
				const observer = new MutationObserver(check);
				const expiry = window.setTimeout(() => {
					cancelPending();
				}, 3e4);
				cancelPending = () => {
					observer.disconnect();
					window.clearTimeout(expiry);
					window.cancelAnimationFrame(frame);
					cancelPending = () => {};
				};
				function check() {
					if (!currentEditor()) {
						cancelPending();
						return;
					}
					if (composerHasDraft(editor, card) || ["adjudicating", "submitting"].includes(editor.dataset.phase ?? "")) return;
					if (frame !== 0) return;
					frame = window.requestAnimationFrame(() => {
						frame = window.requestAnimationFrame(() => {
							frame = 0;
							if (!currentEditor() || composerHasDraft(editor, card) || ["adjudicating", "submitting"].includes(editor.dataset.phase ?? "")) return;
							cancelPending();
							onConsumed();
							editor.blur();
						});
					});
				}
				observer.observe(card, {
					childList: true,
					subtree: true,
					characterData: true,
					attributes: true,
					attributeFilter: ["data-phase", "contenteditable"]
				});
				frame = window.requestAnimationFrame(() => {
					frame = 0;
					check();
				});
			};
			const onCompositionStart = (event) => {
				const target = elementTarget(event.target);
				if (target !== null) composing.add(target);
				cancelPending();
			};
			const onCompositionEnd = (event) => {
				const target = elementTarget(event.target);
				if (target !== null) composing.delete(target);
				compositionEndedAt = performance.now();
			};
			const onTyping = () => {
				touchButton = null;
				cancelPending();
			};
			const onFocus = () => {
				cancelPending();
			};
			document.addEventListener("pointerdown", onPointerDown, true);
			document.addEventListener("click", onClick, true);
			document.addEventListener("compositionstart", onCompositionStart, true);
			document.addEventListener("compositionend", onCompositionEnd, true);
			document.addEventListener("keydown", onTyping, true);
			document.addEventListener("input", onTyping, true);
			document.addEventListener("focusin", onFocus, true);
			return () => {
				cancelPending();
				document.removeEventListener("pointerdown", onPointerDown, true);
				document.removeEventListener("click", onClick, true);
				document.removeEventListener("compositionstart", onCompositionStart, true);
				document.removeEventListener("compositionend", onCompositionEnd, true);
				document.removeEventListener("keydown", onTyping, true);
				document.removeEventListener("input", onTyping, true);
				document.removeEventListener("focusin", onFocus, true);
			};
		}
		/**
		* Close the details drawer from its scrim, collapsing the DSH 0.1.5 right
		* Sidebar first when that optional service owns the visible content.
		*/
		function closeDetailsFromScrim(sidebarRight, closeDetails) {
			if (isSidebarRightControl(sidebarRight) && sidebarRight.isExpanded()) sidebarRight.toggleExpanded();
			closeDetails();
		}
		/** The device and viewport facts the layout decision needs, read live. */
		function readViewport() {
			const width = window.innerWidth;
			const height = window.innerHeight;
			const screen = window.screen;
			return {
				width,
				height,
				shortSide: resolveDeviceShortSide(screen?.width, screen?.height, width, height)
			};
		}
		/**
		* Reads the live device and viewport; unknown environments (SSR, tests) stay
		* narrow. `screen` is what distinguishes a tablet from a landscape phone and
		* what keeps a docked tablet docked while its soft keyboard is open.
		*/
		function viewportIsWide() {
			if (typeof window === "undefined") return false;
			const viewport = readViewport();
			return isWideViewportLayout(viewport.width, viewport.shortSide);
		}
		/** Resolve the supported language used by the dedicated mobile layout. */
		function resolveMobileLayoutLanguage(documentLanguage, browserLanguages) {
			return [documentLanguage, ...browserLanguages].map((value) => value.trim().toLowerCase().split(/[-_]/u)[0]).find((value) => value === "it" || value === "en" || value === "zh" || value === "ja" || value === "ko" || value === "es" || value === "fr" || value === "de") ?? "en";
		}
		var MobileLayoutController = class {
			snapshot = Object.freeze({
				sidebarOpen: viewportIsWide(),
				sidebarWidth: readStoredSidebarWidth(),
				rightbarWidth: readStoredRightbarWidth(),
				detailsOpen: false,
				rightbarTrack: false,
				rightbarFullscreen: false,
				panelInfo: Object.freeze({ activePanelId: null })
			});
			listeners = /* @__PURE__ */ new Set();
			hasMainPanel;
			navigation = new AbortController();
			subscribe = (listener) => {
				this.listeners.add(listener);
				return () => {
					this.listeners.delete(listener);
				};
			};
			getSnapshot = () => this.snapshot;
			/**
			* The panel store on the layout service itself (`ctx.layout.panelInfo`),
			* mirroring the official LayoutController of DSH 0.1.7-rc.2+. The root hook
			* wired in `apply` feeds `usePanelInfo` rendering; rc.2 client plugins read
			* this service member directly. Without it `dsh-client-ui-plugin-manager`
			* fails activation on the dedicated mobile frontend ("web boot: 1 entry did
			* not activate") and `dsh-client-ui-open-in-app` throws the first time its
			* shortcut target runs.
			*/
			panelInfo = {
				getSnapshot: () => this.getSnapshot().panelInfo,
				subscribe: (listener) => this.subscribe(listener)
			};
			toggleSidebar() {
				this.update({ sidebarOpen: !this.snapshot.sidebarOpen });
			}
			/**
			* Record a right-panel width dragged by the user and keep it across sessions.
			* Only the docked panel can drag; the phone overlay keeps the viewport width.
			*/
			resizeRightbar(width) {
				const next = resolveRightbarWidth(width);
				if (next === void 0 || next === this.snapshot.rightbarWidth) return;
				this.update({ rightbarWidth: next });
				try {
					window.localStorage.setItem(RIGHTBAR_WIDTH_STORAGE_KEY, String(next));
				} catch {}
			}
			/**
			* Record a sidebar width dragged by the user and keep it across sessions.
			* Only the wide band can drag; the narrow drawer keeps its fixed width.
			*/
			resizeSidebar(width) {
				const next = resolveSidebarWidth(width);
				if (next === this.snapshot.sidebarWidth) return;
				this.update({ sidebarWidth: next });
				try {
					window.localStorage.setItem(SIDEBAR_WIDTH_STORAGE_KEY, String(next));
				} catch {}
			}
			openDetails() {
				this.update({ detailsOpen: true });
			}
			closeDetails() {
				this.update({
					detailsOpen: false,
					rightbarTrack: false,
					rightbarFullscreen: false
				});
			}
			closeSidebar() {
				this.update({ sidebarOpen: false });
			}
			/**
			* Invalidate the previous navigation and hand back a fresh signal. The
			* workspace controller wraps this around "open a workspace" and "fork a
			* session" (dsh-client-ui-workspace) — the path behind the sidebar's
			* new-session button. Without it startSession throws inside a
			* `.catch(reason => console.warn('new session failed:', reason))`, so the
			* button silently did nothing.
			*/
			beginNavigation() {
				this.navigation.abort();
				this.navigation = new AbortController();
				return this.navigation.signal;
			}
			/** Invalidate pending navigations when this layout unloads. */
			dispose() {
				this.navigation.abort();
			}
			/** Bind panel validation to the live slot registry owned by this application. */
			bindMainPanelRegistry(hasMainPanel) {
				this.hasMainPanel = hasMainPanel;
				return () => {
					if (this.hasMainPanel === hasMainPanel) this.hasMainPanel = void 0;
				};
			}
			/** Preserve the native seat's distinction between a docked track and fullscreen. */
			openRightbar(track = true, fullscreen = false) {
				this.update({
					detailsOpen: true,
					rightbarTrack: track,
					rightbarFullscreen: fullscreen
				});
			}
			/** Hide the right panel. */
			closeRightbar() {
				this.closeDetails();
			}
			/**
			* Select the main panel rendered in the center column; null means the
			* conversation. Mirrors the official LayoutController so the `panelInfo`
			* root hook stays truthful. Selecting a panel while the narrow overlay
			* drawer covers the center column dismisses that drawer — the user asked to
			* see the panel, not the navigation over it — while a docked wide sidebar
			* stays open.
			*/
			selectPanel(panelId) {
				if (panelId !== null && this.hasMainPanel?.(panelId) !== true) throw new Error(`layout.selectPanel: main panel "${panelId}" is not registered`);
				this.navigation.abort();
				const dismissDrawer = this.snapshot.sidebarOpen && !viewportIsWide();
				const samePanel = this.snapshot.panelInfo.activePanelId === panelId;
				if (!dismissDrawer && samePanel) return;
				this.update({
					...dismissDrawer ? { sidebarOpen: false } : {},
					...samePanel ? {} : { panelInfo: Object.freeze({ activePanelId: panelId }) }
				});
			}
			/** Drop a selected panel once no main-slot entry declares it. */
			retainMainPanels(panelIds) {
				const active = this.snapshot.panelInfo.activePanelId;
				if (active !== null && !panelIds.includes(active)) this.update({ panelInfo: Object.freeze({ activePanelId: null }) });
			}
			update(next) {
				const snapshot = Object.freeze({
					...this.snapshot,
					...next
				});
				if (snapshot.sidebarOpen === this.snapshot.sidebarOpen && snapshot.sidebarWidth === this.snapshot.sidebarWidth && snapshot.rightbarWidth === this.snapshot.rightbarWidth && snapshot.detailsOpen === this.snapshot.detailsOpen && snapshot.rightbarTrack === this.snapshot.rightbarTrack && snapshot.rightbarFullscreen === this.snapshot.rightbarFullscreen && snapshot.panelInfo === this.snapshot.panelInfo) return;
				this.snapshot = snapshot;
				for (const listener of this.listeners) listener();
			}
		};
		var ThemePresenter = class {
			appliedTokens = [];
			meta = document.createElement("meta");
			constructor() {
				this.meta.name = "theme-color";
			}
			apply(snapshot) {
				const scheme = snapshot.active.colorScheme;
				document.documentElement.style.colorScheme = scheme;
				document.body.toggleAttribute("data-ds-dark-theme", scheme === "dark");
				for (const name of this.appliedTokens) document.body.style.removeProperty(name);
				this.appliedTokens = [];
				for (const [name, value] of Object.entries(snapshot.active.tokens)) {
					document.body.style.setProperty(name, value);
					this.appliedTokens.push(name);
				}
				this.meta.content = getComputedStyle(document.body).backgroundColor;
				if (!this.meta.isConnected) document.head.append(this.meta);
			}
			dispose() {
				document.documentElement.style.removeProperty("color-scheme");
				document.body.removeAttribute("data-ds-dark-theme");
				for (const name of this.appliedTokens) document.body.style.removeProperty(name);
				this.meta.remove();
			}
		};
		const MOBILE_LAYOUT_STYLES = `
html,body,#root{width:100%;height:100%;overflow:hidden}
/* Definite height bounds the transcript on engines without dvh. Isolation keeps
   shell descendants below positive-z-index portals attached to document.body. */
.dshm-shell{-webkit-text-size-adjust:100%;text-size-adjust:100%;position:relative;isolation:isolate;display:grid;grid-template-rows:minmax(0,1fr);width:100%;height:100%;height:100dvh;min-width:0;overflow:hidden;background:var(--dsw-alias-bg-base,#fff)}
/* The mobile root owns its Grid geometry. Layered important rules keep broad
   unlayered skin rules from collapsing virtualized views to the header height.
   The wide/narrow band is the root attribute, not a media query: the decision
   needs the device screen size, which a media query cannot read. */
@layer dsh-mobile-layout{
.dshm-shell{display:grid!important;grid-template-rows:minmax(0,1fr)!important;grid-template-columns:minmax(0,1fr)!important}
.dshm-shell[${WIDE_LAYOUT_ATTRIBUTE}="1"]{grid-template-columns:auto minmax(0,1fr)!important}
.dshm-shell[${WIDE_LAYOUT_ATTRIBUTE}="1"][data-rightbar-docked=true]{grid-template-columns:auto minmax(0,1fr) var(--dshm-rightbar-width)!important}
}
.dshm-main{grid-area:1/1;position:relative;display:flex;flex-direction:column;min-width:0;min-height:0;margin-right:0;overflow:hidden}
.dshm-mainContent{position:relative;flex:1;min-width:0;min-height:0;overflow:hidden}
.dshm-shell[data-rightbar-docked=true] .dshm-main{margin-right:0}
.dshm-shell[data-rightbar-docked=true] .dshm-details{position:relative;grid-area:1/3;inset:auto;transform:none;width:var(--dshm-rightbar-width);max-width:var(--dshm-rightbar-width);box-shadow:none;padding-top:0}
/* Draw above the native absolute panel without consuming its width or
   intercepting controls; only docked mode needs this column separator. */
.dshm-shell[data-rightbar-docked=true] .dshm-details::after{content:"";position:absolute;inset:0 auto 0 0;width:.5px;background:var(--dsw-alias-border-l4);z-index:11;pointer-events:none}
/* A docked panel can be dragged wider or narrower instead of holding one share
   of the viewport (#465). The handle sits on the divider it already draws. */
.dshm-rightbarResize{display:none}
.dshm-shell[data-rightbar-docked=true] .dshm-details[data-open=true]>.dshm-rightbarResize{display:block;position:absolute;top:0;left:0;z-index:12;box-sizing:border-box;width:9px!important;height:100%!important;padding:0;border:0;background:transparent;cursor:col-resize;touch-action:none}
.dshm-rightbarResize::after{position:absolute;inset:0 4px;content:"";border-radius:999px;background:transparent;transition:background-color 120ms ease}
.dshm-rightbarResize:hover::after,.dshm-rightbarResize:focus-visible::after,.dshm-rightbarResize[data-resizing=true]::after{background:var(--dsw-alias-label-primary-bluish,#2563eb);opacity:.55}
.dshm-rightbarResize:focus-visible{outline:none}
.dshm-shell[data-rightbar-docked=true] .dshm-details[data-resizing=true]{transition:none}
/* The native panel paints itself at 100vw in fullscreen mode. Inside the
   docked overlay (94vw/460px, overflow:hidden) that layout was clipped to the
   right edge of the track, so the header slid out of view and the body showed
   only clipped line tails. A fullscreen panel owns the whole viewport. */
.dshm-shell[data-rightbar-fullscreen=true] .dshm-details{inset:0;width:100vw;max-width:100vw;box-shadow:none}
.dshm-main>*,.dshm-main>*>*{min-width:0}
/* The drawer's width is deliberately not transitioned. Animating the width
   reflows the whole sidebar subtree on every frame — a virtualized session list
   plus workspace rows — which is what made opening the sidebar feel sluggish on
   phones since 0.1.0. The width snaps to its final value and the motion comes
   from the content slide and the shadow, which the compositor can handle. */
.dshm-drawer{position:fixed;z-index:70;inset:0 auto 0 0;box-sizing:border-box;width:56px;max-width:100%;padding-top:env(safe-area-inset-top);overflow:hidden;background-color:Canvas;background-image:linear-gradient(var(--dsw-alias-bg-layer-1,#f8fafc),var(--dsw-alias-bg-layer-1,#f8fafc));box-shadow:none;transition:box-shadow 240ms ease}
.dshm-drawer[data-open=true]{width:min(88vw,340px);box-shadow:18px 0 46px rgb(15 23 42 / 18%)}
.dshm-drawer[data-open=false]{pointer-events:auto;visibility:visible}
/* Slide the sidebar content only while opening or closing. A resting transform
   would make this child the containing block for stock fixed-position surfaces
   inside the sidebar and let the drawer's overflow clip them (issue #413: the
   Cordis plugin panel anchors itself to the viewport to escape that clip). */
.dshm-drawer>*{width:100%!important;height:100%!important;opacity:.94;transition:opacity 160ms ease-out}
.dshm-drawer[data-open=true]>*{opacity:1;animation:dshm-drawer-slide-open 220ms cubic-bezier(.22,1,.36,1)}
.dshm-drawer[data-open=false]>*{width:56px!important;animation:dshm-drawer-slide-closed 220ms cubic-bezier(.22,1,.36,1)}
@keyframes dshm-drawer-slide-open{from{transform:translateX(-6px)}to{transform:translateX(0)}}
@keyframes dshm-drawer-slide-closed{from{transform:translateX(0)}to{transform:translateX(-6px)}}
/* The Cordis plugin panel opens from the sidebar footer as a stock fixed surface
   (position:fixed, width:420px, anchored from its trigger) so the sidebar's
   overflow cannot clip it. On phones the drawer must give it real containment:
   span the viewport instead of the desktop width, sit above our drawer but below
   the stock floating slot layer (300), and cap the height so its body scrolls
   (issue #413). */
.dshm-shell:not([${WIDE_LAYOUT_ATTRIBUTE}="1"]) [data-cordis-panel]{position:fixed!important;inset:auto 8px max(8px,env(safe-area-inset-bottom)) 8px!important;width:auto!important;max-width:min(420px,calc(100vw - 16px))!important;max-height:min(60vh,calc(100dvh - 96px))!important;overflow-y:auto!important;z-index:210!important}
/* Folded icon rail: on narrow viewports the drawer is fixed, so give the main
   content the same 56px offset the wide grid already provides. The width floor
   keeps phone-width headers on their own inset; the band itself is the root
   attribute, so a landscape phone gets the offset too. The drawer's folded state
   owns this offset independently of nested-pane markers. */
@media${FOLDED_RAIL_OFFSET_QUERY}{.dshm-shell:not([${WIDE_LAYOUT_ATTRIBUTE}="1"]):has(.dshm-drawer[data-open=false]:not([data-right-modal=true])) .dshm-main{margin-left:56px}}
/* display:none also suppresses fixed descendants installed by the phone adapter. */
.dshm-drawer[data-right-modal=true]{display:none!important}
.dshm-details{position:fixed;z-index:80;inset:0 0 0 auto;box-sizing:border-box;width:min(94vw,460px);max-width:100%;padding-top:env(safe-area-inset-top);overflow:hidden;background-color:Canvas;background-image:linear-gradient(var(--dsw-alias-bg-layer-1,#fff),var(--dsw-alias-bg-layer-1,#fff));box-shadow:-18px 0 46px rgb(15 23 42 / 18%);transform:translateX(104%);transition:transform 190ms cubic-bezier(.22,1,.36,1)}
.dshm-details[data-open=true]{transform:translateX(0)}
.dshm-details[data-open=false]{pointer-events:none;visibility:hidden;transition:transform 190ms cubic-bezier(.22,1,.36,1),visibility 0s linear 190ms}
/* An absent marker is the narrow default: static fixtures and the first paint
   before React mounts keep the overlay geometry rather than a half-docked shell. */
.dshm-shell:not([${WIDE_LAYOUT_ATTRIBUTE}="1"]) .dshm-details{width:100%;max-width:100%;box-shadow:none}
.dshm-shell:not([${WIDE_LAYOUT_ATTRIBUTE}="1"]) .dshm-details [data-sidebar-right-toggle],.dshm-shell:not([${WIDE_LAYOUT_ATTRIBUTE}="1"]) .dshm-details [data-sidebar-right-mode]{min-width:48px;min-height:48px}
.dshm-scrim{position:fixed;z-index:65;inset:0;border:0;background:rgb(15 23 42 / 40%);opacity:0;pointer-events:none;transition:opacity 180ms ease-out}
.dshm-scrim[data-open=true]{opacity:1;pointer-events:auto}
.dshm-overlay{position:fixed;z-index:90;inset:0;pointer-events:none}.dshm-overlay>*{pointer-events:auto}
/* Reserve navigation space instead of covering a panel's own save controls. */
.dshm-panelNav{display:flex;align-items:center;flex-shrink:0;min-height:56px;box-sizing:border-box;padding:max(4px,env(safe-area-inset-top)) max(12px,env(safe-area-inset-right)) 4px max(68px,env(safe-area-inset-left));border-bottom:.5px solid var(--dsw-alias-border-l4);background-color:Canvas;background-image:linear-gradient(var(--dsw-alias-bg-base,#fff),var(--dsw-alias-bg-base,#fff))}
.dshm-panelBack{display:inline-flex;align-items:center;gap:8px;min-width:48px;min-height:48px;padding:8px 12px;border:0;border-radius:8px;background:transparent;color:var(--dsw-alias-label-primary,#171a21);font:inherit;font-size:14px;line-height:1.4;text-align:left;cursor:pointer}
.dshm-panelBack:hover{background:var(--dsw-alias-interactive-bg-hover,#f1f3f6)}
.dshm-panelBack:active{background:var(--dsw-alias-interactive-bg-active,#e9ecef)}
.dshm-panelBack:disabled{opacity:.5;cursor:default}
.dshm-panelBack:focus-visible{outline:2px solid var(--dsw-alias-label-primary,#171a21);outline-offset:2px}
.dshm-panelBack svg{width:20px;height:20px;flex-shrink:0}
.dshm-shell header{min-width:0}
/* A panel owns its header padding; only conversation content clears the rail. */
.dshm-shell :where(.dshm-main:not([data-dsh-panel="1"])) header{padding-left:52px}
/* Keep focused editables above Safari's 16px zoom threshold while retaining
   the DSH content-font preference and larger inherited text. Stock menus
   portal into document.body, so the floor scopes from the body itself. */
body:has(.dshm-shell) :is(input,textarea,[contenteditable=true],[contenteditable=plaintext-only],[contenteditable=""]){font-size:max(16px,1em,var(--dsh-content-font-size,1em))!important}
.dshm-shell table{display:block;max-width:100%;overflow-x:auto}
.dshm-shell pre{max-width:100%;overflow-x:auto}
.dshm-shell img,.dshm-shell video,.dshm-shell canvas,.dshm-shell svg{max-width:100%}
.dshm-shell [data-disclosure-row]{min-width:0;max-width:100%}
.dshm-shell [data-disclosure-row]>*{min-width:0;overflow-wrap:anywhere}
.dshm-shell [data-context-fields]>*{min-width:0}
.dshm-shell [class*="_body"]{max-width:100%;overflow-wrap:anywhere}
@media(max-width:420px){.dshm-shell [data-context-fields]>*{display:grid;grid-template-columns:1fr!important;gap:4px}.dshm-shell [class*="_ioSection"]{grid-template-columns:1fr!important}}
@media(max-width:600px){
.dshm-shell [data-question-key],.dshm-shell [data-plan-review-key]{box-sizing:border-box;width:100%;height:auto!important;min-width:0;flex:none!important;align-self:flex-end;padding:6px max(10px,env(safe-area-inset-left)) max(10px,env(safe-area-inset-bottom)) max(10px,env(safe-area-inset-right))!important}
.dshm-shell [data-question-key]>section,.dshm-shell [data-plan-review-key]>section{width:100%;height:auto!important;min-height:0!important;max-width:none!important;max-height:min(68dvh,520px)!important;border-radius:16px!important}
.dshm-shell [data-question-scroll],.dshm-shell [data-plan-review-scroll]{flex:0 1 auto!important;min-height:0!important;max-height:min(42dvh,360px)!important;overscroll-behavior:contain;scroll-padding-bottom:12px}
.dshm-shell [data-question-key]>section>header{display:flex!important;visibility:visible!important;flex:none!important;gap:8px!important;padding:12px 8px 4px 14px!important}
.dshm-shell [data-question-key]>section>header h2{min-width:0;overflow-wrap:anywhere;font-size:16px!important;line-height:22px!important}
.dshm-shell [data-question-key]>section>header button{min-width:40px;min-height:40px}
.dshm-shell [data-question-key] [role=radio],.dshm-shell [data-question-key] [role=checkbox]{min-height:48px!important;touch-action:manipulation}
.dshm-shell [data-question-key]>section>footer{display:grid!important;grid-template-columns:auto minmax(0,1fr);align-items:center!important;flex:none!important;gap:6px 8px!important;margin-top:4px!important;padding:6px 10px 10px!important}
.dshm-shell [data-question-key]>section>footer>:last-child{grid-column:1/-1;display:grid!important;grid-template-columns:repeat(2,minmax(0,1fr));width:100%;gap:8px!important}
.dshm-shell [data-question-key]>section>footer>:last-child button{width:100%;min-height:44px}
.dshm-shell [data-plan-review-key]>section>div:last-child{display:grid!important;grid-template-columns:1fr;gap:8px!important;padding:8px 12px 10px!important}
.dshm-shell [data-plan-review-key]>section>div:last-child>div:last-child{display:grid!important;grid-template-columns:repeat(2,minmax(0,1fr));width:100%;gap:8px!important}
.dshm-shell [data-plan-review-key]>section>div:last-child button{width:100%;min-height:44px}
}
/* Wide band: the shell carries the decision, so these rules follow the same
   device+viewport test as the JS. An absent attribute is the narrow default. */
.dshm-shell[${WIDE_LAYOUT_ATTRIBUTE}="1"]{grid-template-columns:auto minmax(0,1fr)}
.dshm-shell[${WIDE_LAYOUT_ATTRIBUTE}="1"][data-rightbar-docked=true]{grid-template-columns:auto minmax(0,1fr) var(--dshm-rightbar-width)}
/* The wide drawer is a static grid column, not an overlay: it occupies its own
   track and never overlaps the conversation. Keeping a z-index here made it
   outrank the conversation column, so a dialog a plugin mounts inside the
   composer's own stacking context lost its left edge behind the opaque rail.
   A static column needs no layer, so it stays in normal flow order. */
.dshm-shell[${WIDE_LAYOUT_ATTRIBUTE}="1"] .dshm-drawer{position:static;grid-area:1/1;box-shadow:none;z-index:auto}
.dshm-shell[${WIDE_LAYOUT_ATTRIBUTE}="1"] .dshm-drawer[data-open=true]{width:var(--dshm-sidebar-width,340px);box-shadow:none}
.dshm-shell[${WIDE_LAYOUT_ATTRIBUTE}="1"] .dshm-drawer[data-open=false]{width:56px}
/* A wide band lets the user drag the docked sidebar narrower or wider instead
   of living with one fixed 340px column (#465). The handle is a thin invisible
   strip on the drawer's trailing edge: it only exists in the wide band while
   the drawer is open, so the phone drawer keeps its own gestures. */
.dshm-sidebarResize{display:none}
.dshm-shell[${WIDE_LAYOUT_ATTRIBUTE}="1"] .dshm-drawer[data-open=true]>.dshm-sidebarResize{display:block;position:fixed;top:0;left:calc(var(--dshm-sidebar-width,340px) - 9px);z-index:80;box-sizing:border-box;width:9px!important;height:100dvh!important;padding:0;border:0;background:transparent;cursor:col-resize;touch-action:none}
.dshm-sidebarResize::after{position:absolute;inset:0 4px;content:"";border-radius:999px;background:transparent;transition:background-color 120ms ease}
.dshm-sidebarResize:hover::after,.dshm-sidebarResize:focus-visible::after,.dshm-sidebarResize[data-resizing=true]::after{background:var(--dsw-alias-label-primary-bluish,#2563eb);opacity:.55}
.dshm-sidebarResize:focus-visible{outline:none}
.dshm-shell[${WIDE_LAYOUT_ATTRIBUTE}="1"] .dshm-drawer[data-resizing=true]{transition:none}
/* The conversation column outranks that column so an in-shell modal opened from
   it is not clipped by the navigation rail. It stays below the scrim (65), the
   detail panel (80) and the shell overlay (90), so a modal shell surface still
   dims and covers it. Only the wide grid needs this: on a phone the drawer is a
   floating overlay and must keep covering the conversation. */
.dshm-shell[${WIDE_LAYOUT_ATTRIBUTE}="1"] .dshm-main{grid-area:1/2;z-index:1}
@media(prefers-reduced-motion:reduce){.dshm-drawer,.dshm-details,.dshm-scrim,.dshm-drawer>*,.dshm-main{transition:none!important}.dshm-drawer>*{animation:none!important}}
/* Touch adaptation changes control boxes, not invisible hit regions. Root opt-out
   retains pane geometry too; nested opt-out preserves a widget's own controls.
   DSH's plugin cards open through a cardTitle/cardOpen button whose ::after
   overlay already owns the whole card hit area; the floor only inflated that
   title box and pushed each description away from its card title. */
@media(pointer:coarse){
.dshm-main[data-dsh-panel="1"] .dshm-mainContent:has(>[data-slot="main"]>:not([data-dsh-adapt="off"])):not(:has(>[data-slot="main"]>[data-dsh-adapt="off"])){overflow-y:auto;overscroll-behavior:contain}
.dshm-main[data-dsh-panel="1"] .dshm-mainContent>[data-slot="main"]>:not([data-dsh-adapt="off"]){max-width:100%;box-sizing:border-box}
.dshm-main[data-dsh-panel="1"] [data-slot="main"]>:not([data-dsh-adapt="off"]) :is(button,[role="button"],select,input:not([type=checkbox]):not([type=radio]):not([type=range]):not([type=hidden]):not([type=color]):not([type=file]):not([type=image])):not([role="switch"],[role="checkbox"],[role="radio"],[role="slider"],button[class*="_cardOpen"],[data-dsh-adapt="off"],[data-dsh-adapt="off"] *){min-width:44px!important;min-height:44px!important}
.dshm-main[data-dsh-panel="1"] [data-slot="main"]>:not([data-dsh-adapt="off"]) :is(button,[role="button"],a):not([data-dsh-adapt="off"],[data-dsh-adapt="off"] *){touch-action:manipulation}
}
/* Reading mode (issue #194): after scrolling down a long conversation the
   composer editor collapses so the reading area is unobstructed. The card stays
   and keeps the upstream Send/Stop row; its generated label is the way back, and
   the text comes from --dshm-composer-restore-label so nothing is injected into
   the React-managed card. Opt-in, off by default. */
[data-dsh-mobile-composer-collapsed="true"] [data-composer-card] :is([contenteditable="true"],[contenteditable="plaintext-only"],[contenteditable=""],textarea){display:none!important}
[data-dsh-mobile-composer-collapsed="true"] [data-composer-card]{
  padding-top:6px!important;padding-bottom:6px!important;min-height:0!important;cursor:pointer}
[data-dsh-mobile-composer-collapsed="true"] [data-composer-card]::before{
  content:var(--dshm-composer-restore-label, "");display:flex;align-items:center;
  justify-content:center;min-height:44px;font-size:13px;opacity:.75;pointer-events:none}
`;
		function MobileAppFrame(props) {
			const state = (0, react.useSyncExternalStore)(props.controller.subscribe, props.controller.getSnapshot);
			const suppressKeyboardUntil = (0, react.useRef)(0);
			const suppressComposerUntil = (0, react.useRef)(0);
			const previousPanelId = (0, react.useRef)(state.panelInfo.activePanelId);
			const navigationIme = (0, react.useRef)(/* @__PURE__ */ new Map());
			const restoreNavigationIme = () => {
				for (const [editor, previous] of navigationIme.current) {
					if (editor.getAttribute("inputmode") !== "none") continue;
					if (previous === null) editor.removeAttribute("inputmode");
					else editor.setAttribute("inputmode", previous);
				}
				navigationIme.current.clear();
			};
			(0, react.useLayoutEffect)(() => {
				const previous = previousPanelId.current;
				previousPanelId.current = state.panelInfo.activePanelId;
				if (previous === null || state.panelInfo.activePanelId !== null || !window.matchMedia("(hover: none), (pointer: coarse)").matches) return;
				restoreNavigationIme();
				suppressComposerUntil.current = performance.now() + 500;
				const active = document.activeElement;
				if (active instanceof HTMLElement && active.matches(COMPOSER_EDITOR_SELECTOR)) active.blur();
			}, [state.panelInfo.activePanelId]);
			const [viewport, setViewport] = (0, react.useState)(readViewport);
			(0, react.useEffect)(() => {
				let frame;
				const resize = () => {
					if (frame !== void 0) return;
					frame = window.requestAnimationFrame(() => {
						frame = void 0;
						setViewport(readViewport());
					});
				};
				window.addEventListener("resize", resize);
				return () => {
					window.removeEventListener("resize", resize);
					if (frame !== void 0) window.cancelAnimationFrame(frame);
				};
			}, []);
			const viewportWidth = viewport.width;
			const wideViewport = isWideViewportLayout(viewport.width, viewport.shortSide);
			const rightbar = resolveMobileRightbarLayout(viewport.width, wideViewport, state.sidebarOpen, state.rightbarTrack, state.rightbarFullscreen, state.sidebarWidth, state.rightbarWidth);
			const rightbarDocked = state.detailsOpen && rightbar.docked;
			const rightbarFullscreen = state.detailsOpen && state.rightbarFullscreen;
			const rightbarFullWidth = state.detailsOpen && !rightbarDocked && (!wideViewport || rightbarFullscreen);
			const [documentLanguage, setDocumentLanguage] = (0, react.useState)(document.documentElement.lang);
			const language = resolveMobileLayoutLanguage(documentLanguage, navigator.languages.length > 0 ? navigator.languages : [navigator.language]);
			const messages = MOBILE_LAYOUT_MESSAGES[language];
			const scrimOpen = !rightbarFullWidth && isMobileScrimOpen(state.sidebarOpen, state.detailsOpen && !rightbarDocked, wideViewport);
			const activeSessionId = props.useSessions((session) => {
				const current = session.current;
				return current !== void 0 && session.byId[current]?.blank === false ? current : void 0;
			});
			const hasSession = activeSessionId !== void 0;
			const prefetchEnabled = (0, react.useSyncExternalStore)(subscribeSessionPrefetchEnabled, readSessionPrefetchEnabled, () => false);
			const prefetchTracker = (0, react.useRef)(void 0);
			const prefetchTimer = (0, react.useRef)(void 0);
			const prefetchDispose = (0, react.useRef)(void 0);
			if (prefetchTracker.current === void 0 || prefetchTracker.current.enabled !== prefetchEnabled) prefetchTracker.current = new SessionPrefetchTracker(sessionPrefetchConfigFrom(prefetchEnabled));
			(0, react.useEffect)(() => {
				if (activeSessionId === void 0) return;
				const decision = prefetchTracker.current.switchTo(activeSessionId);
				if (decision.action !== "warm") return;
				const target = decision.target;
				if (prefetchTimer.current !== void 0) clearTimeout(prefetchTimer.current);
				prefetchTimer.current = window.setTimeout(() => {
					prefetchTimer.current = void 0;
					prefetchDispose.current?.();
					prefetchDispose.current = prefetchSession(fetch, target, SESSION_PREFETCH_DEFAULTS.timeoutMs);
				}, SESSION_PREFETCH_DEFAULTS.settleMs);
				return () => {
					if (prefetchTimer.current !== void 0) {
						clearTimeout(prefetchTimer.current);
						prefetchTimer.current = void 0;
					}
					prefetchDispose.current?.();
					prefetchDispose.current = void 0;
				};
			}, [activeSessionId, prefetchEnabled]);
			const collapseEnabled = (0, react.useSyncExternalStore)(subscribeComposerCollapseEnabled, readComposerCollapseEnabled, () => false);
			const activeRunning = props.useSessions(selectActiveSessionRunning);
			const runningRef = (0, react.useRef)(activeRunning);
			runningRef.current = activeRunning;
			const active = collapseEnabled && hasSession;
			const readingMode = (0, react.useRef)(void 0);
			(0, react.useEffect)(() => {
				if (!active) return;
				const installed = installComposerReadingMode({
					restoreLabel: messages.composerRestore,
					isRunning: () => runningRef.current
				});
				readingMode.current = installed;
				if (runningRef.current) installed.expand();
				return () => {
					readingMode.current = void 0;
					installed.dispose();
				};
			}, [
				active,
				activeSessionId,
				messages.composerRestore
			]);
			(0, react.useEffect)(() => {
				if (!activeRunning) return;
				readingMode.current?.expand();
				document.documentElement.setAttribute("data-dsh-mobile-composer-collapsed", "false");
			}, [activeRunning]);
			(0, react.useEffect)(() => {
				const observer = new MutationObserver(() => {
					setDocumentLanguage(document.documentElement.lang);
				});
				observer.observe(document.documentElement, {
					attributes: true,
					attributeFilter: ["lang"]
				});
				return () => {
					observer.disconnect();
				};
			}, []);
			(0, react.useEffect)(() => {
				if (!hasSession) props.controller.closeDetails();
			}, [hasSession, props.controller]);
			const sessionTitle = props.useSessions((session) => session.current === void 0 ? void 0 : session.byId[session.current]?.title);
			(0, react.useEffect)(() => {
				const productTitle = document.title;
				if (sessionTitle !== void 0) document.title = `${sessionTitle} — ${productTitle}`;
				return () => {
					document.title = productTitle;
				};
			}, [sessionTitle]);
			(0, react.useEffect)(() => {
				const elementTarget = (target) => target instanceof Element ? target : null;
				const suppressAutofocus = (event) => {
					const target = elementTarget(event.target);
					if (target === null) return;
					if (!(target instanceof HTMLElement && (target.matches("input,textarea") || target.isContentEditable))) return;
					if (isComposerOwnedFocus(target)) {
						if (performance.now() < suppressComposerUntil.current) target.blur();
						return;
					}
					if (performance.now() >= suppressKeyboardUntil.current) return;
					target.blur();
				};
				const suppressBranchAutofocus = (event) => {
					if (!(event.target instanceof Element)) return;
					const branch = event.target.closest("button[aria-label*=\"分支\"],button[aria-label*=\"Branch\"],button[aria-label*=\"branch\"],button[aria-label*=\"Ramo\"],button[aria-label*=\"ramo\"]");
					if (branch === null || branch.hasAttribute("disabled") || branch.getAttribute("aria-disabled") === "true") return;
					suppressKeyboardUntil.current = performance.now() + 700;
					window.setTimeout(() => {
						const active = document.activeElement;
						if (active instanceof HTMLElement && (active.matches("input,textarea") || active.isContentEditable)) active.blur();
					}, 0);
				};
				const applyComposerImePolicy = (event) => {
					const target = elementTarget(event.target);
					if (isComposerOwnedFocus(target)) {
						suppressComposerUntil.current = 0;
						restoreNavigationIme();
					}
					const policy = resolveComposerImePolicy(target, window.matchMedia(TOUCH_PRIMARY_QUERY).matches);
					if (policy === "ignore") return;
					for (const editor of document.querySelectorAll(COMPOSER_EDITOR_SELECTOR)) if (policy === "withhold") editor.setAttribute("inputmode", "none");
					else if (editor.getAttribute("inputmode") === "none") editor.removeAttribute("inputmode");
				};
				document.addEventListener("focusin", suppressAutofocus, true);
				document.addEventListener("click", suppressBranchAutofocus, true);
				document.addEventListener("pointerdown", applyComposerImePolicy, true);
				const disposeSendKeyboard = installComposerSendKeyboardPolicy(() => {
					suppressComposerUntil.current = performance.now() + 700;
				});
				return () => {
					document.removeEventListener("focusin", suppressAutofocus, true);
					document.removeEventListener("click", suppressBranchAutofocus, true);
					document.removeEventListener("pointerdown", applyComposerImePolicy, true);
					disposeSendKeyboard();
					restoreNavigationIme();
					for (const editor of document.querySelectorAll(`${COMPOSER_CARD_SELECTOR} [inputmode="none"]`)) editor.removeAttribute("inputmode");
				};
			}, []);
			const closeDrawerAfterSessionAction = (event) => {
				if (!(event.target instanceof Element)) return;
				if (isSessionRowNavigation(event.target) && window.matchMedia("(hover: none), (pointer: coarse)").matches) {
					const deadline = performance.now() + 500;
					suppressComposerUntil.current = deadline;
					for (const editor of document.querySelectorAll(COMPOSER_EDITOR_SELECTOR)) {
						if (!navigationIme.current.has(editor)) navigationIme.current.set(editor, editor.getAttribute("inputmode"));
						editor.setAttribute("inputmode", "none");
						if (document.activeElement === editor) editor.blur();
					}
					window.setTimeout(() => {
						if (suppressComposerUntil.current !== deadline) return;
						suppressComposerUntil.current = 0;
						restoreNavigationIme();
					}, 500);
				}
				if (viewportIsWide()) return;
				const row = event.target.closest("[role=\"treeitem\"][aria-selected]");
				const action = event.target.closest("button,[role=\"button\"]");
				const startsSession = action?.matches("button[class*=\"_newSession\"],button[class*=\"_brand\"]") || /新建会话|新会话|new session|new conversation|nuova sessione|nuova conversazione/i.test(action?.getAttribute("aria-label") ?? "");
				if (row === null && !startsSession) return;
				if (row !== null && action !== null && action !== row) return;
				suppressKeyboardUntil.current = performance.now() + 500;
				window.setTimeout(() => {
					props.controller.closeSidebar();
					const active = document.activeElement;
					if (active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement) active.blur();
				}, 0);
			};
			return (0, react.createElement)("div", {
				className: "dshm-shell",
				lang: language,
				[WIDE_LAYOUT_ATTRIBUTE]: wideViewport ? "1" : "0",
				"data-rightbar-docked": rightbarDocked ? "true" : "false",
				"data-rightbar-fullscreen": rightbarFullscreen ? "true" : "false",
				style: { "--dshm-rightbar-width": `${rightbar.width}px` }
			}, (0, react.createElement)("main", {
				className: "dshm-main",
				"data-dsh-mobile-session": activeSessionId,
				...rightbarFullWidth ? {
					inert: "true",
					"aria-hidden": true
				} : {},
				"data-pane": "conversation",
				"data-dsh-panel": state.panelInfo.activePanelId === null ? "0" : "1"
			}, state.panelInfo.activePanelId !== null && !wideViewport ? (0, react.createElement)("div", { className: "dshm-panelNav" }, (0, react.createElement)("button", {
				type: "button",
				className: "dshm-panelBack",
				"aria-label": messages.backToConversation,
				disabled: state.sidebarOpen,
				onClick: () => {
					props.controller.selectPanel(null);
				}
			}, (0, react.createElement)("svg", {
				"aria-hidden": true,
				viewBox: "0 0 24 24",
				fill: "none"
			}, (0, react.createElement)("path", {
				d: "M15 5l-7 7 7 7",
				stroke: "currentColor",
				strokeWidth: 2,
				strokeLinecap: "round",
				strokeLinejoin: "round"
			})), (0, react.createElement)("span", null, messages.backToConversation))) : null, (0, react.createElement)("div", { className: "dshm-mainContent" }, props.renderSlot("main", {}, {
				entryKey: state.panelInfo.activePanelId ?? "conversation",
				fallback: props.renderSlot("conversation", {})
			}))), (0, react.createElement)("button", {
				"aria-label": messages.closePanels,
				className: "dshm-scrim",
				"data-open": scrimOpen ? "true" : "false",
				"aria-hidden": !scrimOpen,
				onClick: () => {
					if (!scrimOpen) return;
					state.detailsOpen ? props.requestDetailsClose() : props.controller.closeSidebar();
				},
				tabIndex: scrimOpen ? 0 : -1,
				type: "button"
			}), (0, react.createElement)("aside", {
				"aria-label": messages.workspaceNavigation,
				className: "dshm-drawer",
				"data-pane": "sidebar",
				"data-open": state.sidebarOpen ? "true" : "false",
				"data-right-modal": state.detailsOpen && !rightbarDocked,
				...state.detailsOpen && !rightbarDocked ? {
					inert: "true",
					"aria-hidden": true
				} : {},
				...state.sidebarOpen ? {} : { "data-sidebar-collapsed": "" },
				style: { "--dshm-sidebar-width": `${state.sidebarWidth}px` },
				onClickCapture: closeDrawerAfterSessionAction
			}, [props.renderSlot("sidebar", {
				collapsed: !state.sidebarOpen,
				width: state.sidebarOpen ? state.sidebarWidth : 56
			}), (0, react.createElement)("button", {
				type: "button",
				className: "dshm-sidebarResize",
				"aria-label": messages.resizeSidebar,
				title: messages.resizeSidebar,
				tabIndex: -1,
				onPointerDown: (event) => {
					if (!wideViewport || !state.sidebarOpen) return;
					event.preventDefault();
					const startX = event.clientX;
					const startWidth = state.sidebarWidth;
					const target = event.currentTarget;
					target.dataset.resizing = "true";
					const drawer = target.parentElement;
					drawer?.setAttribute("data-resizing", "true");
					const move = (moveEvent) => {
						props.controller.resizeSidebar(startWidth + moveEvent.clientX - startX);
					};
					const finish = () => {
						delete target.dataset.resizing;
						drawer?.removeAttribute("data-resizing");
						window.removeEventListener("pointermove", move);
						window.removeEventListener("pointerup", finish);
						window.removeEventListener("pointercancel", finish);
					};
					window.addEventListener("pointermove", move);
					window.addEventListener("pointerup", finish);
					window.addEventListener("pointercancel", finish);
				}
			})]), (0, react.createElement)("aside", {
				"aria-hidden": !state.detailsOpen,
				className: "dshm-details",
				"data-open": state.detailsOpen ? "true" : "false",
				...state.detailsOpen ? {} : { inert: "true" }
			}, [
				(0, react.createElement)("button", {
					type: "button",
					className: "dshm-rightbarResize",
					"aria-label": messages.resizeRightbar,
					title: messages.resizeRightbar,
					tabIndex: -1,
					onPointerDown: (event) => {
						if (!rightbarDocked) return;
						event.preventDefault();
						const startX = event.clientX;
						const startWidth = rightbar.width;
						const target = event.currentTarget;
						target.dataset.resizing = "true";
						const panel = target.parentElement;
						panel?.setAttribute("data-resizing", "true");
						const move = (moveEvent) => {
							props.controller.resizeRightbar(startWidth + startX - moveEvent.clientX);
						};
						const finish = () => {
							delete target.dataset.resizing;
							panel?.removeAttribute("data-resizing");
							window.removeEventListener("pointermove", move);
							window.removeEventListener("pointerup", finish);
							window.removeEventListener("pointercancel", finish);
						};
						window.addEventListener("pointermove", move);
						window.addEventListener("pointerup", finish);
						window.addEventListener("pointercancel", finish);
					}
				}),
				hasSession ? props.renderSlot("details", {}) : void 0,
				props.renderSlot("rightbar", {
					width: rightbar.width,
					viewportWidth,
					canShow: true
				})
			]), (0, react.createElement)("div", {
				className: "dshm-overlay",
				"data-shell-overlay": true
			}, props.renderSlot("shell.overlay", {})));
		}
		let sharedController;
		/** Replace the desktop layout module on the authenticated mobile surface. */
		function apply(ctx) {
			sharedController ??= new MobileLayoutController();
			const controller = sharedController;
			ctx.effect(() => {
				const style = document.createElement("style");
				style.dataset.plugin = "dsh-mobile-layout";
				style.textContent = MOBILE_LAYOUT_STYLES;
				document.head.append(style);
				const disposeMainPanelRegistry = controller.bindMainPanelRegistry((id) => ctx.slots.entries("main").some((entry) => entry.options.key === id));
				const disposeService = ctx.reflect.provide("layout", controller);
				const disposePanelInfo = typeof ctx.slots.provideRoot === "function" ? ctx.slots.provideRoot({ hooks: { panelInfo: controller.panelInfo } }) : () => {};
				const requestDetailsClose = () => {
					closeDetailsFromScrim(ctx.get("sidebarRight"), () => {
						controller.closeDetails();
					});
				};
				const disposeRoot = ctx.slots.register({
					name: "root",
					children: {
						sidebar: {
							kind: "single",
							scope: "root"
						},
						conversation: {
							kind: "single",
							scope: "session-maybe"
						},
						main: {
							kind: "keyed",
							scope: "root"
						},
						rightbar: {
							kind: "single",
							scope: "root"
						},
						details: {
							kind: "single",
							scope: "session"
						},
						"shell.overlay": {
							kind: "list",
							scope: "root"
						}
					}
				}, (props) => (0, react.createElement)(MobileAppFrame, {
					...props,
					controller,
					requestDetailsClose
				}));
				const onNativeBack = (event) => {
					if (!event.cancelable || event.defaultPrevented) return;
					const state = controller.getSnapshot();
					if (state.detailsOpen) {
						event.preventDefault();
						requestDetailsClose();
					} else if (!viewportIsWide() && state.sidebarOpen) {
						event.preventDefault();
						controller.closeSidebar();
					} else if (state.panelInfo.activePanelId !== null) {
						event.preventDefault();
						controller.selectPanel(null);
					}
				};
				window.addEventListener("dsh-mobile:native-back", onNativeBack);
				const retainMainPanels = () => {
					controller.retainMainPanels(ctx.slots.entries("main").flatMap((entry) => entry.options.key === void 0 ? [] : [entry.options.key]));
				};
				const disposePanels = ctx.slots.subscribe("main", retainMainPanels);
				retainMainPanels();
				return () => {
					window.removeEventListener("dsh-mobile:native-back", onNativeBack);
					controller.dispose();
					disposePanels();
					disposeRoot();
					disposePanelInfo();
					disposeService();
					disposeMainPanelRegistry();
					style.remove();
				};
			}, "dsh-mobile: dedicated root layout");
			ctx.effect(() => {
				const presenter = new ThemePresenter();
				presenter.apply(ctx.theme.getTheme());
				const off = ctx.on("theme/change", (snapshot) => {
					presenter.apply(snapshot);
				});
				return () => {
					off();
					presenter.dispose();
				};
			}, "dsh-mobile: theme presenter");
		}
		/** Preserve the official layout module's dependency ordering. */
		const inject = ["slots", "theme"];
		exports.MOBILE_LAYOUT_MESSAGES = MOBILE_LAYOUT_MESSAGES;
		exports.MOBILE_LAYOUT_STYLES = MOBILE_LAYOUT_STYLES;
		exports.RIGHTBAR_MAX_DRAG_WIDTH_PX = RIGHTBAR_MAX_DRAG_WIDTH_PX;
		exports.RIGHTBAR_MIN_DRAG_WIDTH_PX = RIGHTBAR_MIN_DRAG_WIDTH_PX;
		exports.RIGHTBAR_WIDTH_STORAGE_KEY = RIGHTBAR_WIDTH_STORAGE_KEY;
		exports.SIDEBAR_MAX_WIDTH_PX = SIDEBAR_MAX_WIDTH_PX;
		exports.SIDEBAR_MIN_WIDTH_PX = SIDEBAR_MIN_WIDTH_PX;
		exports.SIDEBAR_WIDTH_STORAGE_KEY = SIDEBAR_WIDTH_STORAGE_KEY;
		exports.TOUCH_PRIMARY_QUERY = TOUCH_PRIMARY_QUERY;
		exports.WIDE_LAYOUT_ATTRIBUTE = WIDE_LAYOUT_ATTRIBUTE;
		exports.WIDE_LAYOUT_MIN_SHORTER_SIDE_PX = WIDE_LAYOUT_MIN_SHORTER_SIDE_PX;
		exports.WIDE_LAYOUT_MIN_WIDTH_PX = WIDE_LAYOUT_MIN_WIDTH_PX;
		exports.apply = apply;
		exports.closeDetailsFromScrim = closeDetailsFromScrim;
		exports.inject = inject;
		exports.installComposerReadingMode = installComposerReadingMode;
		exports.installComposerSendKeyboardPolicy = installComposerSendKeyboardPolicy;
		exports.isComposerActionTap = isComposerActionTap;
		exports.isComposerOwnedFocus = isComposerOwnedFocus;
		exports.isMobileScrimOpen = isMobileScrimOpen;
		exports.isSessionRowNavigation = isSessionRowNavigation;
		exports.isSidebarRightControl = isSidebarRightControl;
		exports.isWideViewportLayout = isWideViewportLayout;
		exports.readComposerCollapseEnabled = readComposerCollapseEnabled;
		exports.readStoredRightbarWidth = readStoredRightbarWidth;
		exports.readStoredSidebarWidth = readStoredSidebarWidth;
		exports.resolveComposerImePolicy = resolveComposerImePolicy;
		exports.resolveDeviceShortSide = resolveDeviceShortSide;
		exports.resolveMobileLayoutLanguage = resolveMobileLayoutLanguage;
		exports.resolveMobileRightbarLayout = resolveMobileRightbarLayout;
		exports.resolveRightbarWidth = resolveRightbarWidth;
		exports.resolveSidebarWidth = resolveSidebarWidth;
		exports.selectActiveSessionRunning = selectActiveSessionRunning;
		return module.exports;
	}
});

//# sourceMappingURL=mobile-layout.js.map