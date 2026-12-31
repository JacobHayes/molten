// The box that messages are written in (`shell/chat-box.js`) by itself on a page, as any app's page has it: what it
// draws and when, that this lies exactly on what was typed, how tall it gets, and that the keyboard, undoing, pasting
// and composing are a textarea's own. It needs a browser and no stack.
//
//   node e2e/chat-box.mjs
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { file } from "./lib.mjs";

const step = (text) => console.log(`ok  ${text}`);
const PAGE = `<!doctype html><html><head><meta charset="utf-8"><style>${file("shell/page.css")}</style>
  <style>body { padding: 20px; } form { display: flex; align-items: end; gap: 8px; }</style></head>
  <body><form id="f"><textarea name="text" placeholder="Write"></textarea><button>Send</button></form></body></html>`;
const TEXT = [
  "# A heading, with `code` in it",
  "Some **bold words**, *italics*, _more of them_ and ~~what is gone~~, see [a page](https://example.com/a_b_c) or https://example.com/plan.",
  "",
  "- one\n- two, with **a longer line that has to go on in the next one, whichever width it has**\n1. three",
  "> Somebody said: AVAST, To Wave fi ffl",
  "```js\nconst a = \"**not bold**\";\n```",
  `One ${"verylongword".repeat(12)} and   spaces   at   the   end      `,
  "Über, 日本語のテキスト, 👩‍🚀 and\ta tab.",
].join("\n");

const browser = await chromium.launch();
/** A page with the box on it. What it draws is in a shadow root that is closed to pages, and kept here to look into. */
async function boxed(options = {}, page_ = PAGE) {
  const page = await (await browser.newContext({ viewport: { width: 700, height: 800 }, ...options })).newPage();
  page.on("pageerror", (error) => { throw error; });
  await page.setContent(page_);
  await page.evaluate(() => {
    const attach = Element.prototype.attachShadow;
    Element.prototype.attachShadow = function (init) { return (window.inside = attach.call(this, init)); };
    window.sent = [];
    const form = document.forms.f;
    form.onsubmit = (event) => { event.preventDefault(); window.sent.push(form.text.value); form.text.value = ""; };
  });
  await page.addScriptTag({ content: file("shell/chat-box.js") });
  await page.evaluate(() => { chatBox(document.forms.f.text); });
  const box = page.getByRole("textbox");
  return {
    page, box,
    /** The words that are drawn with a look, such as `b`. */
    drawn: (look) => page.evaluate((name) => [...window.inside.querySelectorAll(`.${name}`)].map((one) => one.textContent), look),
    text: () => page.evaluate(() => [...window.inside.querySelectorAll(".line")].map((line) => line.textContent).join("\n")),
    isDrawn: () => page.evaluate(() => document.querySelector(".chat-box").hasAttribute("data-drawn")),
    tall: async () => (await box.boundingBox()).height,
    sent: () => page.evaluate(() => window.sent),
  };
}

try {
  // ---- Keys
  const { page, box, ...one } = await boxed();
  const line = await one.tall();
  assert.equal(line, (await page.getByRole("button").boundingBox()).height, "empty, it is as tall as the button beside it");
  await box.click();
  await page.keyboard.type("first");
  await page.keyboard.press("Enter");
  await page.keyboard.type("second");
  assert.equal(await box.inputValue(), "first\nsecond");
  assert.ok(await one.tall() > line, "a second line makes it taller");
  await page.keyboard.press("Control+Enter");
  await page.keyboard.type("third");
  await page.keyboard.press("Meta+Enter");
  assert.deepEqual(await one.sent(), ["first\nsecond", "third"]);
  assert.equal(await one.tall(), line, "and it is one line again once it was sent");
  step("Enter is a new line, Ctrl or Command with it sends the form, and what was sent leaves one line");

  // ---- Drawn as it is written, once a mark is closed
  await page.keyboard.type("so **bold*");
  assert.deepEqual(await one.drawn("b"), []);
  await page.keyboard.type("* and `code");
  assert.deepEqual([await one.drawn("b"), await one.drawn("code")], [["bold"], []]);
  await page.keyboard.type("`");
  assert.equal((await one.drawn("code")).join(""), "`code`");
  assert.equal(await box.inputValue(), "so **bold** and `code`", "the marks stay in the text");
  await box.fill("```\n# no heading");
  assert.deepEqual(await one.drawn("h"), [], "what is in a fence is not Markdown");
  assert.deepEqual(await one.drawn("fence"), []);
  await page.keyboard.type("\n```");
  assert.equal((await one.drawn("fence")).length, 3);
  await box.fill("snake_case_name, 2 * 3 * 4, a \\*b\\* c");
  assert.deepEqual([await one.drawn("i"), await one.drawn("b")], [[], []], "what only looks like a mark is none");
  await box.fill("*over\ntwo lines*");
  assert.deepEqual(await one.drawn("i"), ["over", "two lines"]);
  step("each mark is drawn as soon as it is closed, and the text keeps it");

  // ---- What is drawn lies exactly on what was typed
  for (const width of [320, 393, 517, 700]) {
    await page.setViewportSize({ width, height: 800 });
    for (const text of [TEXT, ...TEXT.split("\n")].filter(Boolean)) {
      await page.evaluate((to) => { document.forms.f.text.value = to; }, text);
      assert.equal(await one.text(), text);
      assert.ok(await one.isDrawn(), `the two wrap alike at ${width}: ${text.slice(0, 40)}`);
    }
  }
  // Without its colours, strokes and grounds the drawing is the textarea's own picture.
  await page.evaluate((to) => { document.forms.f.text.value = to; document.activeElement.blur(); }, TEXT.replace(/\*|_|~~/g, ""));
  await page.addStyleTag({ content: "* { transition: none !important } :root { --chat-box-lines: 40; --visible-height: 5000px }" });
  await page.waitForTimeout(100);
  await page.evaluate(() => {
    const plain = document.createElement("style");
    plain.textContent = ".line, .line *, .line::before { color: var(--color-text) !important; background: none !important; -webkit-text-stroke: 0 !important; text-decoration: none !important }";
    window.inside.append(plain);
  });
  const over = await box.screenshot();
  await page.evaluate(() => { document.querySelector(".chat-box").removeAttribute("data-drawn"); });
  const theirs = await box.screenshot();
  const off = await page.evaluate(async (two) => {
    const [a, b] = await Promise.all(two.map(async (data) => {
      const picture = await createImageBitmap(await (await fetch(`data:image/png;base64,${data}`)).blob());
      const pen = new OffscreenCanvas(picture.width, picture.height).getContext("2d");
      pen.drawImage(picture, 0, 0);
      return pen.getImageData(0, 0, picture.width, picture.height);
    }));
    // Letters may stand a part of a pixel aside, as each run of them begins where the last one ended.
    const ink = (one, i, most) => one.data[i] < most;
    const found = [];
    for (const [one, other] of [[a, b], [b, a]]) for (let i = 4; i < one.data.length - 4; i += 4) if (ink(one, i, 80) && ![-4, 0, 4].some((n) => ink(other, i + n, 170))) found.push([i / 4 % a.width, Math.floor(i / 4 / a.width)]);
    return found;
  }, [over, theirs].map((one) => one.toString("base64")));
  assert.deepEqual(off.slice(0, 5), [], "every letter is where the textarea has it");
  step("what is drawn wraps as what was typed does, and every letter is in its place");

  // ---- How tall
  const cap = await boxed();
  await cap.box.fill("word ".repeat(30));
  const before = await cap.tall();
  await cap.box.fill("word ".repeat(2000));
  const most = await cap.tall();
  assert.ok(before < most && most <= 8.5 * 21 + 20, `it grows to a cap: ${before}, ${most}`);
  const scrolls = await cap.box.evaluate((el) => ({ down: el.scrollHeight - el.clientHeight, aside: el.scrollWidth - el.clientWidth, page: document.documentElement.scrollHeight - innerHeight }));
  assert.ok(scrolls.down > 0 && scrolls.aside === 0 && scrolls.page <= 0, JSON.stringify(scrolls));
  assert.ok(await cap.isDrawn(), "with a scrollbar as well");
  await cap.page.addStyleTag({ content: ":root { --visible-height: 250px }" });
  assert.ok(Math.abs(await cap.tall() - 100) <= 1, "and takes no more than its share of what is seen");
  step("it grows to its cap and then scrolls, never sideways, and keeps to its share where little is seen");

  // ---- What a textarea does by itself
  const own = await boxed();
  await own.box.click();
  await own.page.keyboard.type("one **two** three");
  await own.page.keyboard.press("Control+z");
  assert.notEqual(await own.box.inputValue(), "one **two** three");
  assert.equal(await own.text(), await own.box.inputValue());
  await own.page.keyboard.press("Control+Shift+z");
  assert.equal(await own.box.inputValue(), "one **two** three");
  assert.deepEqual(await own.drawn("b"), ["two"]);
  await own.page.keyboard.press("Home");
  await own.page.keyboard.press("Control+Shift+ArrowRight");
  await own.page.keyboard.type("1");
  assert.equal(await own.box.inputValue(), "1 **two** three", "a selection is written over");
  // What a keyboard is composing is in the text, and has a line under it until it is settled.
  await own.box.fill("");
  const cdp = await own.page.context().newCDPSession(own.page);
  await own.page.keyboard.type("`a` ");
  await cdp.send("Input.imeSetComposition", { text: "にほ", selectionStart: 2, selectionEnd: 2 });
  await cdp.send("Input.imeSetComposition", { text: "にほん", selectionStart: 3, selectionEnd: 3 });
  assert.deepEqual([await own.box.inputValue(), await own.drawn("composed")], ["`a` にほん", ["にほん"]]);
  await cdp.send("Input.insertText", { text: "日本" });
  assert.deepEqual([await own.box.inputValue(), await own.drawn("composed")], ["`a` 日本", []]);
  await own.page.evaluate(() => { document.forms.f.reset(); });
  await own.page.waitForTimeout(50);
  assert.equal(await own.text(), "");
  await own.page.evaluate(() => { document.forms.f.text.setRangeText("**put in**"); });
  assert.deepEqual([await own.text(), await own.drawn("b")], ["**put in**", ["put in"]], "what a page puts in by a range is drawn too");
  step("undoing, selecting, composing and resetting the form are the textarea's own");
  console.log("\nThe chat box works.");
} finally {
  await browser.close();
}
