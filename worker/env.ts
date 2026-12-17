export type Env = {
  ASSETS: Fetcher;
  /** OpenAI-compatible base URL. Defaults to OpenUI Gateway in wrangler.jsonc. */
  LLM_BASE_URL: string;
  LLM_MODEL: string;
  /** Secret. Without it the app answers from the built-in planner instead of a model. */
  LLM_API_KEY?: string;
  /** Secret. Without it player quotes are labelled samples. */
  MONID_API_KEY?: string;
};
