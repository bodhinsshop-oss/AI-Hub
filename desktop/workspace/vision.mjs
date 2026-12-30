// A text-only subscription bridge must never silently drop a picture.
export function supportsVision(model) {
  if (
    !model ||
    model.billing === 'plan' ||
    ['codex', 'claude-cli', 'grok-cli', 'deepseek'].includes(model.type)
  )
    return false
  if (typeof model.vision === 'boolean') return model.vision
  const id = model.id.toLowerCase()
  if (model.type === 'anthropic') return /claude-(?:[345]|sonnet|haiku|opus)/.test(id)
  if (model.type === 'gemini') return /gemini-(?:1\.5|[2-9])/.test(id)
  if (model.type === 'openai')
    return /^(?:gpt-(?:4o|4\.1|4\.5|[5-9])|o[134])/.test(id) && !/(?:o1-mini|o1-preview)/.test(id)
  return /(?:vision|llava|bakllava|pixtral|moondream|gemma-?3(?![.: -]1b)|qwen(?:[0-9.]+)?[-_.]?vl|internvl|minicpm-v|mistral-small-3\.1|gpt-4o)/i.test(
    id,
  )
}
export function withVision(type, message) {
  const { role, content, images } = message
  if (!images?.length) return { role, content }
  if (type === 'ollama') return { role, content, images: images.map((img) => img.data) }
  if (type === 'anthropic')
    return {
      role,
      content: [
        { type: 'text', text: content },
        ...images.map(({ data, mime }) => ({
          type: 'image',
          source: { type: 'base64', media_type: mime, data },
        })),
      ],
    }
  if (type === 'openai')
    return {
      role,
      content: [
        { type: 'input_text', text: content },
        ...images.map(({ data, mime }) => ({
          type: 'input_image',
          image_url: 'data:' + mime + ';base64,' + data,
          detail: 'auto',
        })),
      ],
    }
  return {
    role,
    content: [
      { type: 'text', text: content },
      ...images.map(({ data, mime }) => ({
        type: 'image_url',
        image_url: { url: 'data:' + mime + ';base64,' + data },
      })),
    ],
  }
}
