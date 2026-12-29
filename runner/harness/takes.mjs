// What a model takes besides text: pictures, PDFs, office documents, sound, video.
//
// It is settled for one model at one address, each word below over the ones before it:
//
//   1. `WAYS`      what the wire API or the agent has a place for, and what its provider's docs say it takes
//   2. `discover`  what the provider's own list of models says of this one, asked when files come
//   3. `refused`   what this model turned down in the last hour
//   4. `takes`     of the connection's settings: what its owner says
//
// Where nobody says, a file goes in as it is, and `native.mjs` asks again without it if the model turns it down. So
// a "no" in the table is there only where it is known, or where nothing would turn the file down in so many words.
import { providerName } from "./failure.mjs";
import { PICTURE_MOST } from "./files.mjs";

/** The sorts of file that a model may take as they are. */
export const SORTS = ["image", "pdf", "office", "audio", "video"];
const MB = 1024 * 1024;
const FILE = 20 * MB;

/**
 * The one table, checked against the docs it names on 2026-12-29. `at` is what `providerName` calls the provider, and
 * a row without it is for any other that speaks the wire API. A number is the most bytes of one file and 0 is none.
 * `sounds` are the only kinds of sound it reads, where it names them, and `as` how it wants a part put that others
 * take another way.
 */
const WAYS = [
  // https://platform.claude.com/docs/en/build-with-claude/vision: 10 MB in base64. No sound and no video; office documents as text (…/files).
  { way: "anthropic-messages", at: "Anthropic", image: 7.5 * MB, pdf: FILE },
  { way: "anthropic-messages", image: PICTURE_MOST, pdf: FILE },
  // https://developers.openai.com/api/docs/guides/file-inputs and …/guides/audio-understanding. No video.
  { way: "openai-responses", at: "OpenAI", image: FILE, pdf: FILE, office: FILE, audio: FILE, sounds: ["wav", "mp3", "m4a", "webm", "ogg"] },
  { way: "openai-responses", image: 8 * MB, pdf: FILE, audio: FILE },
  // https://developers.openai.com/api/docs/guides/file-inputs: of files, only a PDF; …/guides/audio-chat-completions
  { way: "openai-completions", at: "OpenAI", image: FILE, pdf: FILE, audio: FILE, sounds: ["wav", "mp3"] },
  // https://docs.mistral.ai/studio/document-processing/document-qna and …/studio/audio
  { way: "openai-completions", at: "Mistral", image: PICTURE_MOST, pdf: FILE, audio: FILE, as: { pdf: "document_url", audio: "bare" } },
  // https://docs.x.ai/developers/files: a file has to be uploaded there first, and is searched by a tool that costs extra.
  { way: "openai-completions", at: "xAI", image: PICTURE_MOST },
  // https://console.groq.com/docs/vision
  { way: "openai-completions", at: "Groq", image: PICTURE_MOST },
  // The parts of vLLM, OpenRouter, Google and others: https://docs.vllm.ai/en/latest/features/multimodal_inputs.html
  { way: "openai-completions", image: PICTURE_MOST, pdf: FILE, audio: FILE, video: FILE },
  // Agents say themselves whether they take pictures and sound (`ofAgent`). What becomes of a file that is embedded is
  // known from the adapters in `package.json` alone: Claude Code's makes a PDF a document for the model and drops
  // office files without a word, and Codex's writes any file into the prompt in base64.
  { way: "claude-code", image: 8 * MB, pdf: FILE, audio: FILE },
  { way: "codex", image: 8 * MB, audio: FILE },
  { way: "acp", image: 8 * MB, audio: FILE },
];

const none = Object.fromEntries(SORTS.map((sort) => [sort, 0]));
const plainWay = (way, at) => WAYS.find((row) => row.way === way && row.at === at) ?? WAYS.find((row) => row.way === way && !row.at) ?? {};

/** Take a yes or no for some sorts over what was known. A yes to what had no place counts as the most a file may have. */
function over(takes, said, by) {
  for (const sort of SORTS) {
    if (typeof said?.[sort] !== "boolean") continue;
    takes[sort] = said[sort] ? takes[sort] || FILE : 0;
    takes.by[sort] = by;
  }
  return takes;
}

/** What the table says of a way in, as `takesOf` gives it. */
const start = (way, at) => {
  const { image, pdf, office, audio, video, sounds, as = {} } = { ...none, ...plainWay(way, at) };
  return { image, pdf, office, audio, video, ...(sounds ? { sounds } : {}), as: { ...as }, by: Object.fromEntries(SORTS.map((sort) => [sort, "table"])) };
};

// ---- What a provider says of its models

const some = (yes) => (typeof yes === "boolean" ? yes : undefined);

/** What one entry of a list of models says the model takes, in the words of each that says so. Null if it says nothing. */
export function saidOf(model) {
  const { capabilities: can, architecture } = model ?? {};
  const kinds = architecture?.input_modalities ?? model?.input_modalities;
  if (Array.isArray(kinds)) {
    const has = (kind) => kinds.includes(kind);
    // OpenRouter and llama.cpp, whose list also has files, against the ones of xAI and the ChatGPT plan, which has not.
    return { image: has("image"), audio: has("audio"), video: has("video"), ...(architecture ? { pdf: has("file") } : has("file") ? { pdf: true } : {}) };
  }
  // Ollama: ["completion", "vision", "audio"]
  if (Array.isArray(can)) return { image: can.includes("vision"), audio: can.includes("audio") };
  const said = {
    // Anthropic, then Mistral and LM Studio, then Fireworks and Moonshot.
    image: some(can?.image_input?.supported) ?? some(can?.vision) ?? some(model?.supports_image_input) ?? some(model?.supportsImageInput) ?? some(model?.supports_image_in),
    pdf: some(can?.pdf_input?.supported),
    video: some(model?.supports_video_in),
  };
  return Object.values(said).some((one) => one !== undefined) ? said : null;
}

const ASKING_MS = 5_000;
const KEPT_MS = 60 * 60 * 1000;

/** Ask a provider what a model takes: `{ image, pdf, audio, video, as }`, each only where it says, or null. */
async function discover({ api, baseUrl, headers, fetch = globalThis.fetch }, model, signal) {
  const until = AbortSignal.any([AbortSignal.timeout(ASKING_MS), ...(signal ? [signal] : [])]);
  const ask = async (address, body) => {
    try {
      const answer = await fetch(address, { headers: { ...headers, ...(body ? { "Content-Type": "application/json" } : {}) }, redirect: "error", signal: until, ...(body ? { method: "POST", body: JSON.stringify(body) } : {}) });
      return answer.ok ? await answer.json() : null;
    } catch {
      return null;
    }
  };
  const at = providerName(baseUrl);
  const one = encodeURIComponent(model);
  // Anthropic gives its models by the page, and knows one by its alias too.
  if (api === "anthropic-messages") {
    const said = saidOf(await ask(`${baseUrl}/models/${one}`));
    if (said) return said;
  }
  if (at === "xAI") return saidOf(await ask(`${baseUrl}/language-models/${one}`));
  const list = await ask(`${baseUrl}/models`);
  const all = [list?.data, list?.models, list].find(Array.isArray) ?? [];
  // A server that has one model answers with it, whatever it was asked for.
  const mine = all.find((m) => (m.slug ?? m.id) === model) ?? (all.length === 1 ? all[0] : null);
  const said = saidOf(mine);
  if (said) return mine.owned_by === "llamacpp" ? { ...said, as: { video: "input_video" } } : said;
  // Two servers that people run themselves say it beside the API that they copy.
  if (at !== hostOf(baseUrl)) return null;
  const root = baseUrl.replace(/\/v\d+$/, "");
  const shown = saidOf(await ask(`${root}/api/show`, { model })); // Ollama
  if (shown) return shown;
  return saidOf((await ask(`${root}/api/v1/models`))?.models?.find?.((m) => m.key === model)); // LM Studio
}
const hostOf = (address) => { try { return new URL(address).hostname.toLowerCase(); } catch { return ""; } };

/** What was found out about models, by address and model: `{ until, said }`, and of what they turned down `{ until, sorts }`. */
const found = new Map();
const refused = new Map();
const keyOf = (provider, model) => `${provider.api} ${provider.baseUrl} ${model}`;
const fresh = (map, key) => { const had = map.get(key); return had && had.until > Date.now() ? had : null; };

/**
 * What a model behind a wire API takes: the most bytes of each sort in `SORTS`, `sounds`, `as`, and in `by` who said
 * so of each: "table", "provider", "refused" or "owner". Without `ask` the provider is not asked, and only what it
 * said in the last hour counts. `anew` forgets what was found out before.
 */
export async function takesOf(provider, model, { ask = true, anew = false, signal } = {}) {
  const key = keyOf(provider, model);
  if (anew) refused.delete(key);
  if (ask && model && (anew || !fresh(found, key))) {
    const said = await discover(provider, model, signal);
    // One that could not be asked just now is asked again before long.
    found.set(key, { said, until: Date.now() + (said ? KEPT_MS : KEPT_MS / 12) });
  }
  const said = fresh(found, key)?.said;
  const takes = over(start(provider.api, providerName(provider.baseUrl)), said, "provider");
  Object.assign(takes.as, said?.as);
  over(takes, Object.fromEntries([...(fresh(refused, key)?.sorts ?? [])].map((sort) => [sort, false])), "refused");
  return over(takes, provider.set, "owner");
}

/** What an agent takes, by what it said of itself when it was started (`promptCapabilities`) and what is known of its kind. */
export function ofAgent(kind, can = {}, set) {
  const takes = start(kind);
  over(takes, { image: can.image === true, audio: can.audio === true, ...(can.embeddedContext ? {} : { pdf: false }) }, "provider");
  return over(takes, set, "owner");
}

// ---- What a refusal is about

const ABOUT = { image: /\bimages?\b|image_url|input_image|\bvision\b|mmproj/i, pdf: /\bpdfs?\b|\bdocuments?\b|document_url|\bfiles?\b|input_file|file_data/i, office: /\bdocuments?\b|\bfiles?\b|input_file|file_data|mime/i, audio: /audio/i, video: /video/i };
/** Words of an error that is about this one file and not about what the model takes at all. */
const THIS_ONE = /too (large|big|long|many)|exceed|maximum|\blimit|corrupt|damaged|could not (process|decode|read)|unable to (process|decode)|context/i;

/** Whether an error without a status that tells is about something that was sent besides text. */
export const aboutFiles = (words) => /\b(images?|input_image|vision|audio|video|multimodal|mmproj|pdfs?|input_file)\b/i.test(String(words ?? ""));

/**
 * Which of the sorts that were `sent` to leave out after a refusal in these `words`: those that it names, or else
 * whatever is least often taken, which is all but the pictures if there was more.
 */
export function leftOut(words, sent) {
  // "Invalid value: 'file'. Supported values are: 'text', 'image_url'": what comes after is what it does take.
  const said = String(words ?? "").split(/supported (?:values|types|formats)|expected|must be|one of|allowed/i)[0];
  const named = sent.filter((sort) => ABOUT[sort].test(said));
  return named.length > 0 ? named : sent.length > 1 ? sent.filter((sort) => sort !== "image") : sent;
}

/** Keep for a while that a model turned these sorts down, with these words, and answered once they were left out. */
export function remember(provider, model, sorts, words) {
  if (THIS_ONE.test(words)) return;
  const key = keyOf(provider, model);
  refused.set(key, { until: Date.now() + KEPT_MS, sorts: new Set([...(fresh(refused, key)?.sorts ?? []), ...sorts]) });
}

/** What a model takes in short, for whoever looks at its connection: `{ image: { yes, by }, … }`. */
export const shortly = (takes) => Object.fromEntries(SORTS.map((sort) => [sort, { yes: takes[sort] > 0, by: takes.by[sort] }]));
