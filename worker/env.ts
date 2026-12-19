export type Env = {
  ASSETS: Fetcher;
  /** Model answers to fresh questions, reused by every visitor who asks the same thing. */
  SCREENS: KVNamespace;
  /** OpenAI-compatible base URL. Defaults to OpenUI Gateway in wrangler.jsonc. */
  LLM_BASE_URL: string;
  LLM_MODEL: string;
  /** "minimal", "low", "medium" or "high" for models that think first. Empty for models that do not. */
  LLM_REASONING_EFFORT?: string;
  /** Secret. Without it the app answers from the built-in planner instead of a model. */
  LLM_API_KEY?: string;
  /** Secret. Without it the Quotes block says player comments are unavailable; nothing is made up. */
  MONID_API_KEY?: string;
};
