// The Quicksilver app (client/) used as a person does, on a Mac, on an iPhone's simulator and on an Android emulator,
// against two servers of its own: a forge on each, one list to go between them, a dialog of a page, a server with a
// sign-in in front of it, one that moved, one that is somebody else now, and signing out by removing one.
//
//   mise run client-try                        both, on this Mac
//   QUICKSILVER_MAC=mini mise run client-try            both, on a Mac that ssh reaches; the servers run here
//   mise run client-try mac        (or iphone) one of them
//   mise -E android run client-try android     a phone or an emulator that `adb` reaches (ANDROID_SERIAL), from any
//                                              computer
//
// The Mac needs Rust, Node and Xcode; the iPhone also xcodegen, CocoaPods and `idb` (fb-idb with its companion). Nobody
// has to be at it, and its screen may be locked: on the Mac the app presses its own windows (client/src/drive.rs),
// and the simulator is pressed by `idb` from outside. The app that is tried has an identifier of its own, so it shares
// nothing with one that is installed, and the simulator is made for this and deleted.
//
// Servers take their ports from QUICKSILVER_E2E_PORT (18050) and up: two of four each, and five more for what stands in
// between. QUICKSILVER_CLIENT_CAMERA is a PNG that the phone's camera sees (an emulator that was started with
// `-camera-back imagefile:<it>`): a sign-in code is put there and the app reads it. QUICKSILVER_CLIENT_PICTURES is a folder for a picture of each step, and QUICKSILVER_CLIENT_BUILT=1 takes the app that was
// built last.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { createServer, request } from "node:http";
import { connect } from "node:net";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { OWN_AT_NODE } from "../system/address.mjs";
import { PATHS, client, far, mac, quoted, xcode } from "../client/mac.mjs";
import { modules } from "../shell/js/qr.js";
import { file, invite, start, withKeys } from "./lib.mjs";

const first = Number(process.env.QUICKSILVER_E2E_PORT ?? 18050);
const isBuilt = process.env.QUICKSILVER_CLIENT_BUILT === "1";
const pictures = process.env.QUICKSILVER_CLIENT_PICTURES;
const camera = process.env.QUICKSILVER_CLIENT_CAMERA;
const wanted = process.argv.slice(2).length > 0 ? process.argv.slice(2) : ["mac", "iphone"];
const ID = "software.quicksilver.trial";
const PORT = { one: first, two: first + 4, moves: first + 8, door: first + 9, signIn: first + 10, drive: first + 11, driveAndroid: first + 12 };
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
let what = "";
const step = (text) => console.log(`ok  ${what}: ${text}`);

const needsMac = wanted.some((one) => one !== "android");
const dir = needsMac && client();

// ---- What stands between the app and the servers

/** Pass a request on to a server on this computer, sockets and all. */
function passing(server, to) {
  const head = (asked) => ({ method: asked.method, path: asked.url, host: "127.0.0.1", port: to(), headers: asked.headers });
  server.on("upgrade", (asked, socket) => {
    const on = request(head(asked));
    on.on("upgrade", (answer, other) => {
      socket.write(`HTTP/1.1 101 Switching Protocols\r\n${Object.entries(answer.headers).map(([name, value]) => `${name}: ${value}`).join("\r\n")}\r\n\r\n`);
      other.pipe(socket).pipe(other);
      for (const end of [socket, other]) end.on("error", () => { socket.destroy(); other.destroy(); });
    });
    on.on("error", () => socket.destroy());
    on.end();
  });
  return (asked, answer) => {
    const on = request(head(asked), (said) => { answer.writeHead(said.statusCode, said.headers); said.pipe(answer); });
    on.on("error", () => { answer.writeHead(502).end(); });
    asked.pipe(on);
  };
}

const servers = [];
const listen = (port, server) => new Promise((done) => { servers.push(server); server.listen(port, "127.0.0.1", done); });

/**
 * An address whose server can be made another one (`to`), slow to say who it is (`holds`, until it is called), or gone
 * (`isDown`). `asked` is what it was asked for besides that.
 */
async function moving(port) {
  const at = { to: PORT.one, asked: [], holds: null, isDown: false };
  const server = createServer();
  server.on("connection", (socket) => { if (at.isDown) socket.destroy(); });
  const on = passing(server, () => at.to);
  server.on("request", async (asked, answer) => {
    if (asked.url.startsWith("/.well-known/quicksilver")) await at.holds; else at.asked.push(asked.url);
    on(asked, answer);
  });
  await listen(port, server);
  return at;
}

/** A server behind a sign-in at another address, as Cloudflare Access is: it leads there, and back with a cookie. */
async function guarded(port, signIn, to) {
  const door = { signedIn: 0 };
  const server = createServer();
  const on = passing(server, () => to);
  server.on("request", (asked, answer) => {
    const url = new URL(asked.url, "http://x");
    if (url.pathname === "/door/in") return answer.writeHead(302, { Location: url.searchParams.get("to"), "Set-Cookie": "door=pass; Path=/; HttpOnly; Max-Age=3600" }).end();
    if (/(^|; )door=pass(;|$)/.test(asked.headers.cookie ?? "")) return on(asked, answer);
    answer.writeHead(302, { Location: `http://127.0.0.1:${signIn}/sign-in?back=${encodeURIComponent(`http://localhost:${port}/door/in?to=${encodeURIComponent(asked.url)}`)}` }).end();
  });
  await listen(port, server);
  await listen(signIn, createServer((asked, answer) => {
    const back = new URL(asked.url, "http://x").searchParams.get("back") ?? "";
    if (asked.method === "POST") { door.signedIn++; return answer.writeHead(303, { Location: back }).end(); }
    answer.writeHead(200, { "Content-Type": "text/html" }).end(`<!doctype html><meta name="viewport" content="width=device-width, viewport-fit=cover"><style>body { padding: 80px 20px; }</style><title>Who are you?</title><h1>Who are you?</h1><form method="post"><button style="font:20px system-ui;padding:12px">Let me in</button></form>`);
  }));
  return door;
}

// ---- The app

/** One line there and one back, to `client/src/drive.rs`. */
function ask(asked) {
  return new Promise((done, fail) => {
    const socket = connect({ port: DEVICE.isAndroid ? PORT.driveAndroid : PORT.drive, host: "127.0.0.1" });
    let said = "";
    socket.setTimeout(20_000, () => socket.destroy(new Error(`no answer to ${JSON.stringify(asked)}`)));
    socket.on("connect", () => socket.write(`${JSON.stringify(asked)}\n`));
    socket.on("data", (more) => {
      said += more;
      if (!said.includes("\n")) return;
      socket.destroy();
      const { ok, error } = JSON.parse(said);
      if (error === undefined) done(ok); else fail(new Error(`${error} (${JSON.stringify(asked).slice(0, 300)})`));
    });
    socket.on("error", fail);
    socket.on("close", () => fail(new Error("the app closed the line")));
  });
}

/** Look again until something is so, and answer with it. */
async function until(said, look, ms = 30_000) {
  let last;
  for (const end = Date.now() + ms; Date.now() < end; await sleep(150)) {
    try {
      const found = await look();
      if (found) return found;
      last = undefined;
    } catch (error) { last = error; }
  }
  throw new Error(`${said}: not so after ${ms / 1000} s${last ? `. ${last.message}` : ""}`);
}

const look = (window, js) => ask({ do: "eval", window, js });
/** Whether a page is what somebody sees who is not signed in. */
const NOBODY = `!!document.querySelector('main[data-nowhere="new"]')`;
const windows = () => ask({ do: "windows" });
/** The window of the server that is in front. */
const front = async () => (await windows()).find((w) => w.front)?.label;
const LIST = "main";

/** Where something is that a person finds by what it says: a button, a link, or a field by its label. */
const FIND = `((name, scope) => {
  const says = (el) => (el.getAttribute("aria-label") ?? el.labels?.[0]?.textContent ?? el.textContent).trim();
  const is = (el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== "hidden" && !el.closest("[inert]"); };
  const all = [...(scope ? document.querySelector(scope) ?? { querySelectorAll: () => [] } : document).querySelectorAll("button, a, summary, input, select")].filter(is);
  const el = all.find((el) => says(el) === name) ?? all.find((el) => says(el).startsWith(name));
  if (!el) return null;
  el.scrollIntoView({ block: "center" });
  const r = el.getBoundingClientRect();
  return { x: r.x + Math.min(r.width / 2, 200), y: r.y + r.height / 2 };
})`;
/** Once it stands still, which it does not while a keyboard comes up. */
async function find(window, name, scope) {
  let was;
  return until(`“${name}” in ${window}`, async () => {
    const is = await look(window, `${FIND}(${JSON.stringify(name)}, ${JSON.stringify(scope ?? null)})`);
    const stands = is && was && is.x === was.x && is.y === was.y;
    was = is;
    return stands && is;
  });
}
/** Until a page says something. */
const sees = (window, text) => until(`“${text}” in ${window}`, () => look(window, `document.body.innerText.toLowerCase().includes(${JSON.stringify(text.toLowerCase())})`));

/** The two ways to use the app: each presses, types, answers a dialog, takes a picture and has what a panic said (client/src/crash.rs). */
const DEVICES = {
  mac: () => {
    let app;
    return {
      build() {
        if (!isBuilt) mac(`cd ${quoted(dir)}; npm run tauri --silent -- build --debug --features drive --bundles app --config ${quoted(JSON.stringify({ identifier: ID, productName: "Quicksilver Try" }))}`);
        this.binary = mac(`ls ${quoted(dir)}/target/debug/bundle/macos/*.app/Contents/MacOS/*`);
      },
      // The app is what the Mac has for this bundle, whatever else opens such links there.
      link: (url) => mac(`open -a ${quoted(DEVICE.binary.replace(/\/Contents\/.*/, ""))} ${quoted(url)}`),
      file: (name) => mac(`cat "$HOME/Downloads/${name}" && rm "$HOME/Downloads/${name}"`),
      forget: () => mac(`rm -rf "$HOME/Library/Application Support/${ID}" "$HOME/Library/WebKit/${ID}" "$HOME/Library/Caches/${ID}" "$HOME/Library/HTTPStorages/${ID}"`, { quiet: true }),
      start() {
        const line = `${PATHS}; QUICKSILVER_DRIVE=${PORT.drive} exec ${quoted(this.binary)}`;
        app = far ? spawn("ssh", ["-o", "BatchMode=yes", far, `${line} & app=$!; cat >/dev/null; kill $app`], { stdio: ["pipe", "inherit", "inherit"] }) : spawn("bash", ["-c", line], { stdio: ["ignore", "inherit", "inherit"] });
      },
      async quit() {
        if (!app) return;
        const gone = new Promise((done) => app.once("exit", done));
        if (far) app.stdin.end(); else app.kill();
        await gone;
        app = null;
      },
      press: async (window, at, more) => { await ask({ do: "click", window, ...at, ...more }); },
      type: (window, text) => ask({ do: "type", window, text }),
      dialog: async () => { const said = await ask({ do: "dialog" }); return said && { words: said.words.join("\n"), press: (title) => ask({ do: "press", title }) }; },
      picture: async (window) => Buffer.from(await ask({ do: "picture", window }), "base64"),
      crashed: () => mac(`cat "$HOME/Library/Application Support/${ID}/crashed.txt"`, { quiet: true }),
      end() {},
    };
  },
  iphone: () => {
    let udid, hasAsked = false;
    const idb = (words) => mac(`idb ui ${words} --udid ${udid} 2>/dev/null`);
    const all = () => JSON.parse(idb("describe-all"));
    return {
      isPhone: true,
      build() {
        const config = { identifier: ID, productName: "Quicksilver Try" };
        if (!isBuilt) mac(`${xcode(dir, config)}\nnpm run tauri --silent -- ios build --debug --ci --no-sign --target aarch64-sim --features drive --config ${quoted(JSON.stringify(config))}`);
        this.app = mac(`ls -d ${quoted(dir)}/gen/apple/build/arm64-sim/*.app`);
        udid = mac(`xcrun simctl create "Quicksilver try" "$(xcrun simctl list devicetypes | sed -n 's/^iPhone 1[78] Pro (\\(.*\\))$/\\1/p' | tail -1)"`);
        mac(`xcrun simctl bootstatus ${udid} -b >/dev/null && for hint in DidShowContinuousPathIntroduction DidShowGestureKeyboardIntroduction; do xcrun simctl spawn ${udid} defaults write com.apple.keyboard.preferences $hint -bool true; done; xcrun simctl install ${udid} ${quoted(this.app)}`);
      },
      // The first time iOS asks, in a dialog of its own that `idb` does not see into: its Open is right of the middle.
      async link(url) {
        mac(`xcrun simctl openurl ${udid} ${quoted(url)}`);
        if (hasAsked) return;
        hasAsked = true;
        await sleep(2500);
        await picture("asks");
        idb("tap 275 474");
      },
      async file(name) {
        const text = mac(`cat "$(xcrun simctl get_app_container ${udid} ${ID} data)/Documents/${name}"`);
        // The system asks where it is to go, in a sheet of its own that `idb` does not see into. A press beside it puts it
        // away, and what is pressed next would do nothing if it did not.
        await sleep(2500);
        await picture("share");
        idb("tap 200 80");
        await sleep(1000);
        return text;
      },
      forget: () => mac(`xcrun simctl uninstall ${udid} ${ID}; xcrun simctl install ${udid} ${quoted(DEVICE.app)}`, { quiet: true }),
      start: () => mac(`SIMCTL_CHILD_QUICKSILVER_DRIVE=${PORT.drive} xcrun simctl launch ${udid} ${ID}`),
      quit: async () => { if (udid) mac(`xcrun simctl terminate ${udid} ${ID}`, { quiet: true }); await sleep(500); },
      press: async (_, { x, y }) => { idb(`tap ${Math.round(x)} ${Math.round(y)}`); },
      type: async (_, text) => { idb(`text ${quoted(text)}`); },
      // The keyboard is over what comes next, so it is put away as a person does.
      async typed(window) {
        // It has no name, and is the last thing in the bar above the keys.
        await until("the keyboard is away", async () => {
          if (await look(window, `!document.activeElement?.matches("input")`)) return true;
          const { frame } = all().find((el) => el.AXLabel === "Toolbar");
          idb(`tap ${Math.round(frame.x + frame.width - 40)} ${Math.round(frame.y + frame.height / 2)}`);
          await sleep(700);
        });
      },
      async dialog() {
        const seen = all();
        const buttons = seen.filter((el) => el.type === "Button" && ["OK", "Cancel"].includes(el.AXLabel));
        if (buttons.length === 0) return null;
        return { words: seen.filter((el) => el.type === "StaticText").map((el) => el.AXLabel).join("\n"), press: async (title) => {
          const { frame } = buttons.find((el) => el.AXLabel === title);
          idb(`tap ${Math.round(frame.x + frame.width / 2)} ${Math.round(frame.y + frame.height / 2)}`);
          return true;
        } };
      },
      picture: async () => Buffer.from(mac(`xcrun simctl io ${udid} screenshot --type=png /tmp/${udid}.png >/dev/null 2>&1 && base64 -i /tmp/${udid}.png; rm -f /tmp/${udid}.png`), "base64"),
      crashed: () => udid ? mac(`cat "$(xcrun simctl get_app_container ${udid} ${ID} data)/Library/Application Support/${ID}/crashed.txt"`, { quiet: true }) : "",
      end: () => udid && mac(`xcrun simctl shutdown ${udid}; xcrun simctl delete ${udid}`, { quiet: true }),
    };
  },
};
/** A phone that adb reaches: an emulator, or one with a cable. */
DEVICES.android = () => {
  const adb = (...words) => {
    const done = spawnSync(process.env.ANDROID_HOME ? join(process.env.ANDROID_HOME, "platform-tools/adb") : "adb", words, { maxBuffer: 1 << 28 });
    if (done.status !== 0) throw new Error(`adb ${words.join(" ")}: ${done.stderr}`);
    return done.stdout;
  };
  const shell = (line) => adb("shell", line).toString();
  let scale = 1;
  const seen = () => {
    const tree = shell("uiautomator dump /sdcard/seen.xml >/dev/null && cat /sdcard/seen.xml");
    return [...tree.matchAll(/<node [^>]*>/g)].map(([node]) => Object.fromEntries([...node.matchAll(/([\w-]+)="([^"]*)"/g)].map(([, name, value]) => [name, value.replaceAll("&#10;", "\n").replaceAll("&amp;", "&").replaceAll("&quot;", '"')])));
  };
  const middle = ({ bounds }) => { const [x, y, right, bottom] = bounds.match(/\d+/g).map(Number); return `${(x + right) / 2} ${(y + bottom) / 2}`; };
  return {
    isPhone: true,
    isAndroid: true,
    build() {
      const arch = shell("getprop ro.product.cpu.abi").trim() === "x86_64" ? "x86_64" : "aarch64";
      const root = dirname(dirname(fileURLToPath(import.meta.url)));
      const done = isBuilt ? { status: 0 } : spawnSync("mise", ["-E", "android", "run", "client-android", "--", "--drive", "--target", arch], { cwd: root, env: { ...process.env, QUICKSILVER_ANDROID_ID: ID }, stdio: ["ignore", "ignore", "inherit"] });
      if (done.status !== 0) throw new Error("the app could not be built");
      adb("install", "-r", join(root, "client/target/android/Quicksilver.apk"));
      for (const port of [PORT.one, PORT.two, PORT.moves, PORT.door, PORT.signIn]) adb("reverse", `tcp:${port}`, `tcp:${port}`);
      adb("forward", `tcp:${PORT.driveAndroid}`, "tcp:18990");
      scale = Number(shell("wm density").match(/(\d+)\s*$/)[1]) / 160;
    },
    forget: () => shell(`pm clear ${ID}`),
    crashed: () => shell(`run-as ${ID} cat crashed.txt 2>/dev/null || true`),
    start: () => { shell(`monkey -p ${ID} -c android.intent.category.LAUNCHER 1`); },
    // As a person leaves an app: Android ends it later, without a word.
    quit: async () => { shell("input keyevent HOME"); await sleep(1500); shell(`am force-stop ${ID}`); await sleep(500); },
    press: async (_, { x, y }) => { shell(`input tap ${Math.round(x * scale)} ${Math.round(y * scale)}`); },
    async type(_, text) {
      // What is typed before the keyboard is up is lost.
      await until("the keyboard", () => /mInputShown=true/.test(shell("dumpsys input_method")));
      await sleep(500);
      shell(`input text ${quoted(text.replaceAll(" ", "%s"))}`);
    },
    // The keyboard goes first when somebody goes back.
    typed: () => until("the keyboard is away", async () => {
      if (!/mInputShown=true/.test(shell("dumpsys input_method"))) return true;
      shell("input keyevent BACK");
      await sleep(400);
    }),
    async dialog() {
      const all = seen();
      const buttons = all.filter((node) => node.class === "android.widget.Button" && /^(ok|cancel)$/i.test(node.text) && node["resource-id"].startsWith("android:id/button"));
      if (buttons.length === 0) return null;
      return { words: all.map((node) => node.text).join("\n"), press: async (title) => { shell(`input tap ${middle(buttons.find((node) => node.text.toLowerCase() === title.toLowerCase()))}`); return true; } };
    },
    /** Say yes to the system's question about the camera. */
    lets: () => until("the question about the camera", () => { const yes = seen().find((node) => /while using the app/i.test(node.text)); return yes && (shell(`input tap ${middle(yes)}`), true); }),
    picture: async () => adb("exec-out", "screencap", "-p"),
    link: (url) => shell(`am start -a android.intent.action.VIEW -c android.intent.category.BROWSABLE -d ${quoted(url)}`),
    /** What the phone has among its downloads under a name, and what of it is there. */
    file: (name) => shell(`cat /sdcard/Download/${quoted(name)}`),
    end() { try { shell(`am force-stop ${ID}`); adb("uninstall", ID); adb("forward", "--remove", `tcp:${PORT.driveAndroid}`); adb("reverse", "--remove-all"); } catch { /* it is gone */ } },
  };
};
let DEVICE;

const press = async (window, name, { scope, ...more } = {}) => DEVICE.press(window, await find(window, name, scope), more);
/** Put a text in a field, in place of what is in it. */
async function fill(window, label, text) {
  await press(window, label);
  await until(`the field “${label}” to type in`, () => look(window, `(() => { const el = document.activeElement; if (!el?.matches("input")) return false; el.select(); return true; })()`));
  await DEVICE.type(window, text);
  await until(`“${text}” in the field “${label}”`, async () => {
    const now = await look(window, "document.activeElement.value");
    if (now !== text) throw new Error(`It has “${now}”`);
    return true;
  });
  await DEVICE.typed?.(window);
}
let taken = 0;
async function picture(name) {
  if (!pictures) return;
  mkdirSync(pictures, { recursive: true });
  const window = (await windows()).find((w) => w.label === LIST && w.visible)?.label ?? await front();
  await sleep(400);
  writeFileSync(join(pictures, `${what}-${String(++taken).padStart(2, "0")}-${name}.png`), await DEVICE.picture(window));
}
/** A page under a Mac's locked screen counts as out of sight, and then looks for no new apps until somebody sees it. */
const inSight = (window) => look(window, `(Object.defineProperty(document, "hidden", { configurable: true, value: false }), document.dispatchEvent(new Event("visibilitychange")), true)`);
/** The sites that something is kept of for the server of a window. */
const kept = async (window) => (await ask({ do: "stores" }))[window.replace("server-", "")] ?? [];
/** Hold a code in front of the camera. Of a wide picture an emulator that is held upright shows the left part. */
async function hold(page, text) {
  const rows = modules(text);
  const marks = rows.flatMap((row, y) => row.map((on, x) => on && `<rect x="${x + 4}" y="${y + 4}" width="1" height="1"/>`)).filter(Boolean).join("");
  await page.setViewportSize({ width: 1280, height: 960 });
  await page.setContent(`<body style="margin:0;background:#777"><svg width="560" height="560" shape-rendering="crispEdges" style="position:absolute;left:80px;top:200px;background:#fff" viewBox="0 0 ${rows.length + 8} ${rows.length + 8}">${marks}</svg>`);
  await page.screenshot({ path: camera });
}
/** The dialog that a page asks with, once it is there. */
const dialog = () => until("a dialog", () => DEVICE.dialog());

// ---- What a person does

/** Open the list from the shell, as a person does it there. */
async function openList() {
  const window = await front();
  if (window) await press(window, await look(window, `document.querySelector("[data-switch] span, [data-switch]").textContent.trim()`), { scope: "h1, .bar" });
  await until("the list", () => look(LIST, `!document.body.inert && !!document.querySelector(".all-forges button")`));
}
/** The list, as `{ [server]: [forges] }`. */
const listed = () => look(LIST, `Object.fromEntries([...document.querySelectorAll("[data-server]")].map((s) => [s.dataset.server, [...s.querySelectorAll("[data-forge] span")].map((f) => f.textContent)]))`);
/** Until the shell in front shows a forge. */
async function isAt(title) {
  return until(`the forge ${title} in front`, async () => {
    const window = await front();
    return window && (await look(window, `document.querySelector("h1 [data-switch]")?.textContent.trim() === ${JSON.stringify(title)}`)) && window;
  });
}
async function setUp(name, title) {
  const window = await until("the screen to set up on", async () => { const at = await front(); return at && (await look(at, `document.body.innerText.toLowerCase().includes("set up quicksilver")`)) && at; });
  await fill(window, "Your name", name);
  await fill(window, "Your first forge", title);
  await press(window, "Set up");
  return isAt(title);
}
/** Quit and start again. */
async function again() {
  await DEVICE.quit();
  DEVICE.start();
  await until("the app", windows, 60_000);
}

async function tryOut(one, two, moves, door) {
  DEVICE.forget();
  await until("nothing at the port to drive from", () => windows().then(() => false, () => true));
  DEVICE.start();
  await until("the app", windows, 90_000);
  const at = (port) => `http://127.0.0.1:${port}`;

  // The first server, by the link its owner was given.
  await sees(LIST, "Where is your forge?");
  await picture("empty");
  await fill(LIST, "Where is your forge?", one.stack.ownerLink);
  await press(LIST, "Add");
  const windowOne = await setUp("Ada", "Home");
  await picture("shell");
  step("a server is added by its owner's link, set up, and its shell is there");

  // A browser of the same person's, by a link that the app makes for another device.
  await press(windowOne, "You");
  await press(windowOne, "Sign in another device");
  const link = await until("a link for another device", () => look(windowOne, `[...document.querySelectorAll("input")].map((i) => i.value).find((v) => v.includes("#device="))`));
  const browser = await one.person();
  await browser.goto(link);
  await browser.locator("[data-slot-chat]").waitFor();

  // A page of an app that does what any page of the web does, and nothing for the app.
  const forge = await look(windowOne, `location.hash.split("/")[2]`);
  await one.deploy({ forge, name: "plain", source: file("templates/chores/chores.blood"), main: file("e2e/fixtures/plain.html") });
  await inSight(windowOne);
  await look(windowOne, `location.hash = "#/f/${forge}/plain"`);
  /** Press one of its rows, which only it knows the place of. */
  const pressRow = async (n) => {
    const at = await until("the app's page", () => look(windowOne, `(() => { const r = document.querySelector("main.stage iframe")?.getBoundingClientRect(); return r && r.height > 300 && { x: r.x, y: r.y }; })()`));
    await DEVICE.press(windowOne, { x: at.x + 60, y: at.y + n * 52 + 22 });
  };
  await until("its frame", () => look(windowOne, `!!document.querySelector("main.stage iframe")`));
  await sleep(2500);
  await picture("page");
  await pressRow(0);
  assert.equal(await until("the file", () => DEVICE.file("quicksilver-made.csv")), "a,b\n1,2\n".trimEnd() + (DEVICE.isAndroid ? "\n" : ""));
  for (const row of [3, 4, 5]) {
    await sleep(800);
    await pressRow(row);
    assert.match(await until(`the link in row ${row} goes outside`, () => ask({ do: "outside" })), /\/healthz$/);
  }
  assert.equal(await look(windowOne, "location.pathname"), "/apps/quicksilver/ui/");
  await look(windowOne, `location.hash = "#/f/${forge}"`);
  await isAt("Home");
  step("a page of an app saves a file and opens links outside, with nothing done for it");

  // Another one on the same host, which cookies cannot tell apart.
  await openList();
  assert.deepEqual(await listed(), { [at(PORT.one)]: ["Home"] });
  await press(LIST, "Add a forge");
  await picture("add");
  await press(LIST, "On another server");
  // Somebody else has a forge there already, on a server that has no owner yet, and has Ada in.
  const places = await fetch(`${two.stack.url.node}${OWN_AT_NODE}/Install('main')/App.set_places`, { method: "POST", headers: { Authorization: `Bearer ${two.stack.token({ subject: "quicksilver-setup", roles: ["system"] })}`, "Content-Type": "application/json", "Idempotency-Key": crypto.randomUUID() }, body: JSON.stringify({ places: 1 }) });
  assert.equal(places.status, 200);
  const host = await two.person();
  await withKeys(host);
  await host.goto(`http://localhost:${PORT.two}/apps/quicksilver/ui/`);
  await host.getByLabel("Your name").fill("Bo");
  await host.getByLabel("What to call your forge").fill("Work");
  await host.locator('[data-sign-up="passkey"]').click();
  await host.locator("main.home").waitFor();
  await fill(LIST, "Where is it?", (await invite(host, "admin")).replace("//localhost:", "//127.0.0.1:"));
  await press(LIST, "Add");
  const windowTwo = await until("the invite", async () => { const now = await front(); return now && now !== windowOne && (await look(now, `document.body.innerText.includes("You are invited")`)) && now; });
  await fill(windowTwo, "Your name", "Ada");
  await press(windowTwo, "Join");
  await isAt("Work");
  assert.notEqual(windowOne, windowTwo);
  if (!DEVICE.isPhone) assert.deepEqual((await windows()).filter((w) => w.visible).map((w) => w.label), [windowTwo], "one server took the other's place");
  await openList();
  assert.deepEqual(await listed(), { [at(PORT.one)]: ["Home"], [at(PORT.two)]: ["Work"] });
  await picture("list");
  await press(LIST, "Home");
  assert.equal(await isAt("Home"), windowOne);
  await look(windowOne, "location.reload()");
  await sleep(1500);
  assert.equal(await isAt("Home"), windowOne);
  step("a second server on the same host does not sign the first one out, and one list goes to the forges of both");

  // The owner's link of a server where she is signed in and nobody is the owner yet.
  const isNow = (window) => look(window, `fetch("/auth/session", { method: "POST" }).then((answer) => answer.json()).then((said) => { window.is = said.subject; }), window.is`);
  const wasAda = await until("who she is", () => isNow(windowTwo));
  await DEVICE.link(`qs://open?u=${encodeURIComponent(two.stack.ownerLink)}`);
  await until("the server is hers", async () => (await front()) === windowTwo && look(windowTwo, `!!document.querySelector('[data-claimed="made"]')`));
  await picture("owner");
  assert.equal(await until("who she is", () => isNow(windowTwo)), wasAda);
  await press(windowTwo, "Go to Work");
  await isAt("Work");
  step("an owner's link that the app is given makes its person the owner, as who they were");

  // A forge on a server that is in the list.
  await openList();
  await press(LIST, "Add a forge");
  await press(LIST, "On a server I already use");
  await press(LIST, `127.0.0.1:${PORT.one}`, { scope: ".all-forges > .card-screen" });
  await until("the screen to make a forge on", () => look(windowOne, `location.hash === "#/new"`));
  await fill(windowOne, "Its name", "Trip");
  await press(windowOne, "Make it");
  await isAt("Trip");
  await openList();
  await until("the new forge in the list", async () => (await listed())[at(PORT.one)].includes("Trip"));
  await press(LIST, "Close");
  step("a forge is made on a server that is in the list, and is in the list as well");

  if (!DEVICE.isPhone) {
    // The keys, which find the list and each forge from anywhere.
    assert.equal(await ask({ do: "keys", key: "3" }), true);
    assert.equal(await isAt("Work"), windowTwo);
    assert.equal(await ask({ do: "keys", key: "1" }), true);
    await isAt("Home");
    assert.equal(await ask({ do: "keys", key: "k", shift: true }), true);
    await until("the list", () => look(LIST, `!!document.querySelector(".all-forges button")`));
    await press(LIST, "Close");
    await until("the list is away", async () => !(await windows()).some((w) => w.label === LIST && w.visible));
    step("the keys go to a forge by its number and open the list");
  } else {
    await openList();
    await press(LIST, "Home");
    await isAt("Home");
  }

  // What a page asks is asked by the system, since a webview does not.
  const signOut = async (answer) => {
    const window = await front();
    await press(window, "You");
    // The page waits for the answer, so the press is not one that it can say it has had.
    await press(window, "Sign out");
    const asked = await dialog();
    assert.match(asked.words, /Sign out/);
    if (!answer) await picture("dialog").catch(() => {});
    await asked.press(answer ? "OK" : "Cancel");
    await until("the dialog is away", async () => !(await DEVICE.dialog()));
  };
  await signOut(false);
  await look(windowOne, "location.reload()");
  await sleep(1500);
  await isAt("Home");
  step("the dialog of a page is the system's, and Cancel changes nothing");

  // The same server at another address.
  await openList();
  await press(LIST, "Add a forge");
  await press(LIST, "On another server");
  await fill(LIST, "Where is it?", `localhost:${PORT.moves}`);
  await press(LIST, "Add");
  await sees(LIST, "holds the same key");
  await picture("moved");
  const before = await kept(windowOne);
  await press(LIST, "Use the new address");
  await until("the shell at the new address", async () => { const now = await front(); return now !== windowOne && (await look(now, `location.port === "${PORT.moves}" && ${NOBODY}`)) && now; });
  assert.ok(!(await windows()).some((w) => w.label === windowOne && w.visible), "nothing is left open of the old one");
  assert.equal(before.length, 1);
  await until("what the old address kept is deleted", async () => (await kept(windowOne)).length === 0);
  await openList();
  assert.deepEqual(await look(LIST, `[...document.querySelectorAll("[data-server]")].map((s) => s.dataset.server)`), [`http://localhost:${PORT.moves}`, at(PORT.two)]);
  await press(LIST, "Close");
  step("a server at a new address is known by its key, takes the old one's place, and nothing is left of the old one's sign-in");

  // Somebody else at that address, which shows the next time the app goes there.
  moves.to = PORT.two;
  await DEVICE.quit();
  moves.asked = [];
  await again();
  await sees(LIST, "is not the server it was");
  assert.ok(!(await front()), "nothing of it is shown");
  assert.deepEqual(moves.asked, [], "whoever is there now is asked nothing");
  await picture("changed");
  await press(LIST, "Do not open it");
  await until("the question is away", () => look(LIST, `!document.querySelector(".all-forges > .card-screen")`));
  moves.to = PORT.one;
  step("another key at an address that is known is a warning, and nothing of it is opened");

  // The browser of the device signs the app in, with what only the app can open.
  await press(LIST, "Open this server");
  const moved = await until("the shell at the new address", async () => { const now = await front(); return now && (await look(now, `location.port === "${PORT.moves}" && ${NOBODY}`)) && now; });
  if (DEVICE.isPhone) {
    // The camera, for a code on another screen. The simulator has none, and says so in words.
    await press(moved, "Scan a code");
    if (DEVICE.isAndroid) await DEVICE.lets();
    const scans = () => look(LIST, `document.querySelector("dialog.scan video")?.videoWidth > 0`);
    const refused = () => look(LIST, `document.querySelector('[role="alert"]')?.textContent.includes("camera")`);
    await until("the camera, or why there is none", async () => (await scans()) || (await refused()));
    await picture("scan");
    if (await scans()) await press(LIST, "Cancel"); else if (await refused()) await press(LIST, "Close");
    assert.equal(await until("the shell again", front), moved);
    // What the app may use, a server's page still may not.
    await look(moved, `navigator.mediaDevices ? navigator.mediaDevices.getUserMedia({ video: true }).then(() => { window.said = "given"; }, (error) => { window.said = error.name; }) : window.said = "none", true`);
    assert.notEqual(await until("an answer about the camera", () => look(moved, "window.said")), "given");
    step("the camera is opened for a sign-in code, where there is one, and is not a server's to open");
  }
  await press(moved, "Sign in with the browser");
  const outside = new URL(await until("the browser is opened", () => ask({ do: "outside" })));
  assert.equal(`${outside.port} ${outside.pathname}`, `${PORT.moves} /apps/quicksilver/ui/index.html`);
  await browser.goto(`${one.stack.url.gateway}${outside.pathname}${outside.hash}`);
  await browser.getByRole("button", { name: "Sign it in" }).click();
  const back = await browser.getByRole("link", { name: "Open the app" }).getAttribute("href");
  await DEVICE.link(back);
  assert.equal(await isAt("Home"), moved);
  step("the browser of the device signs the app in");

  // She has nothing to come back with yet. Here the browser makes it, since this build of the app names no server.
  const wasHere = await until("who she is", () => isNow(moved));
  await until("the notice that she has no way back in", () => look(moved, `!!document.querySelector("[data-keep-in]")`));
  await picture("keep-in");
  await press(moved, "Add a passkey in the browser");
  const adds = new URL(await until("the browser is opened", async () => { const now = await ask({ do: "outside" }); return now?.includes("#device=") && now; }));
  const safari = await one.person();
  const keys = await withKeys(safari);
  await safari.goto(`http://localhost:${PORT.one}${adds.pathname}${adds.hash}`);
  await safari.locator('[data-add="passkey"]').click();
  await safari.getByRole("link", { name: "Back to the app" }).waitFor();
  await until("the notice is away", () => look(moved, `!document.querySelector("[data-keep-in]")`));
  const computer = await one.person();
  await withKeys(computer, await keys.all());
  await computer.goto(`http://localhost:${PORT.one}/apps/quicksilver/ui/`);
  await computer.locator('[data-sign-in="passkey"]').click();
  await computer.locator("main.home").waitFor();
  assert.equal(await computer.evaluate(() => fetch("/auth/session", { method: "POST" }).then((answer) => answer.json()).then((said) => said.subject)), wasHere);
  step("somebody in the app with no way back in adds a passkey, and a computer's browser signs in with it as the same person");

  // Opened from what is kept, while the server takes its time to say who it is.
  await DEVICE.quit();
  let say;
  moves.holds = new Promise((done) => { say = done; });
  moves.asked = [];
  await again();
  await until("the forge from what is kept", async () => { const now = await front(); return now === moved && (await look(now, `document.querySelector(".bar")?.textContent.includes("Home")`)); }, 8000);
  await picture("early");
  await sleep(500);
  assert.deepEqual(moves.asked, [], "nothing is asked before the server says who it is");
  say();
  moves.holds = null;
  await until("the forge", () => look(moved, `!!document.querySelector("main.home")`));
  step("a forge is on the screen before its server has answered, and asks nothing until it says who it is");

  // Without a way to the server.
  await DEVICE.quit();
  moves.isDown = true;
  await again();
  await sees(LIST, `Can't reach localhost:${PORT.moves}`);
  assert.ok((await listed())[`http://localhost:${PORT.moves}`].includes("Home"), "its forges are on the list");
  assert.ok(!(await front()));
  await picture("unreached");
  moves.isDown = false;
  await press(LIST, "Try again");
  assert.equal(await isAt("Home"), moved);
  await until("its home", () => look(moved, `!!document.querySelector("main.home")`));
  step("without a way to the server the app has the list, and says which one it cannot reach");

  // Links from outside.
  const outer = (address) => DEVICE.link(`qs://open?u=${encodeURIComponent(address)}`);
  await inSight(moved);
  await outer(`http://localhost:${PORT.moves}/apps/quicksilver/ui/#/f/${forge}/plain`);
  await until("what the link leads to", () => look(moved, `location.hash.endsWith("/plain") && !!document.querySelector("main.stage iframe")`));
  await outer(`http://localhost:${PORT.moves}/apps/quicksilver/ui/#claim=made-up-made-up`);
  await until("what came of the owner's link", () => look(moved, `location.hash === "#claim=made-up-made-up" && !!document.querySelector('[data-claimed="already"], [data-claimed="refused"]')`));
  assert.equal(await front(), moved, "the app asks nothing of its own first");
  await picture("link");
  await outer(`http://localhost:${PORT.door}/#claim=made-up-made-up`);
  await sees(LIST, "is not on your list yet");
  await press(LIST, "Not now");
  await until("the question is away", () => look(LIST, `!document.querySelector(".all-forges > .card-screen")`));
  await DEVICE.link("qs://in?k=made-up-made-up-made-up&s=made-up");
  await sees(LIST, "not one the app asked for");
  step("a link from outside goes to a server on the list at once with all it says, and one to another server, or that is made up, does nothing by itself");

  // The one that stayed is signed in still, after a start as well.
  await press(LIST, "Work");
  await isAt("Work");
  let code = null;
  if (camera && DEVICE.isAndroid) {
    await press(windowTwo, "You");
    await press(windowTwo, "Sign in another device");
    code = await until("a link for another device", () => look(windowTwo, `[...document.querySelectorAll("input")].map((i) => i.value).find((v) => v.includes("#device="))`));
    await look(windowTwo, `document.querySelector(".menu").open = false, true`);
  }
  await signOut(true);
  await until("nobody is signed in", () => look(windowTwo, NOBODY));
  step("OK in the dialog signs out");

  if (code) {
    await hold(await one.person(), code);
    await press(windowTwo, "Scan a code");
    await isAt("Work");
    await signOut(true);
    await until("nobody is signed in", () => look(windowTwo, NOBODY));
    step("a code that the camera sees signs in");
  }

  // A sign-in in front of a server.
  await openList();
  await press(LIST, "Add a forge");
  await press(LIST, "On another server");
  await fill(LIST, "Where is it?", `localhost:${PORT.door}`);
  await press(LIST, "Add");
  const guardedWindow = await until("the sign-in page", async () => { const now = await front(); return now && now !== windowTwo && (await look(now, `document.title === "Who are you?"`)) && now; });
  assert.equal(await look(guardedWindow, "location.port"), String(PORT.signIn));
  await picture("door");
  await look(guardedWindow, `(window.tried = "asking", (window.__TAURI_INTERNALS__?.invoke("list") ?? Promise.reject("there is none")).then(() => { tried = "let"; }, () => { tried = "refused"; }), true)`);
  await until("the sign-in page is refused the app's commands", () => look(guardedWindow, `tried === "refused"`));
  await press(guardedWindow, "Let me in");
  // It is the second server, so its key gives it away.
  await sees(LIST, "holds the same key");
  assert.equal(door.signedIn, 1);
  await press(LIST, "Keep both");
  await until("the shell behind the door", () => look(guardedWindow, `location.port === "${PORT.door}" && ${NOBODY}`));
  await again();
  await until("the shell behind the door, without asking again", async () => { const now = await front(); return now === guardedWindow && (await look(now, `location.port === "${PORT.door}" && ${NOBODY}`)); });
  assert.equal(door.signedIn, 1);
  step("a sign-in page in front of a server is shown in the app, is given nothing of the app's, lets in, and is remembered");

  // Taking a server off the list signs this device out of it.
  await openList();
  await press(LIST, `Manage localhost:${PORT.door}`);
  await press(LIST, "Remove this server");
  await sees(LIST, "there is no password");
  await picture("remove");
  await press(LIST, "Keep it");
  await press(LIST, "Remove this server");
  await press(LIST, "Remove");
  await until("the server is off the list", async () => !(`http://localhost:${PORT.door}` in (await listed())));
  await until("what it kept is deleted", async () => (await kept(guardedWindow)).length === 0);
  await press(LIST, "Add a forge");
  await press(LIST, "On another server");
  await fill(LIST, "Where is it?", `localhost:${PORT.door}`);
  await press(LIST, "Add");
  await until("the sign-in page again", async () => { const now = await front(); return now && (await look(now, `document.title === "Who are you?"`)); });
  step("removing a server says what that means, deletes what it kept here, and its sign-in is asked for again");
}

let tunnel;
try {
  const moves = await moving(PORT.moves);
  const door = await guarded(PORT.door, PORT.signIn, PORT.two);
  if (far && needsMac) {
    const back = [PORT.one, PORT.two, PORT.moves, PORT.door, PORT.signIn].flatMap((port) => ["-R", `127.0.0.1:${port}:127.0.0.1:${port}`]);
    tunnel = spawn("ssh", ["-N", "-o", "BatchMode=yes", "-o", "ExitOnForwardFailure=yes", ...back, "-L", `127.0.0.1:${PORT.drive}:127.0.0.1:${PORT.drive}`, far], { stdio: "inherit" });
    tunnel.on("exit", (code) => { if (code) console.error(`the way to ${far} closed (${code})`); });
  }
  for (what of wanted) {
    DEVICE = DEVICES[what]();
    const stacks = [];
    try {
      DEVICE.build();
      for (const port of [PORT.one, PORT.two]) stacks.push(await start(port));
      if (far && needsMac) await until(`the way to ${far}`, () => mac(`curl -sf http://127.0.0.1:${PORT.one}/healthz >/dev/null && echo yes`) === "yes");
      Object.assign(moves, { to: PORT.one, asked: [], holds: null, isDown: false });
      door.signedIn = 0;
      await tryOut(...stacks, moves, door);
      assert.equal(DEVICE.crashed(), "", "nothing in the app panicked, also where it went on");
    } catch (error) {
      const crash = DEVICE.crashed();
      if (crash) console.error(`${what}: the app panicked:\n${crash}`);
      if (pictures) await picture("failed").catch(() => {});
      throw error;
    } finally {
      await DEVICE.quit();
      DEVICE.end();
      if (what === "mac") DEVICE.forget();
      for (const one of stacks) await one.stop();
    }
  }
} finally {
  tunnel?.kill();
  for (const server of servers) { server.closeAllConnections(); server.close(); }
}
