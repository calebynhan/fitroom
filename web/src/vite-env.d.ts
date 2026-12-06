/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** "openai" for the paid four-view generator; anything else (or unset) = the free try-on Space. */
  readonly VITE_PHOTO_ENGINE?: string;
  /** "owner/name" of our own duplicate of the FASHN VTON v1.5 Space; unset = FASHN's (always the fallback). */
  readonly VITE_TRYON_SPACE?: string;
  /** Our own try-on server (tryon-server/), e.g. http://localhost:7860: used instead of any Space, no allowance. */
  readonly VITE_TRYON_URL?: string;
  /** FitRoom's listing in ChatGPT's Plugin Directory; set = the About section offers "Use FitRoom in ChatGPT". */
  readonly VITE_CHATGPT_PLUGIN_URL?: string;
}
