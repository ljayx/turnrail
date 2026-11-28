const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const source = fs.readFileSync(path.join(__dirname, "../history.js"), "utf8");

function conversation() {
  const document = new EventTarget();
  const snapshots = [];
  const calls = [];
  const reads = [];
  const api = {
    getEntryGeometry() {},
    async scrollToKey(id, target, options) { calls.push({ id, options }); }
  };
  const props = { rows: [], getRowKey: row => row.turnKey, onApiChange() {} };
  const fiber = { memoizedProps: props, updateQueue: { memoCache: { data: [[api]] } } };
  let mounted = { __reactFiber$test: fiber };
  let loading = true;
  const transcript = Object.assign(new EventTarget(), {
    isConnected: true,
    matches: selector => selector === "[data-rail-chat-transcript]",
    dataset: { chatgptConversationSelectionTarget: "test-chat" },
    firstElementChild: { querySelector: selector => loading && selector.includes("role=status") },
    querySelector: () => mounted
  });
  function dispatchFromPane(event) {
    Object.defineProperty(event, "target", { value: transcript });
    return document.dispatchEvent(event);
  }
  document.addEventListener("turn-nav:index", e => snapshots.push(JSON.parse(e.detail)));
  vm.runInNewContext(source, {
    document, location: { pathname: "/c/test-chat" }, Event, CustomEvent, AbortController, setTimeout, clearTimeout
  });
  return {
    snapshots, calls, reads,
    replace(ids, more = false) {
      loading = more;
      props.rows = ids.map(id => ({ turnKey: id, turn: { items: [
        { type: "user-message", get message() { reads.push("question:" + id); return "same prompt"; } },
        { type: "assistant-message", get contentReferences() {
          reads.push("answer:" + id);
          return [{ model_dil_v2: { fallbackMarkdown: "Answer to " + id } }];
        } }
      ] } }));
      dispatchFromPane(new Event("turn-nav:sync"));
    },
    recycle() {
      mounted = { __reactFiber$test: fiber };
      dispatchFromPane(new Event("turn-nav:sync"));
    },
    preview(id, mode) {
      let result;
      const receive = e => { result = JSON.parse(e.detail); };
      transcript.addEventListener("turn-nav:preview-result", receive);
      dispatchFromPane(new CustomEvent("turn-nav:preview", { detail: JSON.stringify({ id, mode }) }));
      transcript.removeEventListener("turn-nav:preview-result", receive);
      return result;
    },
    jump(id) { return dispatchFromPane(new CustomEvent("turn-nav:jump", { detail: id, cancelable: true })); }
  };
}

test("publish each page already loaded by the site, independently of mounted rows", () => {
  const chat = conversation();
  const ids = Array.from({ length: 120 }, (_, i) => "m" + i);
  for (const start of [100, 75, 50, 25]) {
    chat.replace(ids.slice(start), true);
    const page = chat.snapshots.at(-1);
    assert.equal(page.state, "ready");
    assert.equal(page.oldestKey, ids[start]);
    assert.deepEqual(page.turnIds, ids.slice(start));
  }
  chat.replace(ids);
  const full = chat.snapshots.at(-1);
  assert.deepEqual(full, { id: "test-chat", state: "ready", turnIds: ids, oldestKey: ids[0] });
  chat.recycle();
  assert.equal(chat.snapshots.at(-1), full);
  assert.equal(chat.jump("m75"), false);
  assert.equal(chat.calls[0].id, "m75");
  assert.equal(chat.calls[0].options.align, "top");
  assert.equal(chat.jump("another-branch"), true);
  assert.deepEqual(chat.reads, []);
});

test("reflect edits, branch changes and newly appended turns in native order", () => {
  const chat = conversation();
  chat.replace(["a", "b", "c"]);
  chat.replace(["a", "b-edited"]);
  chat.replace(["a", "b-edited", "d"]);
  assert.deepEqual(chat.snapshots.at(-1).turnIds, ["a", "b-edited", "d"]);
  assert.equal(chat.jump("b"), true);
});

test("read only the requested fields of the selected live turn", () => {
  const chat = conversation();
  chat.replace(["first", "second", "third"]);
  assert.equal(chat.preview("second", "off"), undefined);
  assert.equal(chat.preview("missing", "question-reply"), undefined);
  assert.deepEqual(chat.reads, []);
  assert.deepEqual(chat.preview("second", "question-only"), { question: "same prompt" });
  assert.deepEqual(chat.reads, ["question:second"]);
  chat.reads.length = 0;
  assert.deepEqual(chat.preview("third", "question-reply"), { question: "same prompt", answer: "Answer to third" });
  assert.deepEqual(chat.reads, ["question:third", "answer:third"]);
  chat.replace(["replacement"]);
  assert.equal(chat.preview("second", "question-only"), undefined);
});
