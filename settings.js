const turnNavSettings = (() => {
  const defaults = { position: "left-middle", batchSize: 5, language: "en", previewContent: "question-reply", markerSpacing: "auto" };
  const positions = ["left-top", "right-top", "left-middle", "right-middle", "left-bottom", "right-bottom"];
  const strings = {
    en: {
      settings: "Turnrail settings", position: "Navigation position", language: "Language",
      previewContent: "Preview content", questionOnly: "Question only", questionReply: "Question and reply", previewOff: "Off",
      markerSpacing: "Marker spacing", spacingAuto: "Automatic", spacingComfortable: "Comfortable",
      batchSize: "Turns per load", range: "Enter a whole number from 1 to 100.", saved: "Saved", saveError: "Couldn’t save. Try again.",
      "left-top": "Top left", "right-top": "Top right", "left-middle": "Middle left", "right-middle": "Middle right",
      "left-bottom": "Bottom left", "right-bottom": "Bottom right",
      nav: "Conversation turns", more: "Load more", loading: "Loading…", retry: "Retry",
      loadTitle: "Show up to {n} earlier turns", numbering: "Numbering starts at the earliest turn shown.",
      jump: "Jump to turn {n}", question: "Question", noAnswer: "No reply preview", locating: "Locating…",
      unsupported: "Turn navigation is unavailable in this layout.", reading: "Reading available turns…", failed: "Couldn’t locate the turn. Click to retry."
    },
    zh: {
      settings: "对话刻度设置", position: "导航位置", language: "界面语言",
      previewContent: "预览内容", questionOnly: "仅提问", questionReply: "提问和回复", previewOff: "关闭预览",
      markerSpacing: "短线间距", spacingAuto: "自动", spacingComfortable: "宽松",
      batchSize: "每次加载的轮数", range: "请输入 1 到 100 之间的整数。", saved: "已保存", saveError: "保存失败，请重试。",
      "left-top": "左上", "right-top": "右上", "left-middle": "左中", "right-middle": "右中",
      "left-bottom": "左下", "right-bottom": "右下",
      nav: "会话轮次", more: "加载更多", loading: "加载中…", retry: "重试加载",
      loadTitle: "最多显示更早的 {n} 轮", numbering: "序号从导航中显示的最早一轮算起。",
      jump: "跳到第 {n} 轮", question: "此轮提问", noAnswer: "暂无回复预览", locating: "正在定位…",
      unsupported: "此页面布局暂不支持轮次导航", reading: "正在读取已加载轮次…", failed: "未能定位，点击重试"
    }
  };
  function normalize(raw) {
    return {
      position: positions.includes(raw.position) ? raw.position : defaults.position,
      batchSize: Number.isInteger(raw.batchSize) && raw.batchSize >= 1 && raw.batchSize <= 100 ? raw.batchSize : defaults.batchSize,
      language: raw.language === "zh" ? "zh" : "en",
      previewContent: ["question-only", "off"].includes(raw.previewContent) ? raw.previewContent : defaults.previewContent,
      markerSpacing: raw.markerSpacing === "comfortable" ? raw.markerSpacing : defaults.markerSpacing
    };
  }
  function watch(callback) {
    let current = { ...defaults };
    const changed = new Set();
    let initialized = false;
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== "local") return;
      for (const key of Object.keys(defaults)) {
        if (changes[key]) {
          current[key] = changes[key].newValue;
          changed.add(key);
        }
      }
      if (initialized) callback(normalize(current));
    });
    return chrome.storage.local.get(defaults).then(stored => {
      for (const key of Object.keys(defaults)) {
        if (!changed.has(key)) current[key] = stored[key];
      }
      initialized = true;
      callback(normalize(current));
    });
  }
  return { defaults, positions, strings, watch };
})();
