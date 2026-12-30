// Chat pages expose visible messages. Private tool traces and attachment bodies
// are never read by the extension. The review worker trusts only these fields.
export function visibleInput(input) {
  const { text, prompt, history, partial } = input
  if (typeof text !== 'string' || text.length > 40_000) return
  return {
    text,
    prompt: typeof prompt === 'string' ? prompt.slice(0, 4_000) : '',
    history: Array.isArray(history)
      ? history
          .slice(-9)
          .filter(Boolean)
          .map(({ text, prompt, score, disputed }) => ({
            text: typeof text === 'string' ? text.slice(0, 4_000) : '',
            prompt: typeof prompt === 'string' ? prompt.slice(0, 4_000) : '',
            score: Number.isFinite(score) ? score : null,
            disputed: Array.isArray(disputed)
              ? disputed
                  .slice(-10)
                  .filter((quote) => typeof quote === 'string')
                  .map((quote) => quote.slice(0, 750))
              : [],
          }))
      : [],
    partial: partial === true,
  }
}
