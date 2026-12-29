// Secrets: the keys that a forge's apps call outside services with.
//
// An app names its keys in its source and never holds them: they are in the node's vault, sealed, and nothing reads
// one back. The shell draws this and no app's page does, because a key is typed here. It is sent once, to the
// node, and the field is emptied as it is read.
//
// A key is always set together with where it may be sent (its pin, `x-temper-vault-for`). The node gives a pinned
// key to the app's calls to that address and to nothing else, and refuses a new version of the app that would use
// it elsewhere. There is no way here to set a key without one: `setKey` is the only write, and it sends the pin.
// Every call goes through the gateway as the person, so the app's own policy says whether they may.

import { atGateway } from "../../system/address.mjs";

const VERSION = "x-temper-vault-version";
const FOR = "x-temper-vault-for";
/** How long what was read about an app's keys is shown before it is read again. */
const FRESH_MS = 20_000;

/** `<forge>/<app>` -> { at, loading, keys: [{ handle, version, for }] | null, refused, declared: Map<handle, { uses, ingress }> } */
const known = new Map();

async function call(ui, forge, app, method, path, headers = {}, body) {
  const answer = await fetch(`${atGateway(forge, app)}/${path}`, { method, headers: { Authorization: `Bearer ${await ui.tokenFor(forge, app)}`, ...headers }, body });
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
async function load(ui, forge, app) {
  const name = `${forge}/${app}`;
  const was = known.get(name) ?? { at: 0, keys: null, refused: null, declared: new Map() };
  if (was.loading) return;
  known.set(name, { ...was, loading: true });
  const [described, versions, vault] = await Promise.all([
    call(ui, forge, app, "GET", "openapi").catch(() => null),
    call(ui, forge, app, "GET", "versions").catch(() => null),
    call(ui, forge, app, "GET", "vault").then((v) => ({ keys: Array.isArray(v?.keys) ? v.keys : [] }), (refused) => ({ refused })),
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
  known.set(name, now);
  if (changed || was.at === 0) ui.render();
}

/**
 * Write a key of an app, pinned to `uses`, and see that the node holds it so. `ask(method, path, headers, body)`
 * makes a call about that app and throws `{ status, why }` when it is refused. Throws with why not, in words for a
 * person.
 */
export async function setKey(ask, handle, uses, value) {
  const pin = usesOf(uses).join(",");
  if (pin === "" || !usesOf(uses).every((part) => USE.test(part))) throw { why: "Say where the key may be sent, as in https://api.example.com. Several go with commas between." };
  if (value === "" || /[^\x20-\x7e]/.test(value)) throw { why: "A key has characters that can go in a header, and no line break." };
  const held = async () => (await ask("GET", "vault")).keys?.find((k) => k.handle === handle);
  try {
    const before = await held();
    await ask("POST", `vault/${handle}`, { "Content-Type": "application/octet-stream", [VERSION]: String(before?.version ?? 0), [FOR]: pin }, value);
  } catch (refused) {
    if (refused?.status === 403) throw { why: "Your role in this app may not set its keys. Its policy has to let your role write_vault_key." };
    if (refused?.status === 409) throw { why: "Somebody else was setting this key at the same moment. Try again." };
    throw { why: refused?.why ?? "The key was not set." };
  }
  // The node says what it holds the key for. One that is not pinned as asked is taken away again.
  const after = await held();
  if (after && String(after.for ?? "") === pin) return;
  if (after) await ask("DELETE", `vault/${handle}`, { [VERSION]: String(after.version) });
  throw { why: "The node did not pin the key to what was asked, so it was not kept." };
}

function keyRow(ui, forge, app, handle, held, declared) {
  const { h, form, attempt, state } = ui;
  const pinned = usesOf(held?.for);
  // A pin may name a module after `#`. The address before it is what the source's egress has to match.
  const fits = !held || !declared || declared.uses.length === 0 || declared.uses.some((use) => pinned.some((p) => p.split("#")[0] === use));
  const open = `secret:${forge}/${app}/${handle}`;
  const showing = !held || state.shown.secret === open;
  const suggested = held?.for || declared?.uses.join(", ") || "";
  return h("li", { class: "stack", "data-secret": handle, "data-secret-state": !held ? "needed" : pinned.length === 0 ? "unpinned" : "set" },
    h("div", { class: "row wraps" },
      h("strong", { class: "grow mono" }, handle),
      !held ? h("span", { class: "badge warn" }, "Needed, not set") : pinned.length === 0 ? h("span", { class: "badge warn" }, "Set, goes anywhere") : h("span", { class: "badge good" }, "Set"),
      held && h("button", { class: "plain", type: "button", "aria-expanded": String(showing), "aria-label": `Replace ${handle}`, onclick: () => { state.shown.secret = showing ? null : open; ui.render(); } }, "Replace"),
      held && h("button", { class: "plain", type: "button", "aria-label": `Delete ${handle}`, onclick: (e) => confirm(`Delete ${handle}? What the app does with it stops working until it is set again.`) && attempt(async () => {
        await call(ui, forge, app, "DELETE", `vault/${handle}`, { [VERSION]: String(held.version) });
        await load(ui, forge, app);
      }, e.target) }, "Delete")),
    held && pinned.length > 0 && h("p", { class: "quiet", "data-secret-for": held.for }, "Sent only to ", h("span", { class: "mono" }, pinned.join(", ")), "."),
    held && pinned.length === 0 && h("p", { class: "note" }, "This key was set without saying where it may go, so any version of the app may send it anywhere. Replace it to say where."),
    held && !fits && h("p", { class: "note" }, "The app now calls ", h("span", { class: "mono" }, declared.uses.join(", ")), ", which this key is not for, so the node withholds it. Replace it if that is where it should go."),
    !declared && h("p", { class: "quiet" }, "The app no longer names this key."),
    showing && declared && form(async (typed, el) => {
      // The key is read from the field and nowhere else, and the field is empty from then on, whatever comes next.
      const value = el.elements.value.value;
      el.elements.value.value = "";
      try {
        await setKey((...asked) => call(ui, forge, app, ...asked), handle, typed.uses, value);
        state.shown.secret = null;
      } finally {
        await load(ui, forge, app).catch(() => {});
      }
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
  const read = (app) => known.get(`${forge.id}/${app}`);
  const apps = forge.fields.apps.filter((app) => { const c = ui.shows(forge, app); return c && !c.missing && !c.coming; });
  for (const name of [...known.keys()]) if (!state.forges.some((f) => f.fields.apps.some((app) => `${f.id}/${app}` === name))) known.delete(name);
  for (const app of apps) if (Date.now() - (read(app)?.at ?? 0) > FRESH_MS) load(ui, forge.id, app).catch(() => {});
  const withKeys = apps.map((app) => ({ app, ...read(app) })).filter((a) => a.declared && (a.declared.size > 0 || (a.keys?.length ?? 0) > 0));
  return h("section", { class: "wide", "data-manage": "secrets" }, h("h3", null, "Secrets"),
    h("p", { class: "quiet" }, "Keys that apps here call outside services with. A key is kept where no page, person or agent reads it back. It goes only where you say."),
    withKeys.length === 0 && h("p", { class: "quiet", "data-secrets": "none" }, apps.some((app) => !read(app)?.at) ? "Looking…" : "No app here uses a key."),
    withKeys.map(({ app, keys, refused, declared }) => {
      const handles = [...new Set([...declared.keys(), ...(keys ?? []).map((k) => k.handle)])].sort();
      return h("div", { class: "field", "data-secrets-app": app },
        h("h4", { class: "label" }, ui.titled(forge, app)),
        refused
          ? h("p", { class: "note" }, refused.status === 403 ? "Your role may not see or set this app's keys. Its policy has to let admins write_vault_key." : "This app's keys could not be read.")
          : h("ul", null, handles.map((handle) => keyRow(ui, forge.id, app, handle, keys.find((k) => k.handle === handle), declared.get(handle)))));
    }));
}
