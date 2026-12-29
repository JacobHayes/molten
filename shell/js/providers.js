// The model providers that Settings knows by name, for a connection with an API key. This is a list and nothing more:
// one that is not in it is connected by its address, and adding a line here is all it takes to offer another.
//
// `api` is the wire API it is spoken to in (`runner/harness/native.mjs`), `baseUrl` where it is, and `keys` the page
// where a person gets a key. One without a `baseUrl` is what its wire API is named after: the runner knows where it is.
export const PROVIDERS = [
  { id: "anthropic", title: "Anthropic", api: "anthropic-messages", keys: "https://platform.claude.com/settings/keys" },
  { id: "cerebras", title: "Cerebras", api: "openai-completions", baseUrl: "https://api.cerebras.ai/v1", keys: "https://cloud.cerebras.ai" },
  { id: "deepseek", title: "DeepSeek", api: "openai-completions", baseUrl: "https://api.deepseek.com/v1", keys: "https://platform.deepseek.com/api_keys" },
  { id: "fireworks", title: "Fireworks", api: "openai-completions", baseUrl: "https://api.fireworks.ai/inference/v1", keys: "https://app.fireworks.ai/settings/users/api-keys" },
  { id: "google", title: "Google Gemini", api: "openai-completions", baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai", keys: "https://aistudio.google.com/apikey" },
  { id: "groq", title: "Groq", api: "openai-completions", baseUrl: "https://api.groq.com/openai/v1", keys: "https://console.groq.com/keys" },
  { id: "mistral", title: "Mistral", api: "openai-completions", baseUrl: "https://api.mistral.ai/v1", keys: "https://console.mistral.ai/api-keys" },
  { id: "moonshot", title: "Moonshot (Kimi)", api: "openai-completions", baseUrl: "https://api.moonshot.ai/v1", keys: "https://platform.moonshot.ai/console/api-keys" },
  { id: "openai", title: "OpenAI", api: "openai-responses", keys: "https://platform.openai.com/api-keys" },
  { id: "openrouter", title: "OpenRouter", api: "openai-completions", baseUrl: "https://openrouter.ai/api/v1", keys: "https://openrouter.ai/settings/keys" },
  { id: "together", title: "Together", api: "openai-completions", baseUrl: "https://api.together.xyz/v1", keys: "https://api.together.ai/settings/api-keys" },
  { id: "xai", title: "xAI", api: "openai-completions", baseUrl: "https://api.x.ai/v1", keys: "https://console.x.ai" },
];
