// Keep the native list in the page world. Indexing only needs the turn keys.
(() => {
  let previousRows;
  let previousTranscript;
  let previousState;
  let previousId;
  let pendingJump;

  function timeline(transcript, needApi = false) {
    const row = transcript?.querySelector("[data-virtualized-turn]");
    if (!row) return { transcript };
    const reactKey = Object.keys(row).find(key => key.startsWith("__reactFiber$"));
    let fiber = row[reactKey];
    if (fiber?.alternate) {
      let root = fiber;
      while (root.return) root = root.return;
      if (root.stateNode?.current !== root) fiber = fiber.alternate;
    }
    let rows;
    let api;
    // Stay within the rendered chat pane. Match the list and controller by
    // their interface, independent of minified component names or hook slots.
    for (; fiber && fiber.type !== "main"; fiber = fiber.return) {
      const props = fiber.memoizedProps;
      if (!rows && Array.isArray(props?.rows) && typeof props.getRowKey === "function" && props.onApiChange) rows = props.rows;
      if (rows && !needApi) break;
      if (rows && !api) {
        for (const cache of fiber.updateQueue?.memoCache?.data || []) {
          api = cache.find(value => typeof value?.scrollToKey === "function" && typeof value.getEntryGeometry === "function");
          if (api) break;
        }
      }
      if (rows && api) break;
    }
    return { transcript, rows, api };
  }

  function snippet(value) {
    return typeof value === "string" ? value.slice(0, 600).trim().replace(/\s+/g, " ").slice(0, 240) : "";
  }

  function replyPreview(item) {
    if (!item) return "";
    for (const ref of item.contentReferences || []) {
      const markdown = ref.model_dil_v2?.fallbackMarkdown;
      if (markdown) return snippet(markdown);
    }
    return snippet(item.content?.replace?.(/::chatgpt-content-reference\{[^}]*\}/g, ""));
  }

  function sync(transcript, force) {
    const { rows } = timeline(transcript);
    const state = rows ? "ready" : transcript.querySelector("[data-turn-key]") ? "unsupported" : "loading";
    const id = transcript.dataset.chatgptConversationSelectionTarget;
    if (!force && transcript === previousTranscript && id === previousId && rows === previousRows?.deref() && state === previousState) return;
    previousId = id;
    previousRows = rows ? new WeakRef(rows) : undefined;
    previousTranscript = transcript;
    previousState = state;
    const turnIds = [];
    if (state === "ready") {
      for (const row of rows) {
        const items = row.turn?.items || [];
        if (typeof row.turnKey === "string" && items.some(item => item.type === "user-message" && !item.isToolOutput))
          turnIds.push(row.turnKey);
      }
    }
    document.dispatchEvent(new CustomEvent("turn-nav:index", {
      detail: JSON.stringify({ id, state, turnIds,
        oldestKey: rows?.[0]?.turnKey })
    }));
  }

  document.addEventListener("turn-nav:sync", e => {
    if (e.target.matches?.("[data-rail-chat-transcript]")) sync(e.target, e.detail === "force");
  });
  document.addEventListener("turn-nav:preview", event => {
    const transcript = event.target;
    if (!transcript.matches?.("[data-rail-chat-transcript]") || typeof event.detail !== "string") return;
    let request;
    try { request = JSON.parse(event.detail); } catch { return; }
    if (typeof request?.id !== "string" || !["question-only", "question-reply"].includes(request.mode)) return;
    const { rows } = timeline(transcript);
    const items = rows?.find(row => row.turnKey === request.id)?.turn?.items;
    const user = items?.find(item => item.type === "user-message" && !item.isToolOutput);
    if (!user) return;
    const preview = { question: snippet(user.message) };
    if (request.mode === "question-reply") preview.answer = replyPreview(items.findLast(item => item.type === "assistant-message"));
    transcript.dispatchEvent(new CustomEvent("turn-nav:preview-result", { detail: JSON.stringify(preview) }));
  });
  document.addEventListener("turn-nav:cancel", () => pendingJump?.abort());
  document.addEventListener("turn-nav:jump", async event => {
    if (!event.target.matches?.("[data-rail-chat-transcript]")) return;
    const { transcript, rows, api } = timeline(event.target, true);
    const id = event.detail;
    if (!api || typeof id !== "string" || !rows?.some(row => row.turnKey === id)) return;
    pendingJump?.abort();
    const controller = new AbortController();
    pendingJump = controller;
    event.preventDefault(); // A native controller accepted the request.
    const timer = setTimeout(() => controller.abort(), 8000);
    try {
      await api.scrollToKey(id, row => row.querySelector("[data-user-message-bubble]") || row, {
        align: "top", signal: controller.signal
      });
    } catch { /* The isolated UI checks the visible target after completion. */ }
    finally {
      clearTimeout(timer);
      if (controller === pendingJump && transcript.isConnected) {
        pendingJump = null;
        document.dispatchEvent(new CustomEvent("turn-nav:landed", { detail: id }));
      }
    }
  });
  document.dispatchEvent(new Event("turn-nav:ready"));
})();
