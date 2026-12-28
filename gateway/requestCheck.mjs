// What the page may send, and the request the API gets for it: the checks on a conversation and the one
// function that makes the body. They use nothing of Node, so a Worker can run them too.
// Design: docs/design/model-gateway.md.

const BLOCK_TYPES = {
  user: new Set(['text', 'tool_result', 'image']),
  assistant: new Set(['text', 'thinking', 'redacted_thinking', 'tool_use', 'fallback']),
};

/**
 * The image media types the Messages API reads (platform.claude.com/docs/en/build-with-claude/vision,
 * checked 12 December 2026). Only base64 sources: a url source would have the API fetch a page's choice of address.
 */
export const IMAGE_MEDIA_TYPES = ['image/jpeg', 'image/png', 'image/gif', 'image/webp'];
const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;

/** null if one image block is acceptable, else what is wrong. limits.maxImageBase64Chars counts base64 characters. */
function checkImage(b, limits) {
  const src = b.source;
  if (!src || typeof src !== 'object' || src.type !== 'base64') return 'An image must be sent as base64 data.';
  const extra = Object.keys(b).filter((k) => k !== 'type' && k !== 'source');
  if (extra.length) return `An image block may only have type and source, not ${extra.join(', ')}.`;
  const extraSrc = Object.keys(src).filter((k) => !['type', 'media_type', 'data'].includes(k));
  if (extraSrc.length) return `An image's source may only have type, media_type and data, not ${extraSrc.join(', ')}.`;
  if (!IMAGE_MEDIA_TYPES.includes(src.media_type)) return `An image must be one of ${IMAGE_MEDIA_TYPES.join(', ')}, not ${src.media_type}.`;
  if (typeof src.data !== 'string' || !src.data || src.data.length % 4 !== 0 || !BASE64.test(src.data)) return 'An image\'s data must be base64 with no line breaks.';
  if (src.data.length > limits.maxImageBase64Chars) return `An image is ${src.data.length} characters of base64; the limit is ${limits.maxImageBase64Chars}. Send a smaller image.`;
  return null;
}

/** null if the page's conversation is acceptable, else what is wrong with it. */
export function checkMessages(messages, limits) {
  if (!Array.isArray(messages) || messages.length === 0) return 'messages must be a non-empty list';
  if (messages.length > limits.maxMessages) return `This chat has reached ${limits.maxMessages} messages. Start a new one.`;
  if (messages[0]?.role !== 'user') return 'The first message must be from the user.';
  if (messages.at(-1)?.role !== 'user') return 'The last message must be from the user.';
  let images = 0, toolImages = 0, imageChars = 0;
  for (const [i, m] of messages.entries()) {
    if (!m || typeof m !== 'object' || !BLOCK_TYPES[m.role]) return `messages[${i}].role must be user or assistant`;
    const extra = Object.keys(m).filter((k) => k !== 'role' && k !== 'content');
    if (extra.length) return `messages[${i}] may only have role and content`;
    if (typeof m.content === 'string') {
      if (m.role === 'user' && m.content.length > limits.maxMessageChars) return `A message is ${m.content.length} characters; the limit is ${limits.maxMessageChars}.`;
      continue;
    }
    if (!Array.isArray(m.content) || m.content.length === 0) return `messages[${i}].content must be text or a list of blocks`;
    for (const b of m.content) {
      if (!b || !BLOCK_TYPES[m.role].has(b.type)) return `messages[${i}] may not hold a ${b?.type} block`;
      if (b.type === 'text' && m.role === 'user' && String(b.text ?? '').length > limits.maxMessageChars) return `A message is longer than ${limits.maxMessageChars} characters.`;
      if (b.type === 'image') {
        const bad = checkImage(b, limits);
        if (bad) return `messages[${i}]: ${bad}`;
        // Every image is sent again on every call, and above 20 the API tightens its per-image size limit.
        if (++images > limits.maxImages) return `This chat holds more than ${limits.maxImages} images. Start a new one.`;
      }
      if (b.type === 'image') imageChars += b.source.data.length;
      // The page's tools answer in text, and reference compare adds a diff image (base64 PNG,
      // checked like any other); anything else in a result (a document with a url) is refused.
      if (b.type === 'tool_result' && b.content !== undefined && typeof b.content !== 'string') {
        if (!Array.isArray(b.content) || !b.content.every((c) => (c?.type === 'text' && typeof c.text === 'string') || c?.type === 'image')) return `messages[${i}]: a tool result holds text and images only.`;
        for (const c of b.content) {
          if (c.type !== 'image') continue;
          const bad = checkImage(c, limits);
          if (bad) return `messages[${i}]: ${bad}`;
          // Counted apart from the person's images: the chat drops older diff images between requests and caps them within one
          // (src/agent/images.js trimToolImages and capToolImages), so a chat at the person's 20 still has room for them.
          if (++toolImages > limits.maxToolImages) return `A request holds more than ${limits.maxToolImages} images from tools; the page keeps only the newest.`;
          imageChars += c.source.data.length;
        }
      }
    }
  }
  // Everything but the images' data keeps the 2 MB budget the gateway had before images.
  const words = JSON.stringify(messages).length - imageChars;
  if (words > limits.maxTextBytes) return `This chat has ${words} characters besides its images; the limit is ${limits.maxTextBytes}. Start a new one.`;
  return null;
}

/** The request settings for one model: the shared ones with the model's own on top (null removes a key). */
function requestFor(cfg, model) {
  const own = cfg.choices.models.find((m) => m.id === model)?.request ?? {};
  const out = { ...cfg.request };
  for (const [k, v] of Object.entries(own)) { if (v === null) delete out[k]; else out[k] = v; }
  return out;
}

/**
 * The body of one call. cfg holds the shared request, each model's own and the instructions (system).
 * @param {any} cfg
 * @param {{ model: string, effort?: string | null, tools: any[], messages: any[] }} call the model and the effort are checked by the caller
 */
export function requestBody(cfg, { model, effort = null, tools, messages }) {
  const req = requestFor(cfg, model);
  if (effort != null) req.output_config = { ...(req.output_config ?? {}), effort };
  // The request's own cache_control marks the last message, whose entry only the same conversation finds again. This
  // second mark ends an entry at the tools and the system prompt, the same in every conversation, so all share it
  // (platform.claude.com/docs/en/build-with-claude/prompt-caching, checked 22 December 2026). The text is unchanged.
  const system = [{ type: 'text', text: cfg.system, ...(req.cache_control ? { cache_control: req.cache_control } : {}) }];
  return { model, stream: true, system, tools, tool_choice: { type: 'auto' }, messages, ...req };
}
