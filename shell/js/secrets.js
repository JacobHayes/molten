// Secrets: the keys that a forge's apps call outside services with.
//
// An app names its keys in its source and never holds them: they are in the node's vault, sealed, and nothing reads
// one back. The shell draws this and no app's page does, because a key is typed here. It is sealed in this browser
// to the runner's public key (`sealing.js`) and only the sealed text is sent; the field is emptied as it is read.
//
// A key is always set together with where it may be sent (its pin, `x-temper-vault-for`). The node gives a pinned
// key to the app's calls to that address and to nothing else, and refuses a new version of the app that would use
// it elsewhere. There is no way here to set a key without one. The gateway does not pass the pin on, so the write
// is made by the runner at the node itself, as the agent of whoever asked (`runner/secrets.mjs`); the list and
// taking a key away need no pin and go through the gateway as the person.
import { seal } from "./sealing.js";

const SYSTEM = "molten_system";
const VERSION = "x-temper-vault-version";
/** How long what was read about an app's keys is shown before it is read again. */
const FRESH_MS = 20_000;
/** How long the runner has to write a key before the asking is taken back. */
const WRITE_MS = 20_000;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/** app -> { at, loading, keys: [{ handle, version, for }] | null, refused, declared: Map<handle, { uses, ingress }> } */
const known = new Map();

async function call(ui, app, method, path, headers = {}) {
  const answer = await fetch(`/api/automatons/${app}/${path}`, { method, headers: { Authorization: `Bearer ${await ui.tokenFor(app)}`, ...headers } });
  const said = await answer.json().catch(() => null);
  if (!answer.ok) throw { status: answer.status, code: said?.code ?? "refused", why: said?.why ?? said?.error ?? `the node answered ${answer.status}` };
  return said;
}

/** The uses a pin names: with commas between, and none that is empty. */
const usesOf = (pin) => String(pin ?? "").split(",").map((part) => part.trim()).filter(Boolean);
const USE = /^(https?:\/\/[A-Za-z0-9.-]+(:\d{1,5})?(#[A-Za-z0-9]+)?|webhooks|ingress:[A-Za-z0-9_-]+#[A-Za-z0-9]+)$/;

/** What stands between the brackets of each `@temper.<what>(` in a source, strings and nested brackets included. */
function declarations(source, what) {
  const found = [];
  const opening = `@temper.${what}(`;
  for (let from = source.indexOf(opening); from >= 0; from = source.indexOf(opening, from + 1)) {
    let depth = 1;
    let i = from + opening.length;
    for (; i < source.length && depth > 0; i++) {
      const c = source[i];
      if (c === '"') { for (i++; i < source.length && source[i] !== '"'; i++) if (source[i] === "\\") i++; } else if (c === "(") depth++;
      else if (c === ")") depth--;
    }
    found.push(source.slice(from + opening.length, i - 1));
  }
  return found;
}
const said = (text, name) => text.match(new RegExp(`\\b${name}:\\s*"([^"]*)"`))?.[1] ?? "";
const listed = (text, name) => [...(text.match(new RegExp(`\\b${name}:\\s*\\[([^\\]]*)\\]`))?.[1] ?? "").matchAll(/"([^"]*)"/g)].map((m) => m[1]);

/**
 * The keys an app's source names, and for each the addresses that its egresses send it to: handle -> { uses,
 * ingress }. An ingress reads its key with a module, and its pin names that module's hash, which is not worked out
 * here.
 */
export function declaredIn(source) {
  const keys = new Map();
  const at = (handle) => keys.get(handle) ?? keys.set(handle, { uses: [], ingress: false }).get(handle);
  for (const text of declarations(source, "secret")) { const name = text.match(/^\s*"([^"]+)"/)?.[1]; if (name) at(name); }
  for (const text of declarations(source, "egress")) {
    const scheme = said(text, "scheme") || "https";
    const host = said(text, "host");
    const port = Number(text.match(/\bport:\s*(\d+)/)?.[1] ?? (scheme === "http" ? 80 : 443));
    if (!host) continue;
    const usual = (scheme === "https" && port === 443) || (scheme === "http" && port === 80);
    const origin = `${scheme}://${host}${usual ? "" : `:${port}`}`;
    for (const handle of listed(text, "secrets")) if (!at(handle).uses.includes(origin)) at(handle).uses.push(origin);
  }
  for (const text of declarations(source, "ingress")) for (const handle of listed(text, "secrets")) at(handle).ingress = true;
  return keys;
}

/** Read an app's keys anew: what its source names, and the names and pins of those the node holds. */
async function load(ui, app) {
  const was = known.get(app) ?? { at: 0, keys: null, refused: null, declared: new Map() };
  if (was.loading) return;
  known.set(app, { ...was, loading: true });
  const [described, versions, vault] = await Promise.all([
    call(ui, app, "GET", "openapi").catch(() => null),
    call(ui, app, "GET", "versions").catch(() => null),
    call(ui, app, "GET", "vault").then((v) => ({ keys: Array.isArray(v?.keys) ? v.keys : [] }), (refused) => ({ refused })),
  ]);
  const source = versions?.versions?.at(-1)?.source;
  const declared = typeof source === "string" ? declaredIn(source) : new Map();
  // What the node itself says the app names counts where the source could not be read.
  for (const entry of Array.isArray(described?.["x-temper-vault"]) ? described["x-temper-vault"] : []) {
    if (typeof entry?.handle !== "string") continue;
    if (!declared.has(entry.handle)) declared.set(entry.handle, { uses: [], ingress: false });
    if (entry.route) declared.get(entry.handle).ingress = true;
  }
  const now = { at: Date.now(), loading: false, declared, keys: vault.keys?.map((k) => ({ handle: String(k.handle), version: Number(k.version) || 0, for: String(k.for ?? "") })) ?? null, refused: vault.refused ?? null };
  const changed = JSON.stringify([was.keys, was.refused?.status, [...was.declared]]) !== JSON.stringify([now.keys, now.refused?.status, [...now.declared]]);
  known.set(app, now);
  if (changed || was.at === 0) ui.render();
}

/** Seal a key for the runner and have it written, pinned to `uses`. Throws with why not, in words for a person. */
async function setKey(ui, forge, app, handle, uses, value) {
  const parts = usesOf(uses);
  if (parts.length === 0 || !parts.every((part) => USE.test(part))) throw { why: "Say where the key may be sent, as in https://api.example.com. Several go with commas between." };
  if (value === "" || /[^\x20-\x7e]/.test(value)) throw { why: "A key has characters that can go in a header, and no line break." };
  const sealing = ui.state.service?.fields?.sealing_key;
  if (!sealing) throw { why: "The runner is not running, so no key can be set now." };
  const id = ui.sys.newId();
  const sealed = await seal(JSON.parse(sealing), value, id);
  await ui.sys.move("SecretWrite", id, "ask", { forge: forge.id, app, key: handle, uses: parts.join(","), sealed });
  const at = `tdata/SecretWrite('${id}')`;
  for (const end = Date.now() + WRITE_MS; Date.now() < end; await sleep(250)) {
    const now = (await call(ui, SYSTEM, "GET", at).catch(() => null))?.fields;
    if (now?.status === "Written") return;
    if (now?.status === "Refused") throw { why: now.why || "The key was not set." };
  }
  // Nothing took it up. The sealed key does not wait in a record for something that may never come.
  await ui.sys.move("SecretWrite", id, "withdraw", {}).catch(() => {});
  throw { why: "The runner did not answer, so the key was not set. Try again in a moment." };
}

function keyRow(ui, forge, app, handle, held, declared) {
  const { h, form, attempt, state } = ui;
  const pinned = usesOf(held?.for);
  // A pin may name a module after `#`. The address before it is what the source's egress has to match.
  const fits = !held || !declared || declared.uses.length === 0 || declared.uses.some((use) => pinned.some((p) => p.split("#")[0] === use));
  const open = `secret:${app}/${handle}`;
  const showing = !held || state.shown.secret === open;
  const suggested = held?.for || declared?.uses.join(", ") || "";
  return h("li", { class: "stack", "data-secret": handle, "data-secret-state": !held ? "needed" : pinned.length === 0 ? "unpinned" : "set" },
    h("div", { class: "row wraps" },
      h("strong", { class: "grow mono" }, handle),
      !held ? h("span", { class: "badge warn" }, "Needed, not set") : pinned.length === 0 ? h("span", { class: "badge warn" }, "Set, goes anywhere") : h("span", { class: "badge good" }, "Set"),
      held && h("button", { class: "plain", type: "button", "aria-expanded": String(showing), "aria-label": `Replace ${handle}`, onclick: () => { state.shown.secret = showing ? null : open; ui.render(); } }, "Replace"),
      held && h("button", { class: "plain", type: "button", "aria-label": `Delete ${handle}`, onclick: (e) => confirm(`Delete ${handle}? What the app does with it stops working until it is set again.`) && attempt(async () => {
        await call(ui, app, "DELETE", `vault/${handle}`, { [VERSION]: String(held.version) });
        await load(ui, app);
      }, e.target) }, "Delete")),
    held && pinned.length > 0 && h("p", { class: "quiet", "data-secret-for": held.for }, "Sent only to ", h("span", { class: "mono" }, pinned.join(", ")), "."),
    held && pinned.length === 0 && h("p", { class: "note" }, "This key was set without saying where it may go, so any version of the app may send it anywhere. Replace it to say where."),
    held && !fits && h("p", { class: "note" }, "The app now calls ", h("span", { class: "mono" }, declared.uses.join(", ")), ", which this key is not for, so the node withholds it. Replace it if that is where it should go."),
    !declared && h("p", { class: "quiet" }, "The app no longer names this key."),
    showing && declared && form(async (typed, el) => {
      // The key is read from the field and nowhere else, and the field is empty from then on, whatever comes next.
      const value = el.elements.value.value;
      el.elements.value.value = "";
      await setKey(ui, forge, app, handle, typed.uses, value);
      state.shown.secret = null;
      await load(ui, app);
    },
    h("div", { class: "fields", "data-keep": open },
      h("label", null, held ? "The new key" : "Key", h("input", { name: "value", type: "password", required: true, maxlength: 8192, autocomplete: "off", "data-1p-ignore": true, "data-lpignore": "true" })),
      h("div", { class: "field" },
        h("label", null, "Where it may be sent", h("input", { name: "uses", required: true, maxlength: 512, value: suggested, placeholder: "https://api.example.com", autocapitalize: "none", autocomplete: "off", spellcheck: "false" })),
        h("p", { class: "hint" }, declared.ingress && declared.uses.length === 0
          ? "This key checks what comes in. Say ingress:<name>#<the checking module's hash>, or webhooks for signing what the app sends out."
          : "The node puts the key on the app's calls to this address and on nothing else. A new version of the app that would send it elsewhere is refused."))),
    h("button", { class: "primary", "aria-label": `Set ${handle}` }, "Set")));
}

/** The keys of every app of a forge that names or holds one, for the forge's admins. */
export function secrets(ui, forge) {
  const { h, state } = ui;
  const apps = forge.fields.apps.filter((app) => { const c = state.catalog.get(app); return c && !c.missing && !c.building; });
  for (const app of [...known.keys()]) if (!state.forges.some((f) => f.fields.apps.includes(app))) known.delete(app);
  for (const app of apps) if (Date.now() - (known.get(app)?.at ?? 0) > FRESH_MS) load(ui, app).catch(() => {});
  const withKeys = apps.map((app) => ({ app, ...known.get(app) })).filter((a) => a.declared && (a.declared.size > 0 || (a.keys?.length ?? 0) > 0));
  return h("section", { class: "wide", "data-manage": "secrets" }, h("h3", null, "Secrets"),
    h("p", { class: "quiet" }, "Keys that apps here call outside services with. A key is sealed in this browser and kept where no page, person or agent reads it back. It goes only where you say."),
    withKeys.length === 0 && h("p", { class: "quiet", "data-secrets": "none" }, apps.some((app) => !known.get(app)?.at) ? "Looking…" : "No app here uses a key."),
    !state.service?.fields?.sealing_key && withKeys.length > 0 && h("p", { class: "note" }, "The runner is not running, so no key can be set now."),
    withKeys.map(({ app, keys, refused, declared }) => {
      const handles = [...new Set([...declared.keys(), ...(keys ?? []).map((k) => k.handle)])].sort();
      return h("div", { class: "field", "data-secrets-app": app },
        h("h4", { class: "label" }, ui.titled(app)),
        refused
          ? h("p", { class: "note" }, refused.status === 403 ? "Your role may not see or set this app's keys. Its policy has to let admins write_vault_key." : "This app's keys could not be read.")
          : h("ul", null, handles.map((handle) => keyRow(ui, forge, app, handle, keys.find((k) => k.handle === handle), declared.get(handle)))));
    }));
}
