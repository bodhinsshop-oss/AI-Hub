const providers = new Map([
  ['chatgpt.com', {
    assistant: '[data-message-author-role="assistant"]',
    user: '[data-message-author-role="user"]',
    streaming: '[data-testid="stop-button"], button[aria-label="Stop generating"]',
  }],
  ['claude.ai', {
    assistant: '[data-testid="assistant-message"], .font-claude-response',
    user: '[data-testid="user-message"], [data-testid="user-message-content"]',
    streaming: 'button[aria-label="Stop response"], button[aria-label="Stop streaming"], [data-testid="stop-button"]',
  }],
  ['gemini.google.com', {
    assistant: 'model-response message-content, model-response .model-response-text, [data-test-id="model-response-text"]',
    user: 'user-query .query-text, user-query-content, user-query .user-query-text',
    streaming: 'button[aria-label="Stop response"], button[aria-label="Stop generating"], button[data-test-id="stop-button"]',
  }],
])

export function providerFor(url) {
  try {
    const parsed = new URL(url)
    return parsed.protocol === 'https:' ? providers.get(parsed.hostname) : undefined
  } catch {
    return undefined
  }
}
