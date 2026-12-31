// The public page's chat asks Claude through our own Worker (gateway/public/), which holds the key; the page holds only
// its address, from the preview's manifest. This file asks the Worker once whether it is ready, and has the words that
// chat needs. Design: docs/design/model-gateway.md, "The public chat".

/** What the visitor reads before the first message (Kim, 28 December 2026). */
export const NOTICE = 'You can ask the agent to do almost anything. Selected objects on the canvas can be used as context. Stemma also has access to knowledge bases, various skills and workflows. What you write, and the parts of the font it looks at, are sent to Anthropic by way of Cloudflare.';
/** What the public page says with the notice; the start of the chat (index.html) says it elsewhere. */
export const RELOAD = 'Reloading the page clears this chat.';
/** What stands under a message that a recording answers. */
export const RECORDED = 'This is a recording, not a reply to you.';
/** What the model reads where a tool made a picture. */
export const NO_PICTURE = '(Pictures are not sent in this chat. The numbers above hold.)';
/** What the agent reads with the skills there, some of which start from a picture. */
export const TAKES_NO_PICTURES = '[This chat takes no new pictures, so offer nothing that needs one sent, also where a skill below or a tool does.]';
export const NO_IMAGES = 'Pictures cannot be sent in this chat. Describe what you see instead.';
export const TOO_LONG = 'This chat has grown too long to go on. Your message is kept: start a new chat and send it there.';

/** The body of a refusal: the gateway gives error alone, the Worker a code and what goes with it. @typedef {{ error?: string, code?: string, index?: number, block?: number, whose?: string, again?: string }} Refusal */
/** What GET answers. @typedef {{ mode?: string, model?: string, effort?: string, label?: string, choices?: { models: unknown[], efforts: unknown[] }, view?: string }} ChatStatus */
/** @typedef {{ url: string, status: ChatStatus, limits: { requestBytes: number, messages: number } }} PublicChat */

/**
 * The Worker's chat when it says it is ready within waitMs, else null, and the page plays its recording. Asked once a page.
 * @param {string | undefined} url
 * @param {{ fetchImpl?: typeof fetch, waitMs?: number }} [options]
 * @returns {Promise<PublicChat | null>}
 */
export async function connectPublicChat(url, { fetchImpl = globalThis.fetch, waitMs = 3000 } = {}) {
  if (!url) return null;
  try {
    const res = await fetchImpl(url, { cache: 'no-store', signal: AbortSignal.timeout(waitMs) });
    const s = await res.json(), limits = s?.limits;
    const ready = res.ok && s.mode === 'live' && s.choices?.models?.length && s.choices.efforts?.length && limits?.requestBytes > 0 && limits.messages > 0;
    return ready ? { url, status: s, limits } : null;
  } catch { return null; } // slow, away or no JSON: the recording plays
}

/**
 * The visitor's words for a refusal of the Worker's, or undefined for one whose own sentence will do.
 * @param {Refusal | null | undefined} detail @param {(at: Date) => string} [hour] @param {(at: Date) => string} [date]
 */
export function refusalWords(detail, hour = (at) => at.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }), date = (at) => at.toLocaleDateString([], { month: 'long', day: 'numeric' })) {
  if (detail?.code === 'size') return TOO_LONG;
  // The Worker says what went wrong, and when to try again where it knows.
  if (detail?.error && ['upstream', 'count', 'failed'].includes(detail.code ?? '')) return `${detail.error} Your message is kept, and drawing and commands still work.`;
  const at = new Date(detail?.again ?? NaN);
  if (detail?.code !== 'limit' || Number.isNaN(at.getTime())) return undefined;
  const kept = 'Your message is kept, and drawing and commands still work.', rest = `${hour(at)}. ${kept}`;
  if (detail.whose === 'month') return `The chat has reached its limit for this month, for all visitors. It is back on ${date(at)} at ${rest}`;
  return detail.whose === 'visitor' ? `You have used today’s questions here. The chat is back at ${rest}` : `The chat has reached its limit for today, for all visitors. It is back at ${rest}`;
}

/** Whether a request with these messages is over what the Worker takes, so it is not sent. @param {unknown[]} messages @param {PublicChat['limits']} limits */
export const isOver = (messages, limits) => messages.length > limits.messages
  || new TextEncoder().encode(JSON.stringify(messages)).length + 100 > limits.requestBytes; // 100: the model, the effort and the braces round them
