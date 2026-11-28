(() => {
  // Wait for the saved preview preference before reading any message text.
  let settings = { ...turnNavSettings.defaults, previewContent: "off" };
  let labels = turnNavSettings.strings[settings.language];
  const message = [
    '[data-content-search-unit-key$=":user"]', '[data-content-search-unit-key$=":assistant"]',
    '[data-turn="user"]', '[data-turn="assistant"]',
    '[data-message-author-role="user"]', '[data-message-author-role="assistant"]'
  ].join(", ");
  const host = document.createElement("div");
  host.id = "chatgpt-turn-nav";
  const ui = host.attachShadow({ mode: "open" });
  // The template is static. All conversation content is assigned as plain text.
  ui.innerHTML = `
    <style>
      :host { all: initial; position: fixed; z-index: 10000; left: var(--turn-nav-left, 8px); top: 50%;
        transform: translateY(-50%); font: 13px/1.45 system-ui, sans-serif;
        color-scheme: inherit; color: CanvasText; direction: ltr; }
      :host([data-side="right"]) { left: auto; right: var(--turn-nav-right, 8px); }
      :host([data-align="top"]) { top: var(--turn-nav-top, 52px); transform: none; }
      :host([data-align="bottom"]) { top: auto; bottom: var(--turn-nav-bottom, 16px); transform: none; }
      :host([data-side="left"]) nav button { justify-content: flex-start; }
      :host([data-spacing="comfortable"]) nav button { height: 14px; }
      [hidden] { display: none !important; }
      nav { max-height: 64vh; overflow-y: auto; scrollbar-width: none; overscroll-behavior: contain; }
      button { display: flex; width: 34px; height: var(--mark-height, 14px); align-items: center;
        justify-content: flex-end; padding: 0 3px; background: transparent; color: inherit;
        border: 0; cursor: pointer; border-radius: 4px; }
      button::after { content: ""; width: 9px; height: 2px; background: currentColor;
        opacity: .32; border-radius: 2px; transition: width .12s ease; }
      button[aria-current]::after { width: 19px; opacity: .75; }
      button:is(:hover, :focus-visible)::after { width: 26px; opacity: 1; }
      button:focus-visible { outline: 1px solid currentColor; outline-offset: -1px; }
      #more { position: absolute; left: 0; bottom: 100%; width: max-content;
        height: auto; padding: 3px 7px; border: 1px solid color-mix(in srgb, CanvasText 20%, transparent);
        border-radius: 6px; background: Canvas; font: inherit; font-size: 12px; }
      #more { opacity: 0; pointer-events: none; }
      :host([data-side="right"]) #more { left: auto; right: 0; }
      :host(:hover) #more, :host(:not([data-pointer-input])) #more:focus-visible,
      :host(:not([data-pointer-input])) #more:has(+ nav :focus-visible),
      #more:has(+ nav:empty) { opacity: 1; pointer-events: auto; }
      #more::after { content: none; }
      #more[aria-disabled="true"] { cursor: progress; }
      aside { position: absolute; max-height: calc(100vh - 16px); overflow: hidden;
        box-sizing: border-box; padding: 10px 13px; border-radius: 12px; color: CanvasText;
        background: Canvas; border: 1px solid color-mix(in srgb, CanvasText 15%, transparent);
        box-shadow: 0 5px 24px #0002; pointer-events: none; overflow-wrap: anywhere; }
      strong, p { display: -webkit-box; -webkit-box-orient: vertical; overflow: hidden; }
      strong { -webkit-line-clamp: 2; font-weight: 600; }
      p { -webkit-line-clamp: 3; margin: 4px 0 0; opacity: .7; }
      @media (prefers-reduced-motion: reduce) { button::after { transition: none; } }
    </style>
    <button id="more" type="button" hidden></button>
    <nav></nav>
    <aside hidden role="tooltip" id="preview"><strong dir="auto"></strong><p dir="auto"></p></aside>`;
  const rail = ui.querySelector("nav");
  const more = ui.querySelector("#more");
  const card = ui.querySelector("aside");
  const title = ui.querySelector("strong");
  const excerpt = ui.querySelector("p");
  let turns = [];
  let rendered = [];
  let history = null;
  let page = location.pathname;
  let requestedTurn;
  let landingTimer;
  let paintFrame = 0;
  let firstRemoteJump = true;
  let locatingId;
  let firstFailure;
  let nativeMoving = false;
  let nativeState = "loading";
  let oldestKey;
  let pendingPage;
  let timedOutHead;
  // A native page can contain more turns than one click asks to reveal.
  let visibleStartKey = null;
  let readerScrolling = false;
  let batch = null;
  let transferMoreFocus = false;
  function startIndex() {
    if (!visibleStartKey || !history) return 0;
    return Math.max(0, history.indexOf(visibleStartKey));
  }
  let lastIds = [];
  const routeId = () => location.pathname.match(/\/c\/([\w-]+)(?:\/|$)/)?.[1];
  function currentTranscript() {
    const id = routeId();
    if (!id) return null;
    const panes = document.querySelectorAll('[data-app-action-timeline-scroll] [data-rail-chat-transcript]' +
      '[data-chatgpt-conversation-selection-target="' + id + '"]');
    return Array.from(panes).find(pane => pane.getClientRects().length) || panes[0] || null;
  }
  const status = document.createElement("small");
  status.setAttribute("role", "status");
  status.style.cssText = "white-space:nowrap;background:Canvas;color:CanvasText;padding:3px 8px;border-radius:8px";
  ui.append(status);
  function feedback(text) {
    status.hidden = !text;
    status.textContent = text;
  }
  feedback("");

  let active = -1;
  let preview = -1;
  let scroller;
  let frame;
  let refreshTimer;

  function pagerHead(transcript) {
    const head = transcript?.firstElementChild;
    return head?.querySelector(":scope > [role=status]") ? head : null;
  }

  function releaseSentinel(request) {
    request.observer?.disconnect();
    request.head.removeAttribute("data-turn-nav-request-page");
  }

  function finishPage() {
    if (!pendingPage) return;
    releaseSentinel(pendingPage);
    clearTimeout(pendingPage.timer);
    clearInterval(pendingPage.poll);
    pendingPage = null;
  }

  function updateMore(transcript) {
    const head = pagerHead(transcript);
    const retry = head?.querySelector("button");
    if (pendingPage) {
      if (pendingPage.transcript !== transcript) {
        batch = null;
        finishPage();
      } else if (retry && retry !== pendingPage.retry) {
        if (batch) batch.paused = true;
        finishPage();
      } else if (!head || pendingPage.oldestKey !== oldestKey) {
        finishPage();
      }
    }
    if (head !== timedOutHead) timedOutHead = null;
    if (batch) {
      const before = batch.anchor ? history.indexOf(batch.anchor) : history.length;
      const keep = Math.max(0, before - batch.size);
      visibleStartKey = keep ? history[keep] : null;
      if (before < 0 || before >= batch.size || !head || batch.transcript !== transcript) batch = null;
      else if (!pendingPage && !batch.paused) requestPage(transcript, head);
    }
    const available = head || startIndex() > 0;
    const hide = !available || history === null;
    if (hide && !host.hasAttribute("data-pointer-input") && more.matches(":focus-visible")) transferMoreFocus = true;
    more.hidden = hide;
    rail.setAttribute("aria-label", labels.nav);
    if (available) rail.setAttribute("aria-description", labels.numbering);
    else rail.removeAttribute("aria-description");
    more.title = labels.loadTitle.replace("{n}", settings.batchSize);
    more.setAttribute("aria-disabled", String(!!pendingPage));
    more.textContent = pendingPage ? labels.loading : retry || timedOutHead || batch?.paused ? labels.retry : labels.more;
  }

  more.addEventListener("click", () => {
    const transcript = observedList;
    if (pendingPage || !history || !transcript?.isConnected ||
        transcript.dataset.chatgptConversationSelectionTarget !== routeId()) return;
    readerScrolling = false;
    if (batch?.paused && batch.transcript === transcript) batch.paused = false;
    else batch = { anchor: history[startIndex()], size: settings.batchSize, transcript };
    timedOutHead = null;
    refresh();
  });

  function requestPage(transcript, head) {
    const retry = head.querySelector("button");
    const request = { transcript, head, oldestKey, retry };
    pendingPage = request;
    timedOutHead = null;
    // A prepend can change only the virtual spacer while every visible
    // message stays mounted. Check the native index until this request ends.
    request.poll = setInterval(() => {
      if (transcript === currentTranscript()) transcript.dispatchEvent(new Event("turn-nav:sync", { bubbles: true }));
    }, 250);
    request.timer = setTimeout(() => {
      refresh();
      if (pendingPage !== request) return;
      finishPage();
      if (batch) batch.paused = true;
      timedOutHead = head;
      scheduleRefresh();
    }, 15000);
    if (retry) { retry.click(); return; }
    // Remove the override on the first intersection, before another page's
    // sentinel can trigger. ChatGPT handles the request and scroll anchoring.
    request.observer = new IntersectionObserver(entries => {
      if (pendingPage === request && entries.some(entry => entry.isIntersecting)) releaseSentinel(request);
    }, { root: transcript.closest("[data-app-action-timeline-scroll]") });
    head.setAttribute("data-turn-nav-request-page", "");
    request.observer.observe(head);
  }

  // The virtualizer initially mounts long replies at placeholder height. Keep
  // their last measured size during a jump so it doesn't briefly hit bottom.
  const sizes = new Map();
  const watched = new Map();
  const jumpStyles = new CSSStyleSheet();
  document.adoptedStyleSheets = [...document.adoptedStyleSheets, jumpStyles];
  let measuredWidth;
  const sizeObserver = new ResizeObserver(entries => {
    for (const entry of entries) {
      const id = watched.get(entry.target);
      const height = Math.round(entry.borderBoxSize[0]?.blockSize || entry.contentRect.height);
      if (!id || height < 350) continue;
      // A remount can start with only part of the reply while Markdown and
      // formulas are rendering. Take a fresh baseline on a width change.
      sizes.set(id, Math.max(sizes.get(id) || 0, height));
    }
  });

  function watchReplies(transcript, visible) {
    const width = transcript?.clientWidth;
    if (width !== measuredWidth) {
      sizes.clear();
      jumpStyles.replaceSync("");
      measuredWidth = width;
    }
    const next = new Map();
    if (transcript) {
      for (const item of visible) {
        if (item.answer?.closest('[data-talvt-turn-state="complete"]')) next.set(item.answer, item.id);
      }
    }
    for (const body of watched.keys()) {
      if (!next.has(body)) { sizeObserver.unobserve(body); watched.delete(body); }
    }
    for (const [body, id] of next) {
      if (!watched.has(body)) sizeObserver.observe(body);
      watched.set(body, id);
    }
  }

  function reserveReplySpace() {
    const rules = [];
    for (const [id, height] of sizes) {
      rules.push('[data-turn-key="' + CSS.escape(id) + '"] [data-talvt-turn-state="complete"] [data-response-body]' +
        '{content-visibility:auto;contain-intrinsic-block-size:auto ' + height + 'px;min-height:' + height + 'px}');
    }
    jumpStyles.replaceSync(rules.join("\n"));
  }

  function readTurns(transcript) {
    const root = transcript || Array.from(document.querySelectorAll("main, [role=main]"))
      .find(main => main.getClientRects().length && !main.closest("[data-rail-chat-transcript]"));
    if (!root) return [];
    const result = [];
    if (transcript && root.querySelector("[data-virtualized-turn]")) {
      for (const row of root.querySelectorAll("[data-turn-key]")) {
        const question = row.querySelector('[data-content-search-unit-key$=":user"], [data-user-message-bubble]');
        if (question) result.push({
          id: row.dataset.turnKey, question, answer: row.querySelector("[data-response-body]")
        });
      }
      return result;
    }
    for (const node of root.querySelectorAll(message)) {
      if (!transcript && node.closest("[data-rail-chat-transcript]")) continue;
      if (node.parentElement.closest(message) || !node.getClientRects().length) continue;
      const role = node.dataset.turn || node.dataset.messageAuthorRole || node.dataset.contentSearchUnitKey?.split(":").pop();
      if (role === "user") {
        const id = node.closest("[data-turn-key]")?.dataset.turnKey
          || node.dataset.messageId || node.querySelector("[data-message-id]")?.dataset.messageId;
        result.push({ id: id || node, question: node, answer: null });
      }
      if (role === "assistant" && result.length) result.at(-1).answer = node;
    }
    return result;
  }

  function textOf(node, fallback) {
    if (!node) return fallback;
    const body = node.querySelector("[data-user-message-bubble], [data-response-body], .markdown, .whitespace-pre-wrap")
      || node.querySelector("[data-message-author-role]") || node;
    return body.innerText?.trim().replace(/\s+/g, " ").slice(0, 240) || fallback;
  }

  function closePreview() {
    rail.children[preview]?.removeAttribute("aria-describedby");
    preview = -1;
    card.hidden = true;
    title.textContent = "";
    excerpt.textContent = "";
  }

  function nativePreview(transcript, id, mode) {
    // DOM events are synchronous across the two extension worlds. Keep the
    // response scoped to this pane and discard it after rendering the card.
    let detail;
    const receive = event => { detail = event.detail; };
    transcript.addEventListener("turn-nav:preview-result", receive);
    try {
      transcript.dispatchEvent(new CustomEvent("turn-nav:preview", {
        bubbles: true, detail: JSON.stringify({ id, mode })
      }));
      if (typeof detail === "string") return JSON.parse(detail);
    } catch { /* Fall back to the mounted message. */ }
    finally { transcript.removeEventListener("turn-nav:preview-result", receive); }
  }

  function showPreview(index) {
    if (settings.previewContent === "off") return;
    if (page !== location.pathname || (observedList && (!observedList.isConnected ||
        observedList.dataset.chatgptConversationSelectionTarget !== routeId()))) { closePreview(); return; }
    const button = rail.children[index];
    if (!button) return;
    if (preview !== index) closePreview();
    preview = index;
    button.setAttribute("aria-describedby", "preview");
    const item = turns[index];
    const locating = item.id === locatingId;
    const mode = locating ? "question-only" : settings.previewContent;
    const native = history && observedList ? nativePreview(observedList, item.id, mode) : null;
    title.textContent = native?.question || textOf(item.question, labels.question);
    excerpt.hidden = settings.previewContent === "question-only";
    if (excerpt.hidden) excerpt.textContent = "";
    else excerpt.textContent = locating ? labels.locating : native?.answer || textOf(item.answer, labels.noAnswer);
    const bounds = button.getBoundingClientRect();
    const origin = host.getBoundingClientRect();
    const leftSpace = bounds.left - 14;
    const rightSpace = innerWidth - bounds.right - 14;
    const preferLeft = host.dataset.side === "right";
    const useLeft = (preferLeft ? leftSpace : rightSpace) >= 290 ? preferLeft : leftSpace > rightSpace;
    const width = Math.max(0, Math.min(290, useLeft ? leftSpace : rightSpace));
    card.style.width = width + "px";
    card.style.left = ((useLeft ? bounds.left - width - 6 : bounds.right + 6) - origin.left) + "px";
    card.hidden = false;
    const center = bounds.top + bounds.height / 2;
    const top = Math.max(8, Math.min(innerHeight - card.offsetHeight - 8, center - card.offsetHeight / 2));
    card.style.top = (top - origin.top) + "px";
  }

  function tabStop(button) {
    if (!button || button.tabIndex === 0) return;
    const previous = rail.querySelector('[tabindex="0"]');
    if (previous) previous.tabIndex = -1;
    button.tabIndex = 0;
  }

  function scrollParent(node) {
    for (let p = node.parentElement; p && p !== document.body; p = p.parentElement) {
      if (/auto|scroll|overlay/.test(getComputedStyle(p).overflowY)) return p;
    }
    return document.scrollingElement;
  }

  function readingLine() {
    return (scroller === document.scrollingElement ? 0 : scroller.getBoundingClientRect().top) + 76;
  }

  function keepMarkerInView(button) {
    if (button.offsetTop < rail.scrollTop) rail.scrollTop = button.offsetTop;
    else if (button.offsetTop + button.offsetHeight > rail.scrollTop + rail.clientHeight)
      rail.scrollTop = button.offsetTop + button.offsetHeight - rail.clientHeight;
  }

  function updatePosition() {
    frame = 0;
    if (requestedTurn) { scheduleLanding(); return; }
    if (readerScrolling && visibleStartKey && scroller) {
      const box = scroller.getBoundingClientRect();
      const row = document.elementFromPoint(box.left + box.width / 2, readingLine())?.closest("[data-turn-key]");
      const index = row && history?.indexOf(row.dataset.turnKey);
      if (index != null && index >= 0 && index < startIndex()) {
        visibleStartKey = null;
        scheduleRefresh();
        return;
      }
    }
    if (!turns.length || !rendered.length || !scroller) return;
    const line = readingLine() + 2;
    let row;
    for (const candidate of rendered) {
      if (!candidate.question.isConnected) { scheduleRefresh(); continue; }
      row ||= candidate;
      if (candidate.question.getBoundingClientRect().top > line) break;
      row = candidate;
    }
    if (!row) return;
    const atBottom = scroller.scrollTop > 0 && scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 2;
    const index = atBottom ? turns.length - 1 : row.index;
    if (!rail.children[index]) return;
    if (index === active) return;
    rail.children[active]?.removeAttribute("aria-current");
    active = index;
    const button = rail.children[index];
    button.setAttribute("aria-current", "location");
    if (!rail.contains(ui.activeElement)) tabStop(button);
    if (!rail.matches(":hover, :focus-within")) keepMarkerInView(button);
  }

  function schedulePosition() {
    if (!frame) frame = requestAnimationFrame(updatePosition);
  }

  function positionHost(transcript) {
    const bounds = transcript?.closest("[data-app-action-timeline-scroll]")?.getBoundingClientRect();
    host.style.setProperty("--turn-nav-left", (Math.max(0, bounds?.left || 0) + 8) + "px");
    host.style.setProperty("--turn-nav-right", (Math.max(0, innerWidth - (bounds?.right ?? innerWidth)) + 8) + "px");
    host.style.setProperty("--turn-nav-top", (Math.max(16, bounds?.top || 0) + 34) + "px");
    host.style.setProperty("--turn-nav-bottom", (Math.max(0, innerHeight - (bounds?.bottom ?? innerHeight)) + 16) + "px");
  }

  function applySettings(next) {
    const previous = settings;
    settings = next;
    labels = turnNavSettings.strings[next.language];
    host.lang = next.language;
    [host.dataset.side, host.dataset.align] = next.position.split("-");
    host.dataset.spacing = next.markerSpacing;
    if (next.markerSpacing !== previous.markerSpacing) {
      const anchor = rail.querySelector("button:focus") || rail.children[active];
      if (anchor) keepMarkerInView(anchor);
    }
    if (next.previewContent === "off") closePreview();
    else if (preview !== -1 && previous.previewContent !== next.previewContent) showPreview(preview);
    else if (previous.previewContent === "off") {
      const marker = rail.querySelector("button:focus-visible") || rail.querySelector("button:hover");
      if (marker) showPreview(Number(marker.dataset.index));
    }
    for (const [i, button] of Array.from(rail.children).entries()) {
      button.setAttribute("aria-label", labels.jump.replace("{n}", i + 1));
    }
    scheduleRefresh();
  }

  function refresh() {
    refreshTimer = 0;
    const switched = page !== location.pathname;
    if (switched) {
      page = location.pathname;
      history = null;
      readerScrolling = false;
      transferMoreFocus = false;
      visibleStartKey = null;
      batch = null;
      oldestKey = null;
      timedOutHead = null;
      finishPage();
      sizes.clear();
      cancelJump();
      firstRemoteJump = true;
      closePreview();
      feedback("");
      nativeState = "loading";
    }
    const transcript = currentTranscript();
    transcript?.dispatchEvent(new CustomEvent("turn-nav:sync", { bubbles: true, detail: switched ? "force" : "" }));
    const visible = readTurns(transcript);
    watchReplies(transcript, visible);
    if (observedList !== transcript) {
      layoutObserver.disconnect();
      observedList = transcript;
      if (transcript) {
        layoutObserver.observe(transcript);
        const viewport = transcript.closest("[data-app-action-timeline-scroll]");
        if (viewport) layoutObserver.observe(viewport);
      }
    }
    updateMore(transcript);
    positionHost(transcript);
    const virtual = !!transcript && !!routeId();
    if (virtual && !history) {
      closePreview();
      turns = [];
      rendered = [];
      lastIds = [];
      if (rail.childElementCount) rail.replaceChildren();
      if (visible.length) {
        feedback(nativeState === "unsupported" ? labels.unsupported : labels.reading);
        if (!host.isConnected) document.body.append(host);
      }
      return;
    }
    const mounted = new Map(visible.map(item => [item.id, item]));
    turns = history ? history.slice(startIndex()).map(id => mounted.get(id) || { id }) : visible;
    rendered = [];
    turns.forEach((item, index) => { if (item.question) rendered.push({ ...item, index }); });
    if (!turns.length) {
      closePreview();
      if (more.hidden) host.remove();
      else if (!host.isConnected) document.body.append(host);
      feedback("");
      lastIds = [];
      rail.replaceChildren();
      return;
    }
    if (requestedTurn && !turns.some(item => item.id === requestedTurn)) cancelJump();
    const changed = turns.length !== lastIds.length || turns.some((turn, i) => turn.id !== lastIds[i]);
    if (changed) {
      closePreview();
      active = -1;
      rail.querySelector("[aria-current]")?.removeAttribute("aria-current");
      const buttons = new Map(Array.from(rail.children, (button, i) => [lastIds[i], button]));
      turns.forEach((item, i) => {
        const button = buttons.get(item.id) || document.createElement("button");
        if (!button.hasAttribute("tabindex")) button.tabIndex = -1;
        button.dataset.index = String(i);
        button.setAttribute("aria-label", labels.jump.replace("{n}", i + 1));
        if (rail.children[i] !== button) rail.insertBefore(button, rail.children[i] || null);
      });
      while (rail.children.length > turns.length) rail.lastElementChild.remove();
      if (!rail.querySelector('[tabindex="0"]')) tabStop(rail.firstElementChild);
      lastIds = turns.map(item => item.id);
      rail.style.setProperty("--mark-height", "clamp(4px, " + (64 / turns.length) + "vh, 14px)");
    }
    if (requestedTurn && changed) {
      active = turns.findIndex(item => item.id === requestedTurn);
      rail.children[active]?.setAttribute("aria-current", "location");
    }
    if (!requestedTurn) feedback("");
    if (!host.isConnected) document.body.append(host);
    if (transferMoreFocus) {
      transferMoreFocus = false;
      rail.firstElementChild?.focus({ preventScroll: true });
      rail.scrollTop = 0;
    }
    scroller = transcript?.closest("[data-app-action-timeline-scroll]")
      || (rendered.length ? scrollParent(rendered[0].question) : null);
    if (preview !== -1) showPreview(preview);
    schedulePosition();
  }

  function scheduleRefresh() {
    if (!refreshTimer) refreshTimer = setTimeout(refresh, 100);
  }

  for (const event of ["pointerover", "focusin"]) {
    rail.addEventListener(event, e => {
      if (!e.target.matches("button")) return;
      if (event === "focusin") tabStop(e.target);
      showPreview(Number(e.target.dataset.index));
    });
  }
  rail.addEventListener("pointerleave", closePreview);
  rail.addEventListener("focusout", closePreview);
  rail.addEventListener("scroll", () => {
    if (card.hidden) return;
    const hovered = rail.querySelector("button:focus-visible") || rail.querySelector("button:hover");
    if (hovered) showPreview(Number(hovered.dataset.index));
    else closePreview();
  }, { passive: true });
  rail.addEventListener("keydown", e => {
    if (e.key === "Escape") closePreview();
    if (!e.target.matches("button")) return;
    const index = Number(e.target.dataset.index);
    const next = { ArrowDown: index + 1, ArrowUp: index - 1, Home: 0, End: rail.children.length - 1 }[e.key];
    if (next === undefined) return;
    e.preventDefault();
    rail.children[next]?.focus();
  });
  function finishLocating() {
    if (locatingId && turns[preview]?.id === locatingId) closePreview();
    locatingId = null;
  }

  function cancelJump(keepSizes = false) {
    cancelAnimationFrame(paintFrame);
    paintFrame = 0;
    clearTimeout(landingTimer);
    landingTimer = 0;
    finishLocating();
    requestedTurn = null;
    if (!keepSizes) jumpStyles.replaceSync("");
    nativeMoving = false;
    document.dispatchEvent(new Event("turn-nav:cancel"));
    feedback("");
  }

  function scheduleLanding() {
    if (paintFrame || landingTimer || nativeMoving || !requestedTurn) return;
    landingTimer = setTimeout(checkLanding, 120);
  }

  function nativeJump(id) {
    nativeMoving = true;
    if (observedList && observedList === currentTranscript() &&
        !observedList.dispatchEvent(new CustomEvent("turn-nav:jump", { detail: id, bubbles: true, cancelable: true }))) return true;
    nativeMoving = false;
    return false;
  }

  function checkLanding() {
    landingTimer = 0;
    const id = requestedTurn;
    if (!id || nativeMoving || !scroller) return;
    if (page !== location.pathname) { scheduleRefresh(); return; }
    const node = history && typeof id === "string"
      ? observedList?.querySelector('[data-turn-key="' + CSS.escape(id) + '"] [data-user-message-bubble]')
      : readTurns(observedList).find(row => row.id === id)?.question;
    const viewportTop = scroller === document.scrollingElement ? 0 : scroller.getBoundingClientRect().top;
    const delta = node && node.getBoundingClientRect().top - viewportTop - (history ? 10 : 76);
    const max = Math.max(0, scroller.scrollHeight - scroller.clientHeight);
    const dest = Math.max(0, Math.min(max, scroller.scrollTop + delta));
    if (node && Math.abs(dest - scroller.scrollTop) < 5) {
      firstFailure = 0;
      finishLocating();
      feedback("");
      return;
    }
    const now = performance.now();
    if (!firstFailure) firstFailure = now;
    if (now - firstFailure > 9000) {
      cancelJump();
      feedback(labels.failed);
      return;
    }
    if (history && nativeJump(id)) return;
    if (node) scroller.scrollTo({ top: dest, behavior: "instant" });
    scheduleLanding();
  }

  function startJump(target) {
    if (history) {
      reserveReplySpace();
      if (nativeJump(target.id)) return;
    }
    if (!target.question?.isConnected) { scheduleLanding(); return; }
    const distance = target.question.getBoundingClientRect().top - readingLine();
    const smooth = !matchMedia("(prefers-reduced-motion: reduce)").matches;
    scroller.scrollBy({ top: distance, behavior: smooth ? "smooth" : "instant" });
    landingTimer = setTimeout(checkLanding, smooth ? 850 : 30);
  }

  function goTo(index) {
    readerScrolling = false;
    cancelJump(true);
    closePreview();
    const target = turns[index];
    if (!target || !scroller) return;
    requestedTurn = target.id;
    firstFailure = 0;
    rail.children[active]?.removeAttribute("aria-current");
    active = index;
    rail.children[index].setAttribute("aria-current", "location");
    if (history && firstRemoteJump && !target.question?.isConnected) {
      locatingId = target.id;
      if (rail.children[index].matches(":hover, :focus")) showPreview(index);
      // A cold native jump can block the main thread. Paint the selection
      // and preview before starting that work in the next task.
      paintFrame = requestAnimationFrame(() => {
        paintFrame = 0;
        landingTimer = setTimeout(() => {
          landingTimer = 0;
          if (page !== location.pathname) { cancelJump(); return; }
          firstRemoteJump = false;
          startJump(target);
        }, 0);
      });
      return;
    }
    startJump(target);
  }

  rail.addEventListener("click", e => { if (e.target.matches("button")) goTo(Number(e.target.dataset.index)); });
  for (const event of ["wheel", "touchstart", "pointerdown", "keydown"]) {
    document.addEventListener(event, e => {
      if (event === "keydown") host.removeAttribute("data-pointer-input");
      if (e.composedPath().includes(host)) {
        if (event === "pointerdown") host.setAttribute("data-pointer-input", "");
        return;
      }
      readerScrolling = true;
      if (requestedTurn) cancelJump();
    }, { passive: true, capture: true });
  }
  document.addEventListener("turn-nav:landed", e => {
    if (requestedTurn === e.detail) {
      nativeMoving = false;
      finishLocating();
      scheduleLanding();
    }
  });
  document.addEventListener("turn-nav:index", event => {
    if (typeof event.detail !== "string") return;
    let data;
    try { data = JSON.parse(event.detail); } catch { return; }
    if (data?.id !== routeId() || !Array.isArray(data?.turnIds)) return;
    nativeState = data.state;
    if (data.state === "ready") {
      if (oldestKey !== data.oldestKey) {
        timedOutHead = null;
        if (!batch) visibleStartKey = null;
      }
      oldestKey = data.oldestKey;
      history = data.turnIds;
    }
    scheduleRefresh();
  });
  const layoutObserver = new ResizeObserver(() => {
    schedulePosition();
    scheduleRefresh();
  });
  let observedList;
  document.addEventListener("visibilitychange", scheduleRefresh);
  window.navigation?.addEventListener("currententrychange", scheduleRefresh);
  document.addEventListener("turn-nav:ready", scheduleRefresh);
  document.addEventListener("scroll", schedulePosition, { capture: true, passive: true });
  window.addEventListener("resize", scheduleRefresh);
  const observer = new MutationObserver(records => {
    for (const record of records) {
      if (observedList?.firstElementChild?.contains(record.target) && pagerHead(observedList)) {
        scheduleRefresh();
        return;
      }
      // In the virtualized UI, rendering math, code and streaming text inside
      // a reply cannot change the list of questions. Avoid scanning those trees.
      if (observedList && record.target.parentElement?.closest("[data-response-body]")) continue;
      if (record.type === "attributes" || (preview !== -1 && record.target.parentElement?.closest(message))) {
        scheduleRefresh();
        return;
      }
      for (const node of [...record.addedNodes, ...record.removedNodes]) {
        const relevant = message + ", [role=status], [data-virtualized-turn], [data-rail-chat-transcript]";
        if (node.nodeType === Node.ELEMENT_NODE && (node.matches(relevant) || node.querySelector(relevant))) {
          scheduleRefresh();
          return;
        }
      }
    }
  });
  observer.observe(document.documentElement, {
    subtree: true, childList: true, characterData: true, attributes: true,
    attributeFilter: ["data-turn", "data-message-author-role", "data-content-search-unit-key", "data-app-action-timeline-scroll", "data-rail-chat-transcript", "data-chatgpt-conversation-selection-target", "data-turn-key", "hidden"]
  });
  applySettings(settings);
  turnNavSettings.watch(applySettings);
  refresh();
})();
