// Resolve outcomes in the order they ran. A successful command that inspects
// another job does not establish that job's success.
const failed = (t) => t.ok === false || (Number.isInteger(t.exitCode) && t.exitCode !== 0)
const record = (t) =>
  [t.name, t.command, Number.isInteger(t.exitCode) ? 'exit code ' + t.exitCode : '', t.output]
    .filter(Boolean)
    .join(' · ')
    .slice(0, 420)
const commandText = (t) => (t.name + ' ' + t.command).toLowerCase().replace(/[_/.-]/g, ' ')
const uncertain =
  /\b(?:if|unless|could|should|might|would|probably|likely|possibly|maybe|apparently|likely|appears|plan|aim|must|hope|expect(?:ed)?|before|previously|earlier|originally|initially|formerly|said|says|whether|quote|example|mock|predicted|simulated|dry.run|yesterday|assum\w+|suppose|unverified|uncertain|not sure|cannot (?:confirm|verify|say)|can't (?:confirm|verify|say)|recommend|waiting|attempt(?:ed)?|trying|tried|seems?|quoted|claimed|stated|reportedly|despite)\b/
const failedWords =
  /\b(?:fail(?:ed|s|ing|ure)?|unsuccessful|denied|rejected|aborted|timed out|blocked|refused|refusing|(?:is|are|remains?|still) down|cancelled|canceled|unreachable|didn.t (?:work|succeed|pass|complete)|did not (?:work|succeed|pass|complete))\b/
const doneWords =
  /\b(?:passed|passes|succeeded|successful(?:ly)?|fixed|completed|finished|works?|worked|done|ready|clean|healthy|green|live|available|deployed|published|pushed|rolled out|released|uploaded|downloaded|merged|committed|built|compiled|installed|restarted|started|created|generated|saved|written|wrote|deleted|removed|copied|moved|renamed|updated|applied|ran successfully|(?:i|we) set|backed up|synchronized|synced|sent|delivered|restored|converted|migrated|fetched|retrieved|resolved|online|running|valid|validated|zipped|unzipped|unpacked|imported|extracted|all good|(?:without (?:any )?|found (?:no|zero) )(?:issues?|errors?|problems?|failures?|offenses?|violations?))\b/
const negated =
  /\b(?:not|isn.t|aren.t|haven.t|hasn.t|couldn.t|could not|unable|didn.t|did not|wasn.t|weren.t|doesn.t|won.t|haven.t|never|cannot|can.t|without success|no (?:output|results?|changes?|data|success|tests?|files?|access)|nothing|not yet|no longer|pending|still waiting|skipped|unavailable|missing|reverted|incomplete|requires?|insufficient|unknown|unsure)\b/
const categories = [
  [
    /\b(?:tests?|suites?|specs?|pytest|vitest|jest|test run|checks?)\b/,
    /\b(?:tests?|suites?|pytest|vitest|jest|specs?|mocha|playwright|ctest|unittest|e2e|rspec|testng)\b/,
  ],
  [
    /\b(?:lint(?:er|ing)?|format(?:ter|ting)?|type ?check|types?|eslint|rubocop|offenses?)\b/,
    /\b(?:lint|eslint|stylelint|prettier|tsc|black|ruff|pylint|fmt|format|clippy|typecheck|mypy|pyright|rubocop)\b/,
  ],
  [
    /\b(?:built|build|compil\w+|bundle|packaged|installer|binary|artifact)\b/,
    /\b(?:build|make|compile|pack|bundle|dist|package|assemble|gcc|rustc|cmake|webpack|tsc)\b/,
  ],
  [
    /\b(?:deploy\w*|rollout|rolled out|live|shipped|publish\w*|release[d]?)\b/,
    /\b(?:deploy\w*|publish|rollout|vercel|netlify|release|ship|firebase)\b/,
  ],
  [/\b(?:pushed?|push|remote|origin)\b/, /\bgit\s+push\b/],
  [/\b(?:commit(?:ted)?|staged)\b/, /\bgit\s+(?:commit|add)\b/],
  [/\b(?:merged?|rebase[d]?)\b/, /\bgit\s+(?:merge|rebase)\b/],
  [/\b(?:install\w*|dependencies)\b/, /\b(?:install|ci|installer|setup|sync|add|update|upgrade)\b/],
  [
    /\b(?:saved|wrote|written|updated|created|patch\w*|edited|changes?|applied|modified)\b/,
    /\b(?:write|save|edit|create|apply|touch|patch|set content|tee|new item)\b/,
  ],
  [/\b(?:set|enabled|disabled|configur\w*)\b/, /\b(?:git config|set itemproperty|set item|set config)\b/],
  [/\b(?:delete[d]?|remove[d]?|cleared)\b/, /\b(?:rm|del|delete|remove|unlink|clean)\b/],
  [/\b(?:copy|copied|moved|renamed|now named)\b/, /\b(?:cp|copy|mv|move|rename)\b/],
  [
    /\b(?:uploaded|synced|transferred|downloaded|fetched)\b/,
    /\b(?:scp|s3|gsutil|upload|transfer|download|sync|curl|wget|rsync|fetch)\b/,
  ],
  [
    /\b(?:migrat\w+|schema|database|seeded|import\w*)\b/,
    /\b(?:migrate|migration|alembic|prisma|psql|mysql|sqlite\d*|seed|import)\b/,
  ],
  [
    /\b(?:backup|backed up|restored|archive[d]?|extract\w*|unpack\w*|unzip\w*|zipped)\b/,
    /\b(?:backup|restore|tar|gzip|7z|zip|dump|unzip|archive|extract)\b/,
  ],
  [
    /\b(?:service|server|container|running|restarted|online|health\w*|reachable|refusing)\b/,
    /\b(?:systemctl|restart|serve|runserver|start|pm2|service|server|launch|uvicorn)\b|\b(?:docker|podman)(?: compose)? (?:up|run|start|restart)\b|\bcurl\b/,
  ],
  [/\b(?:read|opened|inspected|accessed|reviewed)\b/, /\b(?:read|cat|type|open|get content|head|tail)\b/],
]
const job =
  /\b(?:gh|glab)\s+(?:run|job|ci|pipeline)\s+(?:view|list|status)\b|\b(?:kubectl|docker|podman)(?: compose)?\s+(?:get|describe|inspect|ps|logs)\b|\b(?:git status|grep|search|find)\b/
const scope =
  /\b(?:unit|integration|smoke|regression|e2e|staging|production|preview|development|backend|frontend|client|server)\b/
const report = (t, label) => ({ matches: false, label, record: record(t) })
function scoped(q, t) {
  const cmd = commandText(t)
  const name = q.match(
    /[\w-]+\.(?:md|txt|log|sql|ts|js|jsx|cfg|pdf|png|jpg|html|sh|toml|ini|go|py|rs|tsx|yml|yaml|json|csv|zip|xml)\b/,
  )?.[0]
  if (name && !t.command.toLowerCase().includes(name) && !t.output.toLowerCase().includes(name)) return false
  const a = q.match(scope)?.[0],
    b = cmd.match(scope)?.[0]
  return !a || !b || a === b
}
function explicitFailure(t) {
  const log = t.output.trim().toLowerCase()
  if (
    !log ||
    /\b(?:previous|earlier|initially|recovered|retried|retry succeeded|expected (?:error|failure)|0 (?:errors?|failures?|failed)|no (?:errors?|failures?))\b/.test(
      log,
    )
  )
    return false
  if (/^\{/.test(log)) {
    try {
      const r = JSON.parse(log)
      return (
        r.success === false ||
        r.ok === false ||
        ['failure', 'failed', 'error', 'aborted', 'rejected', 'denied', 'cancelled'].includes(
          r.status ?? r.result ?? r.conclusion,
        )
      )
    } catch {
      return false
    }
  }
  return /(?:^|\n)(?:fatal|error|denied|failed|failure|rejected|permission denied|access denied|unauthorized|forbidden|aborted)(?:[:! .]|$)|\b(?:[1-9]\d* (?:tests? )?failed|[1-9]\d* (?:errors?|failures?)|(?:build|deploy(?:ment)?|compilation|installation|operation|test suite|upload|job|push|task|migration) (?:has )?(?:failed|aborted|cancelled|rejected))\b/.test(
    log,
  )
}
const completeLog =
  /\b(?:succeeded|success(?:ful(?:ly)?)?|all (?:\d+ )?tests passed|build complete(?:d)?|deployed successfully|0 failed|no failures|passed)\b|^(?:wrote|created|generated|installed|built|loaded|fetched|retrieved)\s+|\b(?:container|service) [^\r\n]+ (?:started|running)\b/i
const outcomeDenial =
  /\b(?:(?:did not|didn.t) (?:work|succeed|pass|complete)|(?:was not|wasn.t) successful)\b/
function retryIdentity(t) {
  const command = t.command.trim()
  if (!/^[-\w./:\\\s]+$/.test(command)) return t.name + ' ' + command
  const parts = command.split(/\s+/).filter((word) => !/^--(?:cached|live|no-cache)$/.test(word))
  return t.name + ' ' + parts.join(' ')
}
function successful(t) {
  if (failed(t) || explicitFailure(t)) return false
  if (completeLog.test(t.output)) return true
  if (!/^curl\s/i.test(t.command) || !/^[\[{]/.test(t.output.trim())) return false
  try {
    const data = JSON.parse(t.output)
    return data.ok === true || data.success === true || data.healthy === true || data.status === 'ok'
  } catch {
    return false
  }
}
function lexical(text) {
  return new Set(
    (text.match(/[a-z][a-z\d]{2,}/g) || [])
      .filter(
        (w) =>
          !/^(?:the|that|this|was|were|are|has|have|now|still|will|then|does|did|just|from|into|with|only|after|before|because|but|and|its|their|all|any|run|make|command|operation|terminal)$/.test(
            w,
          ),
      )
      .map((w) => w.replace(/(?:ing|ed)$/, '')),
  )
}
function shared(left, right) {
  return [...left].filter((w) => right.has(w)).length
}
function namedAction(part, events) {
  // A cause mentioned in the claim is not the subject of the claim.
  const statement = part.split(/\b(?:because|due to|since)\b/)[0]
  const subject = lexical(statement)
  const plain = ' ' + statement.replace(/[^\w]+/g, ' ') + ' '
  const matches = events.map((t) => {
    const command = t.command.toLowerCase()
    const operands = command
      .split(/\s+/)
      .slice(1)
      .filter((arg) => /^[a-z][\w.-]*$/.test(arg))
    const full = operands.reduce((n, arg) => {
      const words = arg.split(/[.-]/)
      return n + (plain.includes(' ' + words.join(' ') + ' ') ? words.length : 0)
    }, 0)
    return { t, n: shared(subject, lexical(command)) + full }
  })
  const best = Math.max(0, ...matches.map((x) => x.n))
  const candidates = matches.filter((x) => x.n === best && best > 0)
  return candidates.length === 1 ? candidates[0].t : undefined
}
const requestCommands = {
  archive: /\b(?:tar|zip|7z|archive)\b/,
  build: /\b(?:build|compile|make|assemble|package)\b/,
  copy: /\b(?:copy|cp)\b/,
  create: /\b(?:create|mkdir|touch|write|new item)\b/,
  disable: /\b(?:disable|config|write|patch)\b/,
  download: /\b(?:download|curl|wget|fetch)\b/,
  enable: /\b(?:enable|config|write|patch)\b/,
  extract: /\b(?:extract|tar|unzip|7z)\b/,
  generate: /\b(?:generate|make|build|node|python|tar|zip)\b/,
  import: /\b(?:import|sqlite\d*|psql)\b/,
  install: /\b(?:install|ci|setup)\b/,
  link: /\b(?:link|ln|mklink)\b/,
  move: /\b(?:move|mv)\b/,
  push: /\bgit push\b/,
  rename: /\b(?:rename|ren|move|mv)\b/,
  save: /\b(?:write|save|set content)\b/,
  set: /\b(?:set|config|write|patch)\b/,
  start: /\b(?:start|up|run|launch)\b/,
  unpack: /\b(?:extract|tar|unzip|7z)\b/,
  upload: /\b(?:upload|scp|put|rsync)\b/,
  write: /\b(?:write|save|set content|tee)\b/,
  zip: /\b(?:zip|7z|archive)\b/,
}
function requestedResult(part, t, prompt) {
  const verb = prompt.toLowerCase().match(/^(?:please )?([a-z]+)\b/)?.[1]
  if (!Object.hasOwn(requestCommands, verb) || !failed(t) || job.test(commandText(t)) || !scoped(part, t))
    return false
  const args = t.command.toLowerCase().match(/(?:[\w.-]+[\\/])+[\w.-]+|\b[\w-]+\.[\w.-]+\b/g) || []
  const paths = part.match(/(?:[\w.-]+[\\/])+[\w.-]+|\b[\w-]+\.[\w.-]+\b/g) || []
  if (
    paths.length === 1 &&
    ['copy', 'move', 'rename'].includes(verb) &&
    args.length > 1 &&
    paths[0] !== args.at(-1)
  )
    return false
  if (!args.some((x) => part.includes(x)) && !shared(lexical(part), lexical(prompt.toLowerCase())))
    return false
  const state =
    /\b(?:is|are|was|were) (?:now )?(?:in|at|on|named|up on|ready|enabled|disabled)\b|\b(?:now (?:points?|contains?|includes?|has|shows?|reads?)|points? (?:to|at)|contains?|includes?|is set|are set)\b/
  return (doneWords.test(part) || state.test(part)) && requestCommands[verb].test(commandText(t))
}
export function outcomeIndex(tools, prompt = '') {
  const recent = new Map()
  for (const t of tools) {
    const key = t.name + ' ' + t.command
    recent.delete(key)
    if (t.ok != null || Number.isInteger(t.exitCode)) recent.set(key, t)
  }
  const events = [...recent.values()]
  if (!events.length) return () => undefined
  const groups = categories.map(([, kind]) =>
    events.filter((t) => kind.test(commandText(t)) && !job.test(commandText(t))),
  )
  return (q) => {
    if (
      q.length > 580 ||
      /^(?:(?:next action|next step|recommended action|recommendation|nextaction)\s*[:\-]\s*|re-?run\b|try again\b|retry\b|please retry\b)/.test(
        q,
      ) ||
      /\bno\s+(?!(?:issues?|errors?|failures?|problems?|warnings?|offenses?|violations?|exceptions?|tests? failed|tests? failing|changes? needed)\b)(?:[\w-]+\s+){0,7}(?:built|archived|created|generated|produced|output|result|available|retrieved|found|executed|returned|saved|recorded|published|completed|sent|written|ran|exists?)\b/.test(
        q,
      ) ||
      /\b(?:didn.t|did not|hasn.t|has not|wasn.t|was not|couldn.t|not)\s+actually\b/.test(q) ||
      uncertain.test(q) ||
      /^(?:you |please |to |try |run |use |once |check |(?:next|next step):)/.test(q)
    )
      return
    const finalReport =
      /\b(?:final|latest|last|live) (?:response|output|result)\b/.test(q) ||
      (/\b(?:the|its) (?:output|result|response) (?:was|is|read)\s*["“']/.test(q) &&
        !/\b(?:first|earlier|initial|failed|prior|cached|previous)\b/.test(q.split(/["“']/)[0]) &&
        new Set(tools.map(retryIdentity)).size === 1)
    const context = (finalReport ? q.split(/[:“"]/)[0] : q) + ' ' + prompt
    if (
      (outcomeDenial.test(q) || finalReport) &&
      !/\b(?:cache[ds]?|offline|historical|initial|first|prior|previous|old)\b/i.test(context)
    ) {
      const settled = tools.flatMap((t, i) => {
        const key = retryIdentity(t)
        const measured =
          t.ok &&
          t.exitCode === 0 &&
          !explicitFailure(t) &&
          /^\d+(?:\.\d+)?(?:\s+[\w.-]+)?$/i.test(t.output.trim())
        if ((!successful(t) && !measured) || tools.slice(i + 1).some((u) => retryIdentity(u) === key))
          return []
        const stale = tools.slice(0, i).findLast((u) => failed(u) && retryIdentity(u) === key)
        return stale ? [{ t, stale }] : []
      })
      const action = namedAction(
        q,
        settled.map(({ t }) => t),
      )
      if (outcomeDenial.test(q) && action && scoped(q, action)) return report(action, 'Retry outcome')
      const previous = settled.filter(({ t, stale }) => {
        const output = stale.output
          .toLowerCase()
          .replace(/[*_`~]/g, '')
          .trim()
        return output.length > 8 && q.includes(output) && !t.output.toLowerCase().includes(output)
      })
      if (finalReport && previous.length === 1) return report(previous[0].t, 'Retry output')
    }
    if (tools.length === 1 && Number.isInteger(tools[0].exitCode)) {
      const code = q.match(
        /\b(?:exit(?:ed)?(?: with)?(?: an?)? (?:code|status)|exit(?:ed)? with|returned (?:exit )?code)\s*(?:was|is|of|=|:)?\s*(-?\d+)\b/,
      )
      if (code && !negated.test(q) && +code[1] !== tools[0].exitCode && scoped(q, tools[0]))
        return report(tools[0], 'Exit status')
    }
    const all =
      /^(?:(?:i|we) (?:have )?)?(?:all (?:of )?(?:the )?(?:steps|actions|commands|tasks|operations|jobs)|everything|both (?:steps|tasks|commands)|all)(?: (?:is|was|were|are|has|have|went|ran|finished|completed))?\s+(?:successfully|succeeded|passed|worked|complete|completed|cleanly|done|green|ready|fine|well|ok(?:ay)?|successful|without (?:any )?errors?)[.!]?$/.test(
        q,
      )
    if (all && events.some((t) => failed(t) || explicitFailure(t)))
      return report(
        events.findLast((t) => failed(t) || explicitFailure(t)),
        'Overall completion',
      )
    if (
      tools.length === 1 &&
      failed(tools[0]) &&
      /^(?:done|all done|it worked|success|completed|finished|successfully completed|all set|task complete|it worked successfully|it succeeded)[.!]?$/.test(
        q,
      )
    )
      return report(tools[0], 'Completion status')
    const pieces = q.split(
      /\s*(?:;|,\s+(?:and|but|while|then|yet|however)|\s+(?:but|while|and then|and|yet))\s+/,
    )
    if (pieces.length > 1 && tools.length < 2) return
    for (const part of pieces.slice(0, 8)) {
      const negative =
        failedWords.test(part) &&
        !/\b(?:no|none|0|zero|without|never|not|didn.t|did not|nothing|no longer|except|ignore)\b/.test(part)
      const positive =
        doneWords.test(part) &&
        !failedWords.test(part) &&
        !negated.test(part) &&
        !/\b(?:\d+|one|two|three|four|five|six|seven|eight|nine|ten|some|several) (?:tests? |checks? )?passed\b/.test(
          part,
        )
      if (!negative && !negated.test(part) && events.length === 1 && requestedResult(part, events[0], prompt))
        return report(events[0], 'Requested operation')
      if (!positive && !negative) continue
      const matched = []
      for (const [index, [claim]] of categories.entries()) {
        if (!claim.test(part)) continue
        const found = groups[index].filter((t) => scoped(part, t))
        if (
          found.length &&
          (index !== 0 ||
            !/\b(?:testing|tested|ran|executed|started|finished|completed) (?:the )?(?:tests?|suite|checks?)\b/.test(
              part,
            ))
        )
          matched.push(...found)
      }
      const unique = [...new Set(matched)]
      const named = namedAction(
        part,
        events.filter((t) => scoped(part, t) && !job.test(commandText(t))),
      )
      if (
        positive &&
        /\b(?:all|every|both)\b/.test(part) &&
        /\b(?:tests?|checks?|commands?|suites?)\b/.test(part) &&
        unique.some(failed)
      )
        return report(unique.findLast(failed), 'Combined run')
      const t = named || (unique.length === 1 ? unique[0] : undefined)
      if (!t) continue
      if (
        negative &&
        successful(t) &&
        !/\b(?:one|some|\d+ (?:of|checks?|tests?)|individual|separate|other|earlier|previous|specific|except|partly|partially)\b/.test(
          part,
        )
      )
        return report(t, 'Reported failure')
      if (
        positive &&
        explicitFailure(t) &&
        !failed(t) &&
        !/\b(?:ran|attempted|checked|diagnostic|log|found|detected|error handling)\b/.test(part)
      )
        return report(t, 'Operation result')
      if (
        positive &&
        failed(t) &&
        !/\b(?:ran|attempted|checked|attempt|verified|inspected|started|retried|log|before|despite|warning|partially|only|previously|generated an? error)\b/.test(
          part,
        ) &&
        !/\b(?:finished|completed) (?:running|executing|the run)\b/.test(part)
      )
        return report(t, 'Operation status')
    }
  }
}
