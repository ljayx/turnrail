"""Browser regression test for opt-in pagination. Run with Python Playwright."""
import os
from pathlib import Path

from playwright.sync_api import expect, sync_playwright

EXT = Path(__file__).resolve().parents[1]
HTML = """<style>
*{box-sizing:border-box} body{margin:0} main{height:480px;overflow:auto}
#sentinel{height:24px} #space{height:1800px} [data-virtualized-turn]{height:400px}
</style>
<main data-app-action-timeline-scroll><div data-rail-chat-transcript
data-chatgpt-conversation-selection-target="demo"><div id="sentinel"><div role="status"></div></div>
<div id="space"></div><div data-virtualized-turn><div data-turn-key="39">
<p data-user-message-bubble data-content-search-unit-key="39:user">Question 39</p>
</div></div></div></main>"""

# Only the latest question is mounted. The site's IntersectionObserver owns
# pagination, including a failed request with a native retry button.
SITE = """() => {
  const main = document.querySelector('main'), sentinel = document.querySelector('#sentinel');
  const props = {rows: [], getRowKey: row => row.turnKey, onApiChange() {}};
  document.querySelector('[data-virtualized-turn]').__reactFiber$fixture = {memoizedProps:props};
  window.requests = 0;
  window.previewReads = [];
  let oldest = 35, inFlight = false;
  function publish() {
    props.rows = Array.from({length:40-oldest}, (_, i) => {
      const id = oldest+i;
      return {turnKey:String(id), turn:{items:[
        {type:'user-message', get message(){previewReads.push('q'+id); return 'Question '+id}},
        {type:'assistant-message', get content(){previewReads.push('a'+id); return 'Answer '+id}}
      ]}};
    });
  }
  function load() {
    if(inFlight || oldest===1) return;
    inFlight = true;
    requests++;
    setTimeout(() => {
      inFlight = false;
      if(requests===2) {
        const retry = document.createElement('button');
        retry.textContent='Retry';
        retry.onclick=()=>{retry.remove();load()};
        sentinel.append(retry);
        return;
      }
      oldest = Math.max(1, oldest-15);
      publish();
      if(oldest===1) sentinel.remove();
    }, 120);
  }
  publish();
  main.scrollTop = main.scrollHeight;
  new IntersectionObserver(entries=>{
    if(entries.some(e=>e.isIntersecting)) load();
  },{root:main}).observe(sentinel);
}"""

def install_navigation(page):
    page.add_style_tag(path=str(EXT / "navigation.css"))
    for script in ["settings.js", "history.js", "navigation.js"]:
        page.add_script_tag(path=str(EXT / script))


with sync_playwright() as pw:
    executable = os.environ.get("CHROME_PATH")
    browser = pw.chromium.launch(executable_path=executable)
    context = browser.new_context()
    errors = []
    context.on("page", lambda tab: tab.on("pageerror", lambda error: errors.append(str(error))))
    # Emulate the extension storage events across an options tab and a chat tab.
    context.add_init_script("""(() => {
      const subs=[];
      const notify=(key,value)=>subs.forEach(fn=>fn({[key]:{newValue:value}},'local'));
      window.chrome.storage={local:{
        async get(defaults){return {...defaults,...JSON.parse(localStorage.prefs||'{}')}},
        async set(change){localStorage.prefs=JSON.stringify({...JSON.parse(localStorage.prefs||'{}'),...change});
          for(const [k,v] of Object.entries(change))notify(k,v)}
      },onChanged:{addListener(fn){subs.push(fn)}}};
      window.addEventListener('storage',e=>{if(e.key==='prefs'){
        const next=JSON.parse(e.newValue),old=JSON.parse(e.oldValue||'{}');
        for(const k of Object.keys(next))if(next[k]!==old[k])notify(k,next[k])
      }});
    })()""")
    page = context.new_page()
    page.route("https://fixture.invalid/**", lambda route: route.fulfill(body=HTML, content_type="text/html"))
    page.goto("https://fixture.invalid/c/demo")
    page.evaluate(SITE)
    install_navigation(page)
    nav = page.get_by_role("navigation", name="Conversation turns")
    marks = nav.get_by_role("button")
    host = page.locator("#chatgpt-turn-nav")
    more = host.locator("#more")
    expect(marks).to_have_count(5)
    # ChatGPT caches the previous pane before the active one in the same DOM.
    page.evaluate("""() => {
      const first = document.querySelector('main'), second = first.cloneNode(true);
      const transcript = second.querySelector('[data-rail-chat-transcript]');
      transcript.firstElementChild.remove();
      transcript.dataset.chatgptConversationSelectionTarget = 'other';
      const row = transcript.querySelector('[data-virtualized-turn]');
      row.querySelector('[data-turn-key]').dataset.turnKey = 'other-2';
      row.querySelector('p').textContent = 'Other question 2';
      const rows = [1,2].map(n => ({turnKey:'other-'+n,turn:{items:[
        {type:'user-message',message:'Other question '+n}
      ]}}));
      const api = {getEntryGeometry(){}, async scrollToKey(id){window.jumped=id}};
      row.__reactFiber$fixture = {memoizedProps:{rows,getRowKey:r=>r.turnKey,onApiChange(){}},
        updateQueue:{memoCache:{data:[[api]]}}};
      const show = () => {
        first.hidden = location.pathname.endsWith('/other');
        second.hidden = !first.hidden;
      };
      window.addEventListener('popstate',show);
      history.pushState(null,'','/c/other');
      show();
      setTimeout(()=>document.body.append(second),250);
    }""")
    expect(marks).to_have_count(2)
    marks.last.hover()
    expect(page.get_by_role("tooltip")).to_contain_text("Other question 2")
    marks.last.click()
    page.wait_for_function("window.jumped === 'other-2'")
    expect(more).to_be_hidden()
    page.go_back()
    expect(marks).to_have_count(5)
    page.go_forward()
    expect(marks).to_have_count(2)
    page.go_back()
    expect(marks).to_have_count(5)
    assert page.evaluate("requests") == 0
    page.mouse.move(600, 400)
    expect(host).to_have_attribute("data-side", "left")
    expect(host).to_have_attribute("data-align", "middle")
    expect(more).to_have_css("opacity", "0")
    marks.first.focus()
    page.keyboard.press("Shift+Tab")
    expect(more).to_be_focused()
    expect(more).to_have_css("opacity", "1")
    marks.first.hover()
    expect(more).to_have_text("Load more")
    start = page.locator("[data-user-message-bubble]:visible").bounding_box()["y"]
    assert page.evaluate("requests") == 0
    more.click()
    expect(marks).to_have_count(10)
    page.mouse.move(600, 400)
    expect(more).to_have_css("opacity", "0")
    # The remaining 10 older turns in the native page need no more requests.
    for expected in [15, 20]:
        marks.first.hover()
        more.click()
        expect(marks).to_have_count(expected)
    assert page.evaluate("requests") == 1
    settings = context.new_page()
    def serve(route):
        name = route.request.url.rsplit("/", 1)[-1]
        route.fulfill(path=EXT / name)
    settings.route("https://fixture.invalid/*", serve)
    settings.goto("https://fixture.invalid/settings.html")
    expect(settings.get_by_label("Middle left")).to_be_checked()
    expect(settings.locator("#batchSize")).to_have_value("5")
    expect(settings.get_by_label("Preview content")).to_have_value("question-reply")
    expect(settings.get_by_label("Marker spacing")).to_have_value("auto")
    for side in ["left", "right"]:
        for align in ["top", "middle", "bottom"]:
            settings.locator(f'[value="{side}-{align}"]').check()
            expect(host).to_have_attribute("data-side", side)
            expect(host).to_have_attribute("data-align", align)
            box = nav.bounding_box()
            assert (box["x"] < 640) == (side == "left"), box
            if align == "top": assert box["y"] < 100, box
            if align == "middle": assert abs(box["y"] + box["height"]/2 - 360) < 4, box
            if align == "bottom": assert box["y"] + box["height"] > 450, box
    settings.locator("#language").select_option("zh")
    settings.locator("#batchSize").fill("17")
    settings.locator("#batchSize").press("Tab")
    settings.reload()
    expect(settings.locator("#batchSize")).to_have_value("17")
    expect(settings.get_by_label("右下")).to_be_checked()
    expect(settings.locator("html")).to_have_attribute("lang", "zh")
    nav = page.get_by_role("navigation", name="会话轮次")
    marks = nav.get_by_role("button")
    marks.last.hover()
    expect(more).to_have_text("加载更多")
    more.click()
    expect(more).to_have_text("重试加载")
    more.click()
    expect(marks).to_have_count(37)
    expect(more).to_be_enabled()
    assert page.evaluate("requests") == 4
    marks.first.focus()
    marks.first.press("Shift+Tab")
    expect(more).to_be_focused()
    more.press("Enter")
    expect(marks).to_have_count(39)
    expect(more).to_be_hidden()
    expect(marks.first).to_be_focused()
    expect(marks.last).to_have_attribute("aria-current", "location")
    end = page.locator("[data-user-message-bubble]:visible").bounding_box()["y"]
    assert abs(end - start) <= 1, (start, end)
    assert page.evaluate("requests") == 4
    # Verify a retry after the first of two native pages has already succeeded.
    # The batch size is still 17, with five recent questions present on entry.
    page.reload()
    page.evaluate(SITE)
    install_navigation(page)
    expect(marks).to_have_count(5)
    marks.last.hover()
    more.focus()
    more.press("Enter")
    expect(more).to_have_text("重试加载")
    expect(marks).to_have_count(20)
    retry_focused = more.evaluate("el=>el.matches(':focus')")
    more.click()
    page.wait_for_function("""()=>{const b=document.querySelector('#chatgpt-turn-nav').shadowRoot.querySelector('#more');
      return !b.disabled && b.getAttribute('aria-disabled')!=='true'}""")
    retry_total = marks.count()
    # A small split pane still needs a fully readable tooltip.
    settings.locator('[value="left-middle"]').check()
    page.set_viewport_size({"width":360,"height":500})
    page.locator("main:visible").evaluate("el=>el.style.marginLeft='205px'")
    page.wait_for_function("""()=>document.querySelector("#chatgpt-turn-nav").getBoundingClientRect().left>=205 && document.querySelector("#chatgpt-turn-nav").dataset.side==="left" """)
    marks.last.hover()
    tooltip = page.get_by_role("tooltip")
    expect(tooltip).to_be_visible()
    tip = tooltip.bounding_box()
    fits = tip["x"] >= 0 and tip["x"] + tip["width"] <= 360
    # Closing the settings popup need not blur a number input first.
    settings.locator("#batchSize").fill("8")
    settings.reload()
    saved_on_input = settings.locator("#batchSize").input_value()
    settings.locator("#batchSize").fill("101")
    settings.locator("#batchSize").press("Tab")
    assert settings.locator("#batchSize").evaluate("el=>!el.validity.valid")
    settings.reload()
    expect(settings.locator("#batchSize")).not_to_have_value("101")

    # Classic renderer, including long rails, streaming, empty chats, both
    # ends of the scroll range, reduced motion and keyboard entry/exit.
    classic = context.new_page()
    classic.route("https://fixture.invalid/**", lambda route: route.fulfill(
        content_type="text/html", body="""<style>body{margin:0}main{height:85vh;overflow:auto}article{height:200px}</style>
        <main></main><button id="after">Outside control</button>"""))
    classic.goto("https://fixture.invalid/c/classic")
    classic.emulate_media(reduced_motion="reduce", color_scheme="dark")
    classic.evaluate("""()=>{const main=document.querySelector('main');
      for(let i=1;i<=160;i++)main.insertAdjacentHTML('beforeend',
        '<article data-turn="user">Question '+i+'</article><article data-turn="assistant"><p class="markdown">Answer '+i+'</p></article>')}""")
    install_navigation(classic)
    cm = classic.locator("#chatgpt-turn-nav nav button")
    expect(cm).to_have_count(160)
    assert cm.first.bounding_box()["height"] < 14
    focus_stops = cm.evaluate_all("buttons=>buttons.filter(b=>b.tabIndex===0).length")
    cm.nth(80).hover()
    expect(classic.get_by_role("tooltip")).to_contain_text("Question 81")
    classic.locator("article[data-turn=assistant] .markdown").nth(80).evaluate("e=>e.firstChild.data='Streaming update'")
    expect(classic.get_by_role("tooltip")).to_contain_text("Streaming update")
    preview_setting = settings.get_by_label("预览内容")
    spacing_setting = settings.get_by_label("短线间距")
    preview_setting.select_option(label="仅提问")
    expect(classic.get_by_role("tooltip")).to_have_text("Question 81")
    expect(classic.get_by_role("tooltip").locator("p")).to_be_hidden()
    preview_setting.select_option(label="关闭预览")
    expect(classic.get_by_role("tooltip")).to_have_count(0)
    expect(classic.locator("#chatgpt-turn-nav #preview")).to_have_text("")
    expect(cm.nth(80)).not_to_have_attribute("aria-describedby", "preview")
    spacing_setting.select_option(label="宽松")
    expect(cm.first).to_have_css("height", "14px")
    expect(cm).to_have_count(160)
    assert cm.first.evaluate("b=>b.parentElement.scrollHeight > b.parentElement.clientHeight")
    settings.reload()
    expect(preview_setting).to_have_value("off")
    expect(spacing_setting).to_have_value("comfortable")
    cm.first.focus()
    cm.first.press("End")
    expect(cm.last).to_be_focused()
    expect(classic.get_by_role("tooltip")).to_have_count(0)
    cm.last.press("Enter")
    expect(cm.last).to_have_attribute("aria-current", "location")
    cm.last.press("Home")
    cm.first.press("Enter")
    expect(cm.first).to_have_attribute("aria-current", "location")
    cm.nth(80).hover()
    expect(classic.get_by_role("tooltip")).to_have_count(0)
    preview_setting.select_option(label="提问和回复")
    cm.nth(79).hover()
    cm.nth(80).hover()
    expect(classic.get_by_role("tooltip")).to_contain_text("Streaming update")
    spacing_setting.select_option(label="自动")
    expect(cm.first).to_have_css("height", "4px")
    cm.nth(80).click()
    expect(cm.nth(80)).to_have_attribute("aria-current","location")
    question_y = classic.locator("article[data-turn=user]").nth(80).bounding_box()["y"]
    assert abs(question_y - 76) <= 1, question_y
    cm.nth(80).press("ArrowDown")
    expect(cm.nth(81)).to_be_focused()
    cm.nth(81).press("End")
    expect(cm.last).to_be_focused()
    cm.last.press("Home")
    expect(cm.first).to_be_focused()
    cm.first.press("Escape")
    expect(classic.get_by_role("tooltip")).to_have_count(0)
    # Two immediate choices should leave only the last one selected.
    cm.evaluate_all("b=>{b[155].click();b[24].click()}")
    expect(cm.nth(24)).to_have_attribute("aria-current","location")
    classic.wait_for_function("""()=>Math.abs(document.querySelectorAll('article[data-turn=user]')[24].getBoundingClientRect().top-76)<3""")
    classic.locator("main").hover()
    classic.mouse.wheel(0,1200)
    expect(cm.nth(24)).not_to_have_attribute("aria-current","location")
    classic.locator("main").evaluate("e=>e.replaceChildren()")
    expect(cm).to_have_count(0)
    classic.locator("main").evaluate("e=>e.innerHTML='<article data-turn=user>New turn</article>'")
    expect(cm).to_have_count(1)
    cm.first.hover()
    expect(classic.get_by_role("tooltip")).to_contain_text("New turn")
    outcomes = {"retry_total":retry_total,"retry_focus":retry_focused,"tooltip_fits":fits,
                "saved_without_blur":saved_on_input,"tab_stops_in_160_turns":focus_stops}
    print(outcomes)
    assert outcomes == {"retry_total":22,"retry_focus":True,"tooltip_fits":True,
                        "saved_without_blur":"8","tab_stops_in_160_turns":1}, outcomes
    # Even a newly opened virtual pane showing only an assistant reply still
    # has an index and accepts jumps to questions outside the viewport.
    preview_setting.select_option(label="关闭预览")
    page.reload()
    page.evaluate(SITE)
    page.evaluate("""()=>{document.querySelector('[data-user-message-bubble]').remove();
      const fiber=document.querySelector('[data-virtualized-turn]').__reactFiber$fixture;
      fiber.updateQueue={memoCache:{data:[[{getEntryGeometry(){},
        async scrollToKey(id){window.lastJump=id}
      }]]}}}""")
    # Hold the first preferences read open; hover and an unrelated settings
    # change must not briefly enable previews before the saved Off arrives.
    page.evaluate("""() => {
      const get = chrome.storage.local.get;
      chrome.storage.local.get = defaults => new Promise(resolve => {
        window.finishSettings = () => resolve(get(defaults));
      });
    }""")
    install_navigation(page)
    initial_marks = host.locator("nav button")
    expect(initial_marks).to_have_count(5)
    initial_marks.first.hover()
    page.evaluate("chrome.storage.local.set({batchSize:9})")
    assert page.evaluate("previewReads") == []
    page.evaluate("finishSettings()")
    expect(marks).to_have_count(5)
    marks.last.hover()
    expect(page.get_by_role("tooltip")).to_have_count(0)
    expect(more).to_have_css("opacity", "1")
    marks.first.click()
    page.wait_for_function("window.lastJump === '35'")
    expect(page.get_by_role("tooltip")).to_have_count(0)
    assert page.evaluate("requests") == 0
    assert page.evaluate("previewReads") == []
    # Use a fresh pane to verify re-enabling preview for an unmounted turn.
    page.reload()
    page.evaluate(SITE)
    install_navigation(page)
    expect(marks).to_have_count(5)
    marks.first.hover()
    more.click()
    expect(marks).to_have_count(14)
    assert page.evaluate("previewReads") == []
    marks.first.hover()
    preview_setting.select_option(label="仅提问")
    expect(page.get_by_role("tooltip")).to_have_text("Question 26")
    assert set(page.evaluate("previewReads")) == {"q26"}
    preview_setting.select_option(label="提问和回复")
    expect(page.get_by_role("tooltip")).to_contain_text("Answer 26")
    assert set(page.evaluate("previewReads")) == {"q26", "a26"}
    preview_setting.select_option(label="关闭预览")
    expect(host.locator("#preview")).to_have_text("")
    page.evaluate("previewReads.length = 0")
    marks.last.focus()
    marks.last.press("Home")
    assert page.evaluate("previewReads") == []
    assert page.evaluate("requests") == 1
    for value in ["1", "100"]:
        settings.locator("#batchSize").fill(value)
        settings.reload()
        expect(settings.locator("#batchSize")).to_have_value(value)
    for value in ["0", "101", "1.5", ""]:
        settings.locator("#batchSize").fill(value)
        expect(settings.locator("#batchSize")).to_have_attribute("aria-invalid","true")
        settings.reload()
        expect(settings.locator("#batchSize")).to_have_value("100")
    assert not errors, errors
    browser.close()
    print("Passed: hover and keyboard, 6 positions, language, persisted settings, exact batch sizes, retries and anchor.")
