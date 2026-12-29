// What a provider's refusal comes to, for every wire API and every caller: the one place that reads a status and a
// provider's own error codes, and the one place that words what a person is told.
//
// Some refusals are about the account and not about what was asked, and each has one sentence that a run, a
// decide call and the check of a connection all say:
//
//   no_credit     the account has run out of what it pays with (402, or a provider's code for it under another status)
//   key_refused   the key is not taken (401, and 403 where it is about the key)
//   plan_limit    a subscription that is signed in with has reached its limit for now
//   too_many      asked too often right now (429); `retryAfter` is the wait the provider names, in seconds
//
// Anything else has no kind here, and is said by whoever caught it.

/** The providers that have a name people know them by, by the end of their host's name. */
const NAMED = [["openrouter.ai", "OpenRouter"], ["anthropic.com", "Anthropic"], ["openai.com", "OpenAI"], ["googleapis.com", "Google"], ["mistral.ai", "Mistral"], ["groq.com", "Groq"], ["x.ai", "xAI"], ["deepseek.com", "DeepSeek"], ["together.xyz", "Together"]];

/** What a provider at an address is called: its name where it has one, and else its host. "" for no address. */
export function providerName(address) {
  let host;
  try { host = new URL(String(address)).hostname.toLowerCase(); } catch { return ""; }
  return NAMED.find(([end]) => host === end || host.endsWith(`.${end}`))?.[1] ?? host;
}

/**
 * Which of the kinds a refusal is, or null: from the HTTP status (0 if there was none, as for an error in
 * the middle of a stream) and the provider's own error, `{ code, type, message }` as far as it gave them.
 */
export function kindOf(status, error = {}) {
  const code = `${error?.code ?? ""} ${error?.type ?? ""}`.toLowerCase();
  const said = String(error?.message ?? "").toLowerCase();
  // A provider that puts its error in the stream says the status as its code.
  const n = Number(status) || (/^\s*\d{3}\b/.test(code) ? Number(code.trim().slice(0, 3)) : 0);
  if (/subscription_sharing_usage/.test(code)) return "plan_limit";
  // OpenAI says an empty account as a 429, and Anthropic as a 400: the code and the words tell.
  if (n === 402 || /insufficient_quota|insufficient_credits|billing|payment_required|credit_balance/.test(code) || /credit balance is too low|insufficient credits|out of credits?|exceeded your current quota|requires more credits|payment required/.test(said)) return "no_credit";
  if (n === 401 || /invalid_api_key|authentication_error|invalid_authentication|unauthori[sz]ed/.test(code)) return "key_refused";
  // A 403 is the key's unless it says that it is about what was asked or where from.
  if (n === 403 && !/moderat|flagged|policy|region|country|not available/.test(`${code} ${said}`)) return "key_refused";
  if (n === 429 || /rate_limit|too_many_requests/.test(code)) return "too_many";
  return null;
}

/** The one sentence for a kind, with the provider's name where it is known. */
export function sentence(kind, provider = "") {
  if (kind === "no_credit") return provider ? `The provider account at ${provider} is out of credit.` : "The provider account is out of credit.";
  if (kind === "key_refused") return provider ? `${provider} refused the key.` : "The provider refused the key.";
  if (kind === "plan_limit") return "The ChatGPT plan has reached its limit for now. Its limits are at chatgpt.com/settings/usage.";
  if (kind === "too_many") return provider ? `${provider} is getting too many requests right now. Try again in a moment.` : "The provider is getting too many requests right now. Try again in a moment.";
  return "";
}

/** The wait a provider names before it is to be asked again, in seconds, or undefined if it names none. */
function waitOf(headers, message) {
  const ms = Number(headers?.get?.("retry-after-ms"));
  if (Number.isFinite(ms) && ms > 0) return ms / 1000;
  const after = headers?.get?.("retry-after");
  if (after) {
    const seconds = Number(after);
    if (Number.isFinite(seconds)) return Math.max(seconds, 0);
    const until = Date.parse(after);
    if (Number.isFinite(until)) return Math.max((until - Date.now()) / 1000, 0);
  }
  const worded = /try again in (\d+(?:\.\d+)?)\s*(ms|s\b|sec)/i.exec(String(message ?? ""));
  return worded ? Number(worded[1]) / (worded[2].toLowerCase() === "ms" ? 1000 : 1) : undefined;
}

/**
 * The error a provider's refusal stands for. Its message is the provider's own words, for a log or behind a fold.
 * `kind` is one of those or null, `plain` the sentence for a person ("" without a kind), `provider` what the
 * provider is called, `status` the HTTP status (0 for an error in a stream) and `retryAfter` the wait it names.
 */
export function refusal({ status = 0, error = {}, headers = null, address = "", words = "" }) {
  const own = typeof error === "string" ? { message: error } : error ?? {};
  let said = String(own.message ?? words ?? "");
  const code = own.code ?? own.type;
  if (code && typeof code === "string" && !said.includes(code)) said = said ? `${said} (${code})` : code;
  const kind = kindOf(status, own);
  const provider = providerName(address);
  const message = status ? (said ? `the provider answered ${status}: ${said}` : `the provider answered ${status}`) : said || "the provider failed";
  return Object.assign(new Error(message), { status, kind, provider, plain: sentence(kind, provider), retryAfter: waitOf(headers, said) });
}

/** The error an HTTP answer that is not a success stands for. `address` is where it was asked. */
export async function failure(response, address = response.url) {
  const body = await response.text().catch(() => "");
  let error = {};
  let words = "";
  try {
    const json = JSON.parse(body);
    error = typeof json.error === "object" && json.error ? json.error : { message: json.message ?? (typeof json.error === "string" ? json.error : "") };
  } catch { words = body.slice(0, 300); }
  return refusal({ status: response.status, error, headers: response.headers, address, words });
}
