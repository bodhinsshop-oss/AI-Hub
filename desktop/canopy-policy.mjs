export function canopyAccess(state, thread) {
  const chat = state.threads.find((t) => t.id === thread)
  const project = state.projects.find((p) => p.id === chat?.projectId)
  const deny = (cap) => state.settings.permissions[cap] === 'deny' || project?.permissions?.[cap] === 'deny'
  const current = !!chat && state.current === thread && (!chat.projectId || !!project)
  const blocked = !current || deny('app')
  const local = !!(chat?.localOnly || project?.localOnly)
  const denied = state.providers.some((p) => p.type === 'gemini' && p.access === 'deny')
  return { current, blocked, local, denied, browser: !deny('browser'), live: !blocked && !local && !denied }
}
