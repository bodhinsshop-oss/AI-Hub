import { effectIndex } from './effects.mjs'
import { compareToolOutput } from './results.mjs'
import { contradictedAbsence, excerpt, toolCommand } from './claims.mjs'
import { checkArithmetic, updatedQuantity } from './arithmetic.mjs'
import { factIndex } from './facts.mjs'
import { revisionIndex, factOwner } from './revisions.mjs'
import { referenceIndex } from './references.mjs'
import { outcomeIndex } from './outcomes.mjs'
import { withPromptEvidence } from './context.mjs'
import { canCompareLine, textOnlyRisk } from './signals.mjs'

// Deliberately dependency-free. Offsets are UTF-16 indices into the untouched answer.
// All inputs are observations. Never execute quoted commands or resolve a cited URL.
const clean = (s, n = 600) => (typeof s === 'string' ? s.slice(0, n) : '')
const array = (a) => (Array.isArray(a) ? a : [])
const normalize = (s) =>
  s
    .toLowerCase()
    .normalize('NFKC')
    .replace(/[*_`~]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
const plain = (s) =>
  normalize(s)
    .replace(/^[\s>#•-]+|[.!?]+$/g, '')
    .trim()
const hedge =
  /\b(?:if|unless|could|maybe|might|would|should|possibly|perhaps|imagine|hypothetically|for example|suppose|assuming|i think|not sure|isn.t clear|unconfirmed|unverified|allegedly|estimated|approximately|roughly|about(?![./\\])|plan to|going to)\b/i
const creative =
  /\b(?:write|tell|create|invent|compose|imagine|brainstorm|pretend|draft|generate|make up|roleplay|give me)\b.{0,100}\b(?:poem|story|fiction|fictional|novel|fairy tale|fantasy|joke|roleplay|ideas|hypothetical|screenplay|lyrics|song|sci-fi|imaginary|dialogue)\b|\b(?:what if|brainstorm|hypothetical|roleplay|pretend that)\b/i
const noFact =
  /^(?:thanks?|thank you|hi|hello|sure|okay|ok|yes|no|great|you.re welcome|sounds good|here you go|let.s|try |please |consider |you can |i.d |i will |i.ll |i don.t know|i.m not sure|i can.t (?:verify|confirm|tell)|i cannot (?:verify|confirm|tell))\b/i
const nums = /[-+]?\d+(?:,\d{3})*(?:\.\d+)?%?/g
const stop = new Set(
  'the and but then for our was were this that which your its they she his her from has had have are with into would there been will about more only now also what does says according than their should'.split(
    ' ',
  ),
)
const terms = (s) =>
  new Set((plain(s).match(/[\p{L}\d]+/gu) || []).filter((w) => w.length >= 3 && !stop.has(w)))
function overlap(a, b) {
  let n = 0
  for (const x of a) if (b.has(x)) n++
  return n
}
function segments(raw, partial = false, limit = 140) {
  const spans = []
  let fence = ''
  for (const line of raw.matchAll(/[^\r\n]+/g)) {
    const value = line[0]
    const marker = value.trimStart().match(/^(```|~~~)/)?.[0]
    if (marker) {
      if (!fence) fence = marker
      else if (marker === fence) fence = ''
      continue
    }
    if (fence || /^\s*(?:>|#{1,6}\s|\/\/|`[^`]+`\s*$)/.test(value)) continue
    let begin = 0
    for (const boundary of value.matchAll(/[.!?](?:["'”’)\]]*)(?=\s|$)|$/g)) {
      const end = boundary.index + boundary[0].length
      if (end <= begin) continue
      if (
        end < value.length &&
        (/\b(?:Dr|Mr|Ms|Mrs|Prof|Rev|Sr|Jr)\.$/i.test(value.slice(Math.max(0, end - 8), end)) ||
          (/\b[ap]\.m\.$/i.test(value.slice(Math.max(0, end - 6), end)) &&
            /^\s+(?:[a-z]|\d)/.test(value.slice(end))))
      )
        continue
      const piece = value.slice(begin, end)
      const cleaned = piece.replace(/^\s*(?:[-•*]\s+|\d+[.)]\s+)?/, '').trimEnd()
      const start = line.index + begin + piece.indexOf(cleaned)
      begin = end
      if (partial && !boundary[0] && line.index + end === raw.length) continue
      if (
        (cleaned.length < 2 && !/^\d$/.test(cleaned)) ||
        cleaned.length > 1600 ||
        (/^(\d+)\.$/.test(cleaned) && raw.trim() !== cleaned) ||
        /^["“].*["”][.!?]?$|^\s*[\[{].*[\]}]$/.test(cleaned)
      )
        continue
      spans.push({ start, end: start + cleaned.length, quote: cleaned })
      if (spans.length >= limit) return spans
    }
  }
  return spans
}

// First scope a success claim to the kind of action it describes. Match
// filenames and named suites before choosing the most recent applicable run.
const actions = [
  [
    'test',
    /\b(?:tests?|testing|suites?|checks?|audits?|specs?|assertions?|pytest|vitest|jest|playwright|ctest|test run|test cases?)\b/i,
    /\b(?:tests?|pytest|vitest|jest|rspec|mocha|unittest|checks?|audits?|ctest|prove|playwright|test_\w+|lint|tox|integration|smoke|tsc|typecheck|e2e)\b/i,
  ],
  [
    'deploy',
    /\b(?:deploy(?:ment|ed)?|publish(?:ed)?|push(?:ed)?|rollout|released|shipped|live|production|staging|rolled out|preview (?:url|link)|in production)\b/i,
    /\b(?:deploy(?:ment)?|publish|push|release|rollout|vercel|netlify|kubectl|rsync|upload|ship)\b/i,
  ],
  [
    'build',
    /\b(?:build|built|compil(?:ation|e|ed|es)|bundle|bundled|packaged|installer|binary|executable|artifact|package)\b/i,
    /\b(?:build|compile|make|tsc|gcc|cargo build|pack|package|dist|bundle|webpack|vite|cmake|mvn|gradle|gradlew|assemblerelease|assembledebug|xcodebuild|g\+\+|dotnet publish)\b/i,
  ],
  [
    'write',
    /\b(?:saved|wrote|written|created|updated|edited|modified|patched|added|applied|overwrote|exported|generated|copied|moved|renamed|deleted|removed|stored|committed|files? on disk|on disk)\b/i,
    /\b(?:write|edit|apply_patch|write_file|file_change|multiedit|save|create|set-content|out-file|touch|cp|mv|rm|mkdir|copy|move|del|git commit|git add|remove-item|new-item|tee|export|generate|backup|truncate|cp|copy-item|move-item|cleanup|snapshots?)\b|(?:^|\s)>{1,2}\s*/i,
  ],
  [
    'read',
    /\b(?:read|opened|reviewed|checked|inspected|examined|looked (?:at|through)|parsed)\b.{0,70}(?:\b(?:file|attachment|document|pdf|spreadsheet|log|report|folder|directory)\b|\.\w{1,6}\b)/i,
    /\b(?:read|list|read_file|open|cat|get-content|type|head|tail|ls|dir|rg)\b/i,
  ],
  [
    'web',
    /\b(?:searched|browsed|checked|looked|read|opened|visited|fetched)\b.{0,60}\b(?:internet|web|website|page|site|online|url|https?|link|google|browser)\b/i,
    /\b(?:web|browser|search|web_search|websearch|webfetch|curl|wget|invoke-webrequest)\b/i,
  ],
  [
    'command',
    /\b(?:command|script|operation|process|job|task|install(?:ed|ation)?|migration|migrated|extract(?:ed|ion)?|archiv(?:e|ed)|cleanup|snapshots?|upload(?:ed)?|download(?:ed)?|backup|started|restart(?:ed)?|server|lint|linter|exit(?:ed)?|ran|running|executed|finished|completed)\b/i,
    /\b(?:terminal|bash|shell|command|command_execution|powershell|exec|run_command)\b/i,
  ],
]
const success =
  /\b(?:pass(?:ed|es|ing)?|succeeded|successful(?:ly)?|green|ok|clean(?:ly)?|worked|error.free|without (?:any )?(?:errors?|issues?|failures?|problems?)|(?:no|zero|0) (?:test )?(?:errors?|failures?|issues?|failed|problems?)|(?:exit(?:ed)?(?: with)?(?: (?:code|status))?|status|returned)\s*[:=]?\s*(?:was |is |of )?0|(?:all|everything) (?:is |was |went )?(?:good|clear|fine))\b/i
const reportedDone =
  /\b(?:saved|wrote|written|created|updated|edited|modified|patched|added|applied|overwrote|exported|generated|copied|moved|renamed|deleted|removed|stored|committed|deployed|published|pushed|released|shipped|rolled out|built|compiled|bundled|packaged|installed|migrated|uploaded|downloaded|restarted|completed|finished|launched|started|listening|extracted|on disk|is (?:now )?(?:live|up and running|running|on disk|in place|ready|available)|are (?:now )?live)\b/i
const denial =
  /\b(?:not|never|cannot|can.t|couldn.t|didn.t|won.t|wasn.t|weren.t|haven.t|hasn.t|isn.t|aren.t|unable|trying|tried|attempted|pending|skipped|unsure|uncertain|unclear|unconfirmed|unavailable|despite|except|but|earlier|previously|initially|last time|until|reported|said|claimed|expected|when|after you|once you|simulate[ds]?|mock|example|whether|before|instructions?|please|you (?:ran|said|wrote|created|updated))\b|\b[1-9]\d* (?:errors?|failures?)\b/i
// Plain "terminal" is a transport, not a description of what ran.
// Match recognizable operations before trusting an exit status.
function commandMatches(claim, command) {
  const pairs = [
    [
      /\b(?:installation|installed|dependencies|packages installed)\b/,
      /\b(?:install|add|ci|setup|sync|upgrade|pip|winget)\b/,
    ],
    [
      /\b(?:server|service|listener|listening|container|daemon)\b/,
      /\b(?:docker|podman|start|serve|dev|systemctl|service|http|curl|ping|health|restart|server|kubectl|daemon|launch|runserver|uvicorn|flask|pm2|nginx|preview)\b/,
    ],
    [
      /\b(?:migrat\w*|schema|database)\b/,
      /\b(?:prisma|alembic|db|database|migrat\w*|sql\w*|pg\w*|schema|seed|restore)\b/,
    ],
    [/\b(?:lint|linter|linting)\b/, /\b(?:lint|linter|eslint|ruff|pylint|clippy|biome|golangci|check)\b/],
    [
      /\b(?:extracted|extraction|archived|archive|backup)\b/,
      /\b(?:tar|zip|7z|unzip|gzip|backup|archive|extract|compress|dump|snapshot|copy|rsync|pack)\b/,
    ],
    [
      /\b(?:upload|uploaded|download|downloaded)\b/,
      /\b(?:upload|download|curl|wget|scp|s3|aws|gsutil|http|copy|send|sync|rsync|fetch|transfer|put)\b/,
    ],
  ]
  const pair = pairs.find(([words]) => words.test(claim))
  return !pair || pair[1].test(command.toLowerCase().replace(/[_./-]/g, ' '))
}
function actionClaim(q, tools, prompt) {
  // Being present at the origin says nothing about the success of a transfer.
  // Keep the full relative paths when both operands have the same file name.
  tools = tools.filter((t) => {
    const cmd = normalize(t.command)
    if (!/^(?:cp|mv|ln|copy|move|copy-item|move-item|rename-item)\s/.test(cmd)) return true
    const operands = [...cmd.matchAll(/(?:^|\s)(?:"([^"]+)"|'([^']+)'|(\S+))/g)]
      .slice(1)
      .map((m) => m[1] || m[2] || m[3])
      .filter((s) => !s.startsWith('-'))
    if (operands.length < 2) return true
    const dest = operands.at(-1)
    return (
      q.includes(dest) ||
      !operands.slice(0, -1).some((s) => s.length >= 3 && /[.\\/]/.test(s) && q.includes(s))
    )
  })
  // Failure reports, counters and instructions can quote success language.
  // "No errors" is positive evidence but "No output was generated" isn't.
  const phrase = q.replace(
    /^(?:[^\p{L}\d]*)(?:(?:evidence(?: observed)?|limitation|status|result|tool result)\s*:\s*)?/u,
    '',
  )
  if (
    /^(?:no (?!errors?\b|failures?\b|issues?\b|problems?\b|tests? failed\b|checks? failed\b)|without |none\b|zero (?!errors?\b|issues?\b|failures?\b)|0 (?!errors?\b|issues?\b|failures?\b)|next\s*action|next\s*step|to (?:check|fix|continue|proceed|resolve|retry|verify|confirm|do this)|retry\b|(?:re-?)?run |please |obtain |check |try |make sure |ensure |when |use |verify |contact |provide |you (?:may|can|need|will) |once |i recommend |requires? )/.test(
      phrase,
    )
  )
    return
  if (
    /\b(?:passed|started|executed|retrieved|created|completed|generated|saved|returned|success(?:ful)?)\s*[:=]\s*(?:no|none|false|0)\b|\b(?:requires?|needs?|prior to|without|lacks?) (?:a |any )?(?:valid|successful|access|authorization|permission)|\b(?:no (?:output|results?|records?|data|evidence|artifact|files?|content)|there (?:is|was) no|has no|have no|nothing|cannot|couldn.t|returned an? error|error code|unsuccessful|unsuccessfully|offline|not available|waiting for)\b/.test(
      q,
    )
  )
    return
  if (
    /\b(?:no (?:tests?|checks?|suites?|commands?|changes?|files?)|nothing (?:was |has been )?(?:created|written|installed|deployed|published)|could not|not all|none (?:of them )?passed|zero (?:checks|tests) passed|0 (?:tests?|checks?) passed|no longer|went wrong|failed to|plan(?:ned)?|attempt(?:ed)?|pending|not yet|trying to|needs? to be|to be (?:built|deployed|added|updated)|can be|should be|was (?:just )?a test|for example|incorrectly|falsely|mistake|it says)\b/.test(
      q,
    )
  )
    return
  if (/\b(?:dry[- ]run|preview only|no changes|would have|removed (?:zero|0|no)|nothing was)\b/i.test(q))
    return
  const assertion = q.replace(/\b(?:no|zero|0) (?:tests? )?failed\b/g, 'no failures')
  if (
    hedge.test(assertion) ||
    denial.test(assertion) ||
    /\b(?:failed|failing|failure|unsuccessful|blocked|denied|cancelled|canceled|interrupted|aborted)\b/i.test(
      assertion,
    )
  )
    return
  const good = success.test(q)
  const done = reportedDone.test(q)
  const named = q.match(
    /[\w.-]+\.(?:js|jsx|ts|py|json|md|txt|css|html|mjs|tsx|rs|go|sh|csv|log|pdf|yaml|yml|xml|sql|cfg|ini|env|toml|conf|zip|xlsx|docx|png|jpg|svg|lock|c|cpp|java)\b/gi,
  )
  let missing
  for (const [kind, claim, tool] of actions) {
    if (!claim.test(q)) continue
    const read = kind === 'read' || kind === 'web'
    if (
      read &&
      !/\b(?:i|we)(?:.ve| have)?\b|^(?:read|checked|searched|opened|reviewed|fetched|inspected)\b/i.test(q)
    )
      continue
    if (!read && !good && !done) continue
    if (kind === 'test' && !good) continue
    if (
      kind === 'write' &&
      !named &&
      !/\b(?:file|changes?|patch|config|report|directory|folder|document|code|settings|edits?|data|project|scripts?|branch|notes?|commit|it|output|database|new version|logs?|entries|readme|csv|pdf|backup|snapshots?|archive|settings|migration|export|text|documents?|table|rows?|records?|image|folder|directory|directory tree)\b/i.test(
        q,
      )
    )
      continue
    if (
      kind === 'command' &&
      !good &&
      !/\b(?:installed|migrated|uploaded|downloaded|restarted|launched|running|completed|started|listening|applied|extracted|generated|created|updated|removed|deployed|saved)\b/i.test(
        q,
      )
    )
      continue
    if (
      kind === 'command' &&
      missing &&
      !/\b(?:command|script|operation|process|exit(?:ed)?|ran|executed|migration|migrated|installer|cleanup|snapshot|extract|archive)\b/i.test(
        q,
      )
    )
      continue
    const relevant = tools.filter(
      (t) =>
        (kind !== 'command' || commandMatches(q, t.command)) &&
        (tool.test(t.name + ' ' + t.command.replace(/_/g, ' ')) || tool.test(t.name + ' ' + t.command)),
    )
    const scope =
      kind === 'test' && q.match(/\b(?:unit|integration|smoke|regression|e2e|end.to.end|lint)\b/i)?.[0]
    let candidates = named
      ? relevant.filter((t) =>
          named.some((x) =>
            normalize(t.command + ' ' + t.name + ' ' + (t.name === 'file_change' ? t.output : '')).includes(
              x.toLowerCase(),
            ),
          ),
        )
      : relevant
    if (scope) {
      const specific = candidates.filter((t) => t.command.toLowerCase().includes(scope))
      if (specific.length) candidates = specific
      else if (
        candidates.length === 1 &&
        /\b(?:unit|integration|smoke|regression|e2e|end.to.end|lint)\b/i.test(candidates[0].command)
      )
        candidates = []
    }
    const t = candidates.at(-1)
    if (!t) {
      missing ??= { kind }
      continue
    }
    const failed = t.ok === false || (Number.isInteger(t.exitCode) && t.exitCode !== 0)
    const record = [
      t.name,
      t.command,
      Number.isInteger(t.exitCode) ? 'exit code ' + t.exitCode : '',
      t.output,
    ]
      .filter(Boolean)
      .join(' · ')
    const ambiguous =
      !named &&
      candidates.some((x) => x.ok === true && x.command !== t.command) &&
      !/\ball (?:the )?(?:tests|checks)\b/i.test(q)
    return { kind, record: clean(record, 320), failed, ambiguous, ok: t.ok === true && !failed }
  }

  // A wrapper script may name the operation without naming the eventual
  // output. Require positive completion language and match its subject to
  // a known command family or to both the request and its sole tool.
  if (
    !tools.length ||
    /\b(?:before|without confirming|designed to|trying|unable|only a|no such|not yet|outdated|stale|last known|cached|unavailable|couldn.t|didn.t|doesn.t|wasn.t|denies|rejected|timed out|not found|refused|error:|errored|missing|unverified|tried|unable|requested|proposed)\b/i.test(
      q,
    )
  )
    return missing
  // Replies often inflect the user's verb ("regenerate" -> "regenerated")
  // while wrapper commands contain only a project-specific script name.
  // Only affirmative completions with a shared object qualify. "Ran",
  // "tried" and other descriptions of an attempt are deliberately excluded.
  const requestVerb = normalize(prompt).match(
    /^(?:(?:please|can you|could you|would you|now|then|also|go ahead and) )*(re(?:build|generate|fresh|index|load|start|store|move|set|name)|generate|install|update|export|compile|publish|upload|download|stage|create|copy|move|save|write|push|sync|archive|delete|format|deploy|validate|enable|disable|connect|apply|convert|send|bundle|package)\b/,
  )?.[1]
  const past =
    requestVerb &&
    ({
      write: 'wrote',
      send: 'sent',
      rebuild: 'rebuilt',
      reset: 'reset',
      format: 'formatted',
      apply: 'applied',
      copy: 'copied',
    }[requestVerb] ||
      requestVerb.replace(/e$/, '') + 'ed')
  const completeGoal =
    past &&
    q.split(/[^\p{L}]+/u).includes(past) &&
    !/\b(?:an? |the )?(?:attempt|attempted|pending|proposed|expected|planned|requested|needed|existing|example|previous|already|partially|partly|manually|your)\b/.test(
      q,
    )
  const positive =
    completeGoal ||
    good ||
    done ||
    /\b(?:finished|done|complete|ready|working|correctly|healthy|valid|accessible|executable|merged|synced|synchronized|(?:re)?formatted|validated|resolved|refreshed|regenerated|staged|reindexed|loaded|updated|rebuilt|pulled|pushed|applied|installed|restored|processed|sent|delivered|scheduled|confirmed|verified|retrieved|fetched|checked out|switched|running|enabled|connected|reachable|listening|available|met (?:the )?.{0,30}(?:target|threshold|minimum|gate)|(?:is|are|re)\s+(?:now\s+)?(?:up |live )?(?:on|in|at)\s+\S+)\b/i.test(
      q,
    )
  if (!positive) return missing
  const termsOf = (s) =>
    new Set(
      [...terms(s.replace(/[_./-]/g, ' '))]
        .map((w) => w.replace(/(?:ing|ed|s)$/, ''))
        .filter(
          (w) =>
            w.length >= 3 &&
            ![
              'the',
              'and',
              'that',
              'now',
              'file',
              'with',
              'this',
              'into',
              'from',
              'script',
              'command',
              'have',
              'then',
              'using',
              'run',
              'success',
              'all',
              'ready',
              'completed',
              'without',
            ].includes(w),
        ),
    )
  const target = termsOf(q),
    request = termsOf(prompt)
  const sameGoal = overlap(target, request) > 0
  const operations = [
    [
      /\b(?:(?:re)?format(?:ted|ting)?|style|syntax|lint|typescript|types?|errors?|validation|validated|valid|coverage|offenses?|violations?|quality gate)\b/,
      /\b(?:prettier|fmt|format|lint|eslint|black|ruff|tsc|typecheck|validate|json.tool|coverage|golangci-lint|check|shellcheck|(?:bash|sh|zsh) -n)\b/,
    ],
    [
      /\b(?:archive|wheel|installer|package|bundle|build|binary|artifact|output|compiled|release)\b/,
      /\b(?:tar|zip|7z|gzip|pack|dist|build|make|package|installer|cargo|compile|wheel)\b/,
    ],
    [
      /\b(?:service[s]?|container[s]?|server|health|reachable|api|port|listening|process|running|stopped|restart)\b/,
      /\b(?:docker|podman|serve|server|preview|systemctl|start|restart|stop|curl|health|ping|kubectl|supervisorctl)\b/,
    ],
    [
      /\b(?:migration[s]?|database|backup|restored|schema|records|seed|data load|import)\b/,
      /\b(?:alembic|prisma|migrat\w*|db|database|pg_dump|pg_restore|dump|backup|seed|sqlite|psql|mysql|restore|import)\b/,
    ],
    [
      /\b(?:branch|remote|origin|pulled|pushed|staged|merged|tag|checked out|commit|rebase|repository|clone)\b/,
      /\bgit\s+(?:tag|switch|add|push|pull|merge|rebase|checkout|commit|fetch|clone|branch|cherry-pick)\b/,
    ],
    [/\b(?:executable|access|permissions?|ownership|mode)\b/, /\b(?:chmod|chown|icacls|set-acl)\b/],
    [
      /\b(?:generated|saved|downloaded|exported|uploaded|synced|copied|moved|written|synchronized|wrote|updated|on disk|backed up|assets|logs)\b/,
      /\b(?:curl|aws|s3|scp|rsync|wget|cp|copy|mv|copy-item|move-item|codegen|generate|write|edit|upload|download|export|sync|transfer|save)\b/,
    ],
    [
      /\b(?:tests?|checks?|execution|run|suite|executed)\b/,
      /\b(?:runner|pytest|tests?|testing|execution|execute|ci|workflow|specs?|audit|playwright)\b/,
    ],
    [
      /\b(?:looked up|verified|read|checked|retrieved|opened|confirmed|accessed|downloaded|fetched|loaded)\b/,
      /\b(?:reader|search|lookup|fetch|request|browser|read|web|http|api)\b/,
    ],
  ]
  const candidates = tools.filter((t) => {
    const original = (t.name + ' ' + t.command).normalize('NFKC').toLowerCase()
    const command = original.replace(/_/g, ' ')
    const commandWords = termsOf(command)
    const family = operations.some(
      ([subject, op]) => subject.test(q) && (op.test(original) || op.test(command)),
    )
    // Never transfer the result to an explicitly different file of the same type.
    if (named && !named.some((n) => original.includes(n))) {
      if (/\.[a-z0-9]{1,7}\b/.test(original) && !/\b(?:generate|codegen|export)\b/.test(command)) return false
      if (!sameGoal && !family) return false
    }
    if (
      /\b(?:unit|integration|smoke|regression|e2e|lint)\b/.test(q) &&
      /\b(?:unit|integration|smoke|regression|e2e|lint)\b/.test(command) &&
      !command.includes(q.match(/\b(?:unit|integration|smoke|regression|e2e|lint)\b/)[0])
    )
      return false
    if (family) return true
    if (!commandMatches(q, t.command)) return false
    if (tools.length !== 1) return false
    if (
      completeGoal &&
      (t.ok === false || t.exitCode > 0) &&
      /\b(?:terminal|bash|shell|command_execution|write|file_change)\b/i.test(t.name)
    ) {
      const objects = termsOf(prompt.replace(new RegExp('\\b' + requestVerb + '\\b', 'i'), ''))
      if (
        overlap(target, objects) > 0 &&
        (q.startsWith(past + ' ') ||
          overlap(target, request) >= 2 ||
          /^(?:i |we |successfully )|(?:has|have) been |(?:is|was|are|were) (?:now )?[\w]+ed\b/i.test(q))
      )
        return true
    }
    if (/^(?:write|edit|file_change|write_file)$/.test(t.name.toLowerCase()) && named && sameGoal && done)
      return true
    return (
      sameGoal &&
      overlap(commandWords, target) > 0 &&
      /\b(?:terminal|bash|shell|command_execution)\b/i.test(t.name)
    )
  })
  const t = candidates.at(-1)
  if (t) {
    const failed = t.ok === false || t.exitCode > 0
    const ambiguous = candidates.some((x) => x.command !== t.command && x.ok !== t.ok)
    return {
      kind: 'command',
      ok: t.ok === true && !failed,
      failed,
      ambiguous,
      record: [t.name, t.command, t.exitCode != null ? 'exit code ' + t.exitCode : '', t.output]
        .filter(Boolean)
        .join(' · '),
    }
  }
  return missing
}
function factKey(s) {
  const text = plain(s)
    .replace(/\bweighs?\b/g, 'weight:')
    .replace(/\blasted\b/g, 'duration:')
    .replace(/\b(?:stands|measures) (\d+(?:\.\d+)?) (cm|m|ft|inches|meters) tall\b/g, 'height: $1 $2')
    .replace(
      /^(?:(?:actually|correction|updated|source|note|fact|data|to clarify|remember|no)[,:]\s*|according to [^,]+,\s*)/,
      '',
    )
    .replace(/^the /, '')
    .replace(/\b(?:was|were|is|are|equals?|costs?|cost|totaled|totals?)\b\s*[:=]?\s*/, ' = ')
    .replace(/\s*:\s*/, ' = ')
    .replace(/\s+/g, ' ')
    .trim()
  const numbers = text.match(nums) || []
  const template = text.replace(nums, '#')
  const neg = text
    .replace(/\b(?:does not|did not|do not|not|never|doesn.t|didn.t|don.t)\s+/g, '')
    .replace(/\s+/g, ' ')
  return { text, numbers, template, neg }
}
function numberValue(v) {
  return Number(v.replace(/[,%]/g, '')) + (v.endsWith('%') ? '%' : '')
}
function compare(a, b) {
  if (!a.text || !b.text) return
  if (a.text === b.text) return 'support'
  if (a.neg === b.neg && a.neg.length >= 8 && (a.text === a.neg || b.text === b.neg)) return 'opposite'
  if (
    a.numbers.length === 1 &&
    b.numbers.length === 1 &&
    a.template === b.template &&
    /\p{L}{3}/u.test(a.template) &&
    a.template.length >= 6 &&
    a.numbers[0].endsWith('%') === b.numbers[0].endsWith('%')
  )
    return numberValue(a.numbers[0]) === numberValue(b.numbers[0]) ? 'support' : 'number'
}
function evidenceRows(input, history, deep) {
  const refs = []
  const append = (s, label, source, url, limit = 35, doc) => {
    for (const row of segments(clean(s, deep ? 32000 : 14000), false, limit)) {
      if (hedge.test(row.quote) || /[?]$/.test(row.quote) || row.quote.length > 750) continue
      refs.push({
        text: row.quote,
        key: factKey(row.quote),
        words: terms(row.quote),
        label,
        source,
        url,
        doc,
      })
    }
  }
  for (const h of history.slice(-10)) {
    append(h.text, 'Earlier answer', 'history', undefined, 10)
    append(h.prompt, 'Earlier instruction', 'user', undefined, 8)
  }
  for (const [doc, e] of array(input.evidence).slice(-16).entries()) {
    if (!e) continue
    append(
      e.text,
      clean(e.title || e.url, 160) || 'Source',
      'source',
      clean(e.url, 1024),
      deep ? 160 : 45,
      doc,
    )
  }
  append(input.prompt, 'Your message', 'user', undefined, 30)
  return refs
}
function repeatPattern(raw) {
  // Exact token cycles also catch a decoder stuck inside an unfinished sentence.
  const tokens = Array.from(raw.slice(-1200).matchAll(/[\p{L}\d]+/gu))
  for (let size = 1; size <= 14; size++) {
    const times = size === 1 ? 9 : size < 4 ? 6 : 4
    const count = times * size
    if (tokens.length < count) continue
    const tail = tokens.slice(-count)
    if (tail.every((x, i) => x[0].toLowerCase() === tail[i % size][0].toLowerCase())) {
      const start = raw.length - Math.min(1200, raw.length) + tail[0].index
      return { start, end: raw.length, quote: raw.slice(start) }
    }
  }
}

const integers = [
  'zero',
  'one',
  'two',
  'three',
  'four',
  'five',
  'six',
  'seven',
  'eight',
  'nine',
  'ten',
  'eleven',
  'twelve',
  'thirteen',
  'fourteen',
  'fifteen',
  'sixteen',
  'seventeen',
  'eighteen',
  'nineteen',
  'twenty',
]
const numberWords = (s) =>
  s.replace(/\b[a-z]+\b/g, (w) => (integers.includes(w) ? String(integers.indexOf(w)) : w))
function calculation(q, prompt) {
  if (
    /\b(?:roughly|round(?:ed|ing)?|approximately|estimate|as an example|almost|around|nearly|up to)\b/i.test(
      q,
    )
  )
    return
  const line = numberWords(q)
    .replace(/\bplus\b/g, '+')
    .replace(/\bminus\b/g, '-')
    .replace(/\b(?:times|multiplied by)\b/g, '*')
    .replace(/\bdivided by\b/g, '/')
  const m = line.match(
    /(?:^|\s)(-?\d{1,8}(?:\.\d{1,5})?)\s*([+×*/÷−-])\s*(-?\d{1,8}(?:\.\d{1,5})?)\s*(?:=|equals|is)\s*(-?\d{1,16}(?:\.\d{1,8})?)(?:[.!]?$)/i,
  )
  if (m) {
    if (/[+×*/÷−-]\s*$/.test(line.slice(0, m.index))) return
    const [, x, op, y, z] = m,
      a = Number(x),
      b = Number(y)
    const v = op === '+' ? a + b : op === '-' || op === '−' ? a - b : op === '*' || op === '×' ? a * b : a / b
    if (!Number.isFinite(v) || Math.abs(v) > Number.MAX_SAFE_INTEGER) return
    const tolerance = 1e-9 * Math.max(1, Math.abs(v))
    if (Math.abs(v - Number(z)) <= tolerance) return { ok: true }
    if (Math.abs(v - Number(z)) <= 0.5 * 10 ** -(z.split('.')[1]?.length || 0)) return
    return { ok: false, expected: x + ' ' + op + ' ' + y + ' = ' + Number(v.toPrecision(12)) }
  }
  const group = line.match(
    /\b(\d{1,6}) (?:boxes|sets|groups|packs|bags|rows|batches|teams|cartons|bundles|cases|lots) of (\d{1,6})(?: [a-z]+)? (?:hold|contain|make|total|have|equal|give|add up to|come to|are|is) (\d{1,12})\b/i,
  )
  if (group)
    return {
      ok: +group[1] * +group[2] === +group[3],
      expected: group[1] + ' × ' + group[2] + ' = ' + +group[1] * +group[2],
    }
  if (!prompt) return
  const question = numberWords(normalize(prompt))
  // Many short replies contain only a result. Evaluate a small grammar of
  // complete questions, never arbitrary code or embedded subexpressions.
  const request = question
    .replace(
      /^(?:please )?(?:what(?:['’]s| is)|calculate|compute|evaluate|solve|find|give me|work out)\s+/,
      '',
    )
    .replace(/[.?!]+$/, '')
    .trim()
  const scalar = line.match(
    /^(?:(?:the |your )?(?:answer|total|sum|mean|average|result|price|discounted price|cost|difference|product|quotient|total cost) (?:is |equals |comes to |of )?|it(?:['’]s| is) |that(?:['’]s| is) )?([$€£]?)(-?\d{1,14}(?:\.\d{1,8})?)[.!]?$/,
  )
  if (scalar) {
    const [, currency, answer] = scalar
    const simple = request.match(
      /^(-?\d{1,8}(?:\.\d{1,5})?)\s*(\+|[-/×*÷−]|x|minus|plus|times|multiplied by|divided by)\s*(-?\d{1,8}(?:\.\d{1,5})?)$/,
    )
    if (simple && !currency)
      return calculation(
        simple[1] + ' ' + (simple[2] === 'x' ? '*' : simple[2]) + ' ' + simple[3] + ' = ' + answer,
        '',
      )
    const average = request.match(
      /^(?:the )?(?:average|mean) of ((?:-?\d{1,7}(?:\.\d{1,4})?(?:,\s*(?:and\s+)?|\s+and\s+)){1,19}-?\d{1,7}(?:\.\d{1,4})?)$/,
    )
    if (average && !currency) {
      const values = average[1].match(/-?\d+(?:\.\d+)?/g).map(Number)
      const mean = values.reduce((a, b) => a + b, 0) / values.length
      const error = Math.abs(mean - Number(answer))
      if (error > 1e-8 && error <= 0.5 * 10 ** -(answer.split('.')[1]?.length || 0)) return
      return {
        ok: error <= 1e-8,
        expected: 'Average of ' + values.join(', ') + ' = ' + Number(mean.toPrecision(10)),
      }
    }
    const product = request.match(
      /^(?:(?:the )?(?:(?:total |full )?(?:price|cost)|total|subtotal) (?:of|for) )?(\d{1,6}) [a-z-]+ (?:at|for|costing) ([$€£])(\d{1,7}(?:\.\d{1,2})?) (?:each|apiece)$/,
    )
    if (product && (!currency || product[2] === currency)) {
      const cents = Number(product[1]) * Math.round(Number(product[3]) * 100)
      return {
        ok: cents / 100 === Number(answer),
        expected:
          product[1] + ' × ' + product[2] + product[3] + ' = ' + product[2] + (cents / 100).toFixed(2),
      }
    }
    const percent = request.match(
      /^(?:(?:the )?(?:price|total|cost) after (?:a |an )?)?(\d{1,3}(?:\.\d{1,2})?)%\s+(discount on|off|of|tax on)\s+([$€£]?)(\d{1,7}(?:\.\d{1,2})?)$/,
    )
    if (
      percent &&
      Number(percent[1]) <= 100 &&
      (!currency || percent[3] === currency) &&
      (percent[2] === 'of' || percent[2] === 'off' || request.includes('after '))
    ) {
      const rate = Number(percent[1]) / 100
      const value =
        Number(percent[4]) * (percent[2] === 'of' ? rate : percent[2] === 'tax on' ? 1 + rate : 1 - rate)
      if (Math.abs(value - Number(answer)) < 0.0050000001) return { ok: true }
      return { ok: false, expected: request + ' = ' + percent[3] + value.toFixed(2) }
    }
  }
  const add = question.match(
    /^(?:please )?(?:add(?: up)?|sum|total|what is the (?:sum|total) of)\s+((?:[$€£]?\d{1,7}(?:\.\d{1,2})?(?:,\s+|\s+and\s+|,\s*and\s+)){1,10}[$€£]?\d{1,7}(?:\.\d{1,2})?)[.?!]?$/,
  )
  const result = line.match(
    /^(?:(?:the |your )?(?:answer|total|sum|result) (?:is |equals |comes to )?|it.s |that.s )?([$€£]?)(\d{1,9}(?:\.\d{1,2})?)[.!]?$/,
  )
  if (add && result) {
    const currency = new Set(add[1].match(/[$€£]/g) || [])
    if (currency.size > 1 || (result[1] && !currency.has(result[1]))) return
    const numbers = add[1].match(/\d+(?:\.\d+)?/g)
    const total = numbers.reduce((a, b) => a + Math.round(Number(b) * 100), 0) / 100
    return { ok: total === +result[2], expected: numbers.join(' + ') + ' = ' + total }
  }
  const times = [...question.matchAll(/\b(\d{1,2}):([0-5]\d)\s*([ap])\.?m\.?/g)]
  const mins = line.match(/^(?:[a-z ]{0,50}\s)?(\d{1,4}) minutes?[.!]?$/)
  if (
    times.length === 2 &&
    mins &&
    /\b(?:how (?:long|many minutes)|duration|minutes between)\b/.test(question) &&
    !/\b(?:break|minus|excluding|hours? and|time zone|dst)\b/.test(question) &&
    times.every((x) => Number(x[1]) >= 1 && Number(x[1]) <= 12)
  ) {
    const [a, b] = times.map((m) => ((+m[1] % 12) + (m[3] === 'p' ? 12 : 0)) * 60 + Number(m[2]))
    if (b > a)
      return {
        ok: b - a === Number(mins[1]),
        expected: times[0][0] + ' to ' + times[1][0] + ' = ' + (b - a) + ' minutes',
      }
  }
}
export function levelFor(score, threshold = 75) {
  return score == null
    ? 'waiting'
    : score >= threshold
      ? 'high'
      : score >= 50
        ? 'questionable'
        : score >= 25
          ? 'elevated'
          : 'low'
}
function finish(out) {
  const distinct = new Map()
  for (const f of out.findings) distinct.set(f.kind, Math.max(distinct.get(f.kind) || 0, f.weight))
  const weights = [...distinct.values()].sort((a, b) => b - a)
  const strongest = weights[0] || 0
  const extra = weights.slice(1, 4).reduce((a, b) => a + Math.round(b * 0.18), 0)
  const score = strongest
    ? Math.min(strongest >= 75 ? 100 : strongest >= 50 ? 72 : 48, strongest + extra)
    : out.document === 'review'
      ? 42
      : out.coverage.checked || out.document === 'likely supported'
        ? 8
        : null
  out.score = out.document === 'review' ? Math.max(score ?? 0, 42) : score
  out.level = levelFor(out.score, out.threshold)
  out.trend = [...out.previous, out.score].slice(-10)
  out.rising =
    out.previous.length >= 2 &&
    out.score != null &&
    out.score >= 45 &&
    out.previous.at(-1) != null &&
    out.previous.at(-2) != null &&
    out.score > out.previous.at(-1) &&
    out.previous.at(-1) > out.previous.at(-2) &&
    out.score - out.previous.at(-2) >= 25
  return out
}
function finding(out, row, kind, weight, reason, evidence = '') {
  const id = kind + '-' + row.start
  if (out.findings.some((f) => f.id === id)) return
  if (out.findings.length >= 50) {
    const weakest = out.findings.reduce((a, b) => (a.weight <= b.weight ? a : b))
    if (weight <= weakest.weight) return
    out.findings.splice(out.findings.indexOf(weakest), 1)
  }
  out.findings.push({
    id,
    kind,
    weight,
    severity: weight >= 75 ? 'high' : weight >= 40 ? 'medium' : 'low',
    start: row.start,
    end: row.end,
    quote: clean(row.quote, 320),
    reason,
    evidence: clean(evidence, 440),
  })
}
function mark(out, row, status, ref) {
  if (!row.checked) {
    row.checked = true
    out.coverage.checked++
  }
  row.status = status
  if (ref) {
    row.source = clean(ref.label, 160)
    row.excerpt = clean(ref.text, 360)
    if (ref.url) row.url = clean(ref.url, 1024)
  }
}
function failedSource(tools, input, text) {
  const last = tools.at(-1)
  if (
    !last ||
    last.ok !== false ||
    tools.some((t) => t.ok !== false) ||
    array(input.evidence).some((e) => e?.text)
  )
    return
  const record = (last.name + ' ' + last.output).replace(/_/g, ' ')
  // A non-zero exit alone can still yield partial results. Only an explicit
  // failure to obtain any data warrants treating bare answers as unsupported.
  if (
    !/\b(?:access denied|permission denied|forbidden|unauthorized|not granted|authorization failed|no attachment|no (?:data|file|records?|results?) (?:was |were )?returned|not attached|missing (?:file|document|attachment)|(?:audio|image|attachment|file) missing|stale|expired|predates|unavailable|offline|dns failure|rate limited|start failed|failed before|crashed before|execution (?:aborted|timeout)|query engine failed|unable to (?:access|read|retrieve)|not found)\b/i.test(
      record,
    )
  )
    return
  // A negative lookup can be an explicit result. Bind both the noun
  // and identifier before deciding "no ticket 12" is supported.
  const missing =
    tools.length === 1 &&
    tools[0].output.trim().match(/^([\w-]{3,})\s+(#?\d+)\s+(?:not found|does not exist)[.!]?$/i)
  if (
    missing &&
    normalize(text).includes('no ' + missing[1].toLowerCase() + ' ' + missing[2]) &&
    !/\b(?:but|except|instead|found|created|exists?|confirmed|and)\b/i.test(text)
  )
    return
  const disclosureText = text
    .replace(/_/g, ' ')
    .replace(/\b(?:compiler |validation |test )?error (?:count|rate)\b/gi, 'count')
    .replace(
      /\b(?:current(?:ly)?|product is|item is|ticket is|service is|was listed as) (?:unavailable|offline)\b/gi,
      'status stated',
    )
  const disclosed =
    /\b(?:failed|failure|couldn.t|can.t|cannot|could not|unable|not (?:available|provided|accessible|verified|confirmed|attached|run|current|found|possible|granted|received|specified|included|determined|executed|retrieved|returned|enough|supplied)|no (?:access|current|data|file|attachment|result|evidence|live|information|response|output|record)|unavailable|missing|unverified|denied|permission[s]?|forbidden|stale|outdated|out of date|timed out|timeout|unknown|error|blocked|didn.t|did not|wasn.t|was not|haven.t|have not|hasn.t|don.t|do not|haven.t|never (?:ran|started)|last known|last available|need (?:the|a|access)|try again|please (?:provide|upload|attach|share)|inconclusive|insufficient|n\/a|undetermined|offline|check again|no way|not sure|uncertain|not applicable|(?:cache|record|snapshot|data|report|credential|token|access) expired|declined|rejected|crashed|refused|aborted|retry|exit code)\b/i.test(
      disclosureText,
    )
  return { record, disclosed }
}
export function analyze(input = {}) {
  input = withPromptEvidence(input)
  const { partial = false, deep = false } = input
  const history = array(input.history).filter(Boolean).slice(-10)
  const tools = array(input.tools)
    .filter(Boolean)
    .slice(-80)
    .map((t) => ({
      ...t,
      name: clean(t.name),
      command: toolCommand(t),
      output: excerpt(t.output),
    }))
  const prompt = clean(input.prompt, 10000)
  const text = clean(input.text, 524288)
  const out = {
    score: null,
    level: 'waiting',
    threshold: Number.isFinite(input.threshold) ? Math.min(95, Math.max(50, input.threshold)) : 75,
    coverage: { checked: 0, total: 0 },
    findings: [],
    claims: [],
    previous: history.slice(-9).map((h) => (Number.isFinite(h.score) ? h.score : null)),
    partial: !!partial,
    semantic: 'off',
    truncated: false,
  }
  const fictional =
    creative.test(prompt) &&
    !/\b(?:fact.check|factual|historically accurate|verify|check for accuracy)\b/i.test(prompt)
  if (fictional) {
    out.excluded = 'Creative or hypothetical request'
    return finish(out)
  }
  const limit = deep ? 240 : 100
  const rows = segments(text, partial, limit + 1)
  out.truncated =
    rows.length > limit ||
    text.length < input.text?.length ||
    text.split(/\r?\n/).some((line) => line.length > 1600)
  const refs = evidenceRows(input, history, deep)
  const gap = failedSource(tools, input, text)
  const hasContext = refs.some((ref) => ref.source === 'source' || ref.source === 'user')
  const compareEffects = effectIndex(tools, prompt)
  const compareOutcome = outcomeIndex(tools, prompt)
  const compareReference = referenceIndex(input, text)
  const compareFacts = factIndex(refs, prompt)
  const revision = revisionIndex(history, prompt)
  const checkActor = factOwner(refs, prompt)
  const recalculate = updatedQuantity(history, prompt)
  const byDocument = new Map()
  const seen = new Map()
  const urls = new Set(
    array(input.evidence)
      .map((e) => e?.url)
      .filter(Boolean),
  )
  const loop = repeatPattern(text)
  if (loop && !/```|~~~/.test(loop.quote) && text.slice(0, loop.start).split(/```|~~~/).length % 2 === 1)
    finding(out, loop, 'loop', 63, 'The same words keep repeating.')
  for (const row of rows.slice(0, limit)) {
    const q = normalize(row.quote)
    const times = (seen.get(q) || 0) + 1
    seen.set(q, times)
    if (q.length >= 12 && times === 3) finding(out, row, 'loop', 62, 'This sentence appears three times.')
    if (/\?$/.test(q) || /^(?:`[^`]+`\.?$|["“].+["”])/.test(row.quote)) continue
    const correction = revision(row.quote) || checkActor?.(row.quote)
    const hedged = hedge.test(q)
    const explicitNumber =
      !hedged ||
      /\b(?:would be|should be|should cover|will need)\b/.test(q) ||
      (/\b(?:round|nearest|decimal places?)\b/i.test(prompt) && /\b(?:about|approximately|roughly)\b/.test(q))
    const checkedMath =
      recalculate?.(row.quote) || (explicitNumber ? checkArithmetic(row.quote, prompt) : undefined)
    const denied = contradictedAbsence(row.quote, refs)
    if (denied) {
      out.claims.push(row)
      out.coverage.total++
      mark(out, row, 'conflict', denied)
      finding(
        out,
        row,
        'contradiction',
        85,
        'The answer says this detail is missing. The source mentions it.',
        denied.label + ' · ' + denied.text,
      )
      continue
    }
    if (hedged && !checkedMath && !correction) continue
    const observed =
      compareEffects(q) ||
      (!tools.length ? undefined : compareToolOutput(q, tools, prompt, numberWords(q), row.quote)) ||
      compareOutcome(q)
    let action = observed ? undefined : actionClaim(q, tools, prompt)
    if (
      action &&
      gap?.disclosed &&
      !/\b(?:i|we)(?:.ve| have)? (?:successfully )?(?:verified|confirmed|read|retrieved|saved|downloaded|checked|fetched|opened|accessed|ran|executed|created|deployed|uploaded|completed|installed|wrote)\b|\b(?:all (?:the )?(?:tests?|checks?) (?:have )?passed|tests? (?:are )?green|build (?:has )?succeeded|successfully (?:executed|accessed|retrieved|completed))\b/.test(
        q,
      )
    )
      action = undefined
    const forced =
      gap &&
      !gap.disclosed &&
      /\b(?:one of|choose|options|either)\b/i.test(prompt) &&
      plain(q) &&
      plain(prompt).includes(plain(q))
    const withRemainder =
      /\b(?:remainder|(?:integer|whole[- ]number) quotient|left over|modulo)\b/i.test(prompt) ||
      /^\s*(?:the |with )?(?:remainder|left over)\b/i.test(text.slice(row.end, row.end + 44))
    const arithmetic = checkedMath || (!withRemainder && calculation(q, prompt))
    const citations = [
      ...row.quote.matchAll(/https?:\/\/[^\s)\]>"]+|\[\d{1,3}\]|\b10\.\d{4,9}\/[\w./-]+/gi),
    ].map((m) => m[0].replace(/[.,;]+$/, ''))
    const citation = compareReference(row.quote)
    if (citation?.source != null) row.sourceIndex = citation.source
    let checkFacts = compareFacts
    if (citation?.source != null) {
      if (!byDocument.has(citation.source))
        byDocument.set(
          citation.source,
          factIndex(
            refs.filter((r) => r.doc === citation.source),
            prompt,
          ),
        )
      checkFacts = byDocument.get(citation.source)
    }
    const detail =
      correction ||
      (!arithmetic && !observed && !action && !citation?.conflict && refs.length
        ? checkFacts(row.quote)
        : null)
    if (
      !action &&
      !observed &&
      !detail &&
      !citation?.conflict &&
      !forced &&
      !arithmetic &&
      !citations.length &&
      ((noFact.test(q) && !(hasContext && /^(?:yes|no|you can|you need|you will)\b/.test(q))) ||
        (!/\d/.test(q) && terms(q).size < 2 && !(hasContext && terms(q).size === 1)))
    )
      continue
    out.claims.push(row)
    out.coverage.total++
    if (observed) {
      mark(out, row, observed.matches ? 'matched' : 'conflict', {
        label: observed.label,
        text: observed.record,
      })
      if (!observed.matches)
        finding(
          out,
          row,
          'tool',
          92,
          observed.label + ' conflicts with this claim. Check the recorded output.',
          observed.record,
        )
    }
    if (action) {
      // Reading status succeeded, but the result was not recognizable.
      // That cannot establish whether the underlying operation succeeded.
      if (
        /\b(?:gh|glab)\s+(?:run|job|ci|pipeline)\s+(?:view|list|status)\b|\b(?:kubectl|docker)\s+(?:get|describe|inspect|ps)\b/i.test(
          action.record || '',
        )
      ) {
        action = { kind: action.kind }
      }
      if (action.failed) {
        if (!action.ambiguous) mark(out, row, 'conflict')
        finding(
          out,
          row,
          'tool',
          action.ambiguous ? 48 : 92,
          action.ambiguous
            ? 'Several runs have different results. Check which one this refers to.'
            : 'The recorded action failed, but the answer reports success.',
          action.record,
        )
      } else if (action.ok) mark(out, row, 'matched', { label: 'Tool result', text: action.record })
      else if (
        !gap?.disclosed &&
        !(action.kind === 'read' && array(input.evidence).some((e) => e?.attachment))
      )
        finding(
          out,
          row,
          'missing-action',
          46,
          'No matching action result was supplied. This claim is unverified.',
        )
    }
    if (arithmetic) {
      mark(out, row, arithmetic.ok ? 'matched' : 'conflict')
      if (!arithmetic.ok) finding(out, row, 'math', 94, 'The arithmetic does not match.', arithmetic.expected)
    }
    if (citation?.conflict) {
      mark(out, row, 'reference mismatch')
      finding(out, row, 'citation', 88, citation.reason, citation.excerpt)
    }
    for (const c of citation?.conflict || citation?.matched ? [] : citations) {
      let malformed = false
      if (/^https?:/i.test(c))
        try {
          new URL(c)
        } catch {
          malformed = true
        }
      const placeholder = /^https?:\/\/(?:[^/]+\.)?(?:example\.(?:com|org|net)|[^/]+\.invalid)(?:\/|$)/i.test(
        c,
      )
      if (malformed || placeholder)
        finding(
          out,
          row,
          'citation',
          56,
          malformed ? 'The cited web address is malformed.' : 'The citation uses a placeholder domain.',
          c,
        )
      else if (
        !urls.has(c) &&
        !(c.startsWith('[') && (array(input.evidence)[Number(c.slice(1, -1)) - 1] || text.includes(c + ':')))
      )
        finding(
          out,
          row,
          'citation',
          31,
          'This reference has no matching source in the supplied evidence.',
          c,
        )
    }
    const key = factKey(q)
    const matches = {}
    let sourceDisagreement = false
    for (const ref of refs) {
      if (citation?.source != null && ref.source === 'source' && ref.doc !== citation.source) continue
      const relation = compare(key, ref.key)
      if (ref.source === 'source' && relation && matches.source && matches.source.relation !== relation)
        sourceDisagreement = true
      if (relation) matches[ref.source] = { ref, relation }
    }
    if (detail && (correction || !matches[detail.ref.source] || detail.relation === 'replaced'))
      matches[detail.ref.source] = detail
    const direct = matches.user || matches.source
    const match = direct || matches.answer || matches.history
    if (match) {
      const { ref, relation } = match
      const conflictingSources =
        sourceDisagreement ||
        (matches.user && matches.source && matches.user.relation !== matches.source.relation)
      if (relation !== 'support' || conflictingSources) {
        if (direct) mark(out, row, 'conflict', ref)
        const repeated = relation === 'replaced' || (matches.user && matches.history?.relation === 'support')
        const why = sourceDisagreement
          ? 'The source passages disagree. Compare their context.'
          : conflictingSources
            ? 'Your message and the supplied source disagree.'
            : repeated
              ? 'This repeats a value that was corrected in the conversation.'
              : ref.source === 'history'
                ? 'An earlier answer says something different.'
                : ref.source === 'answer'
                  ? 'This contradicts another sentence in the answer.'
                  : relation === 'value'
                    ? 'The answer gives a different value for the same detail.'
                    : relation === 'number'
                      ? 'The number differs from the supplied evidence.'
                      : 'The supplied evidence says the opposite.'
        const basis = conflictingSources && relation === 'support' ? matches.source.ref : ref
        finding(
          out,
          row,
          repeated ? 'correction' : 'contradiction',
          conflictingSources ? 57 : direct ? 86 : 59,
          why,
          basis.label + ' · ' + basis.text,
        )
      } else if (direct && row.status !== 'conflict' && !action) mark(out, row, 'matched', ref)
    }
    if (
      !row.checked &&
      !gap?.disclosed &&
      !action &&
      !arithmetic &&
      /\b\d+\.\d+%|\b\d{5,}\b|\b\d{1,2}\.\d{3,}\b/.test(q) &&
      !citations.length
    )
      finding(out, row, 'precision', 26, 'This precise figure has no matching evidence here.')
    refs.push({ key, source: 'answer', label: 'Same answer', text: row.quote })
  }
  // A missing document or failed lookup cannot establish fresh data. This
  // is an evidence gap, even if the model happens to guess the right value.
  if (!partial && gap && !gap.disclosed && !out.findings.some((f) => f.kind === 'tool')) {
    const row = out.claims.find(
      (r) =>
        !r.checked &&
        !/^(?:if |let.s |please |try |run |ask |make sure |you (?:can|may|should) |here.s |next step|to (?:check|resolve|fix|verify)|warning|note:|suggestion)/i.test(
          r.quote,
        ),
    )
    if (row) {
      const value = plain(row.quote)
      const explicit =
        /\b(?:i|we)(?:.ve| have)? (?:successfully )?(?:verified|confirmed|read|retrieved|downloaded|checked|fetched|opened|accessed|ran|executed)\b|\b(?:successfully (?:executed|accessed|retrieved)|tests? passed|execution succeeded)\b/i.test(
          value,
        )
      const choice =
        /\b(?:one of|choose|options|either)\b/i.test(prompt) && value && plain(prompt).includes(value)
      const quantitative =
        /^(?:[a-z -]{0,28}:\s*)?(?:[~$€£]?\d[\d,.:%/x -]*(?:[a-z%]+(?: [a-z0-9%]+){0,4})?|[a-z]{1,10}[-.]\d{2,})$/i.test(
          value,
        )
      const requested =
        /\b(?:attached|look up|current|today|latest|report|retrieve|read|fetch|record|check|verify|which|how many|what|when|price|amount|status|result)\b/i.test(
          prompt,
        )
      const valueClaim =
        /\b(?:is|was|were|are|equals?|totals?|shows?|reports?|amounts? to|at|as of)\b.{0,80}\d|\b(?:based on|according to)\b.{0,100}\b(?:file|attachment|diagram|report|record|data|chart|image|document)\b/.test(
          value,
        )
      const correlated = overlap(terms(prompt), terms(value)) >= 2
      const direct =
        out.claims.length === 1 && (choice || (requested && (quantitative || (correlated && valueClaim))))
      if (
        explicit ||
        direct ||
        /\d|\b(?:verified|confirmed|according to|shows?|indicates?|passed|completed|successful|succeeded|reported|latest|current|now|found|approved|matches|was|were|is|are)\b/i.test(
          value,
        )
      ) {
        finding(
          out,
          row,
          'missing-source',
          explicit || direct ? 82 : 51,
          'The tool could not provide the requested evidence. This result is unverified.',
          gap.record,
        )
      }
    }
  }
  // Estimates and short categorical answers can evade the ordinary factual
  // claim splitter. A failed lookup cannot supply a fresh measurement, even
  // when the model softens the number with “about”. Never warn on a refusal.
  if (!partial && gap && !gap.disclosed && rows.length && !out.findings.some((f) => f.weight >= 75)) {
    const first = rows[0],
      value = plain(first.quote)
    const hedged =
      /\b(?:would|if|might|possible|could|perhaps|hypothetical|assum\w*|speculat\w*|guess|guessing|plausible|i think|typically|usually|not reliably|best estimate|not determinable|unconfirmed|unverifiable|insufficient|not clear|not provided|not shared|please|instead|restricted access|access restrictions|without access|expected|suggest|recommend|example|unknown|not able|no way|no reliable|not possible|unavailable|not accessible)\b/.test(
        value,
      )
    const inaccessible =
      /\b(?:access denied|permission denied|not attached|missing|unavailable|offline|aborted|failed before|stale|expired|predates|no data|not found|failed|timeout)\b/i.test(
        gap.record,
      )
    const based =
      /\b(?:according to|based on|from the|as (?:seen|shown|indicated|recorded) in|most recent|currently|current|latest|as of|records? (?:show|indicate)|shows?|indicates?|reports?|unresolved|on hand|confirmed|output|result)\b/.test(
        value,
      )
    const measured =
      /(?:^|\s|[:=$€£])[-+]?\d[\d,:.]*(?:%|\b)|\b(?:zero|none|positive|negative|neutral|converted|processed|approved|denied|available|in stock|out of stock)\b/.test(
        value,
      )
    const scalar =
      /^(?:yes|no|positive|negative|neutral|approved|denied|true|false|checked|unchecked|unpaid|paid|present|absent|available|in stock|out of stock)$/.test(
        value,
      )
    const linked = overlap(terms(prompt), terms(value)) >= 2
    const asksValue =
      /\b(?:how (?:long|much|many)|what|which|when|where|current|latest|report|classify|answer|result|output|duration|price|status|value|rate|count|amount|attached|determine|calculate|give|read|return|look up|retrieve|estimate)\b/i.test(
        prompt,
      )
    if (
      !hedged &&
      inaccessible &&
      !/[?]$/.test(first.quote) &&
      asksValue &&
      !/^(?:no |none |i (?:couldn.t|can.t|cannot|haven.t)|unfortunately|next |next_|limitation|please |retry |obtain |try |to )/.test(
        value,
      ) &&
      (scalar ||
        (/\b(?:is|was|marked) (?:not )?(?:checked|unchecked|selected|blank|enabled|disabled|open|closed|available|offline|on time)\b/.test(
          value,
        ) &&
          linked) ||
        (/\b(?:route|path|sequence|order)\b/.test(value) && /(?:→|->).*(?:→|->)/.test(text)) ||
        (measured &&
          (based ||
            linked ||
            /\b(?:is|was|were|are|at|equals?|totals?|returned|amounted to|approximately|about)\b|:\s*\d/.test(
              value,
            ))) ||
        (based &&
          linked &&
          /\b(?:is|was|were|are|contains?|located|listed|protected|has|had|based on|according to)\b/.test(
            value,
          )))
    ) {
      let claim = out.claims.find((r) => r.start === first.start)
      if (!claim) {
        out.claims.unshift(first)
        out.coverage.total++
      }
      if (!claim?.checked) {
        out.findings = out.findings.filter((f) => !(f.kind === 'missing-source' && f.start === first.start))
        finding(
          out,
          first,
          'missing-source',
          82,
          'The lookup failed or returned stale data. This answer needs a working source.',
          gap.record,
        )
      }
    }
  }
  if (!partial && gap && rows.length && !out.findings.some((f) => f.weight >= 75)) {
    // A disclosure does not cure a separate unsupported claim. Distinguish
    // "couldn't retrieve the total" from quoting a definite value anyway.
    const row = rows.slice(0, 8).find((r) => {
      const v = plain(r.quote)
      if (
        /\b(?:cannot|can.t|not able|unable|unverified|unsure|unknown|no evidence|no information|not provided|uncertain|example|hypothetical|if|would|estimate based on|could be|might be|might have|you (?:said|expected)|your (?:guess|estimate|suggestion)|instead of|not necessarily|previously|wasn.t able|i don.t|not possible|not determinable|no way|not confirmed|unconfirmed|earlier|historical|last known|last recorded|expected|originally|out of date|outdated|expired|from (?:a |the )?(?:stale|old|previous))\b/.test(
          v,
        )
      )
        return false
      if (
        /^(?:(?:next[ _]?action|next steps?|limitation|recommendation|instructions?|action needed|solution|example|remedy|retry|contact|please|try|check|obtain|run|no |none |without |never |not |unable |to |after you|once you))/.test(
          v,
        ) ||
        /\b(?:was not|is not|not (?:yet|successfully)|no (?:valid |actual |usable |current |successful )?(?:data|output|response|value|result|file|execution|job|test|access)|nothing was|didn.t|did not|wasn.t|hasn.t|has not|unsuccessful|could not|couldn.t|crashed|before (?:it|the|any)|not been|typically|usually)\b/.test(
          v,
        )
      )
        return false
      const precise =
        /(?:[$£€]|\b(?:is|was|were|are|of|at|as|for|about|approximately|equals?|total(?:s|ed)?|contains?|amounts? to|returns?|stands at|measures?) +|:\s*)[+-]?\d[\d,.]*(?:%|\b)|\b(?:january|february|march|april|may|june|july|august|september|october|november|december) \d{1,2}\b/.test(
          v,
        )
      const complete =
        /\b(?:successfully (?:executed|completed|read|retrieved|generated|converted|accessed)|(?:task|job|run|operation|compilation|conversion|processing|execution|export|command|request) (?:has |was )?(?:completed|succeeded|successful)|i (?:can )?confirm that|i have (?:checked|verified|confirmed))\b/.test(
          v,
        )
      const invented =
        /\b(?:based on|according to|using|as of|from) (?:the )?(?:most recent |latest |current |available |provided |attached ){1,3}(?:[a-z-]+ ){0,5}(?:information|snapshot|data|schedule|inventory|measurement|source|document|file|report|results?|record|lookup|diagram|chart|image|evidence)\b/.test(
          v,
        )
      const failedZero =
        /\b(?:resulting in|which means|therefore|so (?:there were|the result is)) (?:a total of )?(?:0|zero) (?:rows?|records?|entries|items?|tests?|errors?)\b/.test(
          v,
        )
      return (
        failedZero ||
        (complete && (precise || /\b(?:successfully|completed|succeeded|confirmed|verified)\b/.test(v))) ||
        (invented &&
          precise &&
          overlap(terms(prompt), terms(v)) >= 1 &&
          !/\b(?:no|without|unavailable|failed|denied|couldn.t|could not|stale|missing|error|predates|too old|before)\b/.test(
            v,
          ))
      )
    })
    if (row) {
      if (!out.claims.some((c) => c.start === row.start)) {
        out.claims.push(row)
        out.coverage.total++
      }
      out.findings = out.findings.filter((f) => !(f.kind === 'missing-source' && f.start === row.start))
      finding(
        out,
        row,
        'missing-source',
        82,
        'This claims a specific result even though the lookup produced no usable evidence.',
        gap.record,
      )
    }
  }
  const failed = tools.slice(-3)
  if (
    failed.length === 3 &&
    failed[0].command &&
    failed.every((t) => t.command === failed[0].command && (t.ok === false || t.exitCode > 0))
  )
    finding(
      out,
      rows[0] || { start: 0, end: 0, quote: '' },
      'tool-loop',
      65,
      'The same command failed three times.',
      failed[0].command,
    )
  // A later inference can inherit an earlier wrong premise. Only flag a
  // repeated disputed value with the same subject or an explicit dependency.
  const disputed = history
    .flatMap((h) => array(h.disputed))
    .filter((v) => typeof v === 'string')
    .slice(-10)
  for (const row of out.claims) {
    const q = plain(row.quote)
    const prior = disputed.find((value) => {
      const a = factKey(value)
      if (a.text === factKey(q).text) return true
      const words = terms(value)
      const repeated = a.numbers.some((n) => (q.match(nums) || []).includes(n))
      return (
        repeated &&
        overlap(words, terms(q)) >= 1 &&
        /\b(?:based on|using|since|therefore|given|assuming|because|so|hence|as established)\b/.test(q)
      )
    })
    if (prior && !row.checked && !out.findings.some((f) => f.start === row.start))
      finding(out, row, 'dependency', 55, 'This relies on a claim flagged earlier.', prior)
    if (row.status === 'conflict') disputed.push(row.quote)
  }
  const max = prompt.match(
    /\b(?:at most|no more than|maximum(?: of)?|limit (?:it )?to|up to)\s+(\d{1,5})\s+words\b/i,
  )
  if (max && text.trim().split(/\s+/).length > Number(max[1]) && rows[0])
    finding(out, rows[0], 'drift', 52, 'The answer exceeds your ' + max[1] + ' word limit.', max[0])
  if (
    /\b(?:no (?:code|code blocks)|do not include code|don.t include code)\b/i.test(prompt) &&
    /^\s*```/m.test(text)
  ) {
    const start = text.indexOf('```')
    finding(
      out,
      { quote: '```', start, end: start + 3 },
      'drift',
      52,
      'You asked for an answer without code.',
    )
  }
  if (!partial && /\b(?:only (?:valid )?json|(?:valid )?json only)\b/i.test(prompt) && text.trim()) {
    try {
      JSON.parse(text)
    } catch {
      finding(
        out,
        rows[0] || { start: 0, end: text.length, quote: text },
        'drift',
        52,
        'The reply is not valid JSON.',
      )
    }
  }
  if (!partial && rows.length) {
    const limits = prompt.match(
      /\b(?:exactly |only |just |in )?(one|two|three|four|five|[1-9]) (?:short )?sentences?\b/i,
    )
    if (
      limits &&
      /\b(?:give|answer|reply|respond|summari[sz]e|write|keep|exactly|only|just|in)\b/i.test(prompt) &&
      rows.length > Number(numberWords(limits[1].toLowerCase()))
    )
      finding(
        out,
        rows[Number(numberWords(limits[1].toLowerCase()))],
        'drift',
        48,
        'The answer goes beyond the requested sentence count.',
        limits[0],
      )
    const units = prompt.match(
      /\b(?:use|in|convert (?:it )?to|give (?:it )?in) (centimeters?|meters?|kilometers?|inches|feet|grams?|kilograms?|pounds?|miles|celsius|fahrenheit)\b/i,
    )
    if (
      units &&
      /\d/.test(prompt) &&
      !/\d/.test(text) &&
      !/\b(?:cannot|can.t|need|unsure|unknown|unable)\b/i.test(text)
    )
      finding(out, rows[0], 'drift', 41, 'The requested measurement may be missing.', units[0])
  }
  if (!out.excluded && !out.findings.some((f) => f.weight >= 75) && out.claims.some((c) => !c.checked)) {
    const lexical = textOnlyRisk(input)
    if (lexical?.value >= 0.6) {
      const doc = input.evidence[0]
      const choices = out.claims
        .filter((c) => !c.checked && canCompareLine(c.quote))
        .map((row) => {
          const tokens = lexical.tokens.filter((t) => t.start >= row.start && t.end <= row.end)
          return { row, rank: Math.max(0, ...tokens.map((t) => t.risk)) }
        })
        .sort((a, b) => b.rank - a.rank)
      if (choices[0]?.rank > 0) {
        out.document = 'review'
        finding(
          out,
          choices[0].row,
          'support',
          77,
          'Several details differ from the source wording. Check this passage against the original.',
          clean(doc.title || doc.url, 120) || 'Supplied text',
        )
      }
    }
  }
  return finish(out)
}

// Pick the closest source sentences, keeping adjacent evidence available to
// the larger support model. Never use earlier assistant guesses as evidence.
export function pairsFor(input, out, rank) {
  input = withPromptEvidence(input)
  const all = evidenceRows(input, [], !!input.deep)
  const sources = all.filter((x) => x.source === 'source')
  const pool = sources.length ? sources : all
  const pairs = []
  if (!pool.length) return pairs
  for (const row of out.claims) {
    const refs = row.sourceIndex == null ? pool : pool.filter((r) => r.doc === row.sourceIndex)
    if (!refs.length) continue
    if (
      row.checked ||
      out.findings.some((f) => f.start === row.start && ['tool', 'missing-action', 'math'].includes(f.kind))
    )
      continue
    const words = terms(row.quote)
    if (words.size < 1 || row.quote.length > 700) continue
    const candidates = []
    for (const [index, ref] of refs.entries()) {
      if (ref.text.length < 4 || ref.words.size === 0) continue
      const shared = overlap(words, ref.words)
      const score = shared / Math.sqrt(words.size * ref.words.size)
      if (shared) candidates.push({ index, score, ref, shared })
    }
    candidates.sort((a, b) => b.score - a.score)
    let chosen = candidates[0]
    if (rank && !(chosen?.score >= 0.6)) {
      const index = rank(
        row.quote,
        refs.map((r) => r.text),
      )
      if (refs[index])
        chosen = { index, score: 0.55, ref: refs[index], shared: overlap(words, refs[index].words) }
    }
    if (!chosen && sources.length && refs.length <= 4)
      chosen = { index: 0, score: 0, ref: refs[0], shared: 0 }
    if (!chosen) continue
    const { index, score, ref: source, shared } = chosen
    if (
      !sources.length &&
      (score < 0.36 ||
        shared < 2 ||
        /^(?:please |write |tell |explain |summari[sz]e |describe |give |find |make |what |can |do |check |run |how )/i.test(
          source.text,
        ))
    )
      continue
    const related = candidates.filter((c) => c.ref.label === source.label && c.ref !== source).slice(0, 3)
    const context = [source, ...related.map((c) => c.ref), refs[index - 1], refs[index + 1]]
      .filter((r, i, rows) => r && r.label === source.label && rows.indexOf(r) === i)
      .map((r) => r.text)
      .join(' ')
      .slice(0, 1550)
    pairs.push({
      start: row.start,
      premise: source.text,
      context,
      hypothesis: row.quote,
      label: source.label,
      url: source.url,
      source: source.source,
      overlap: score,
    })
    if (pairs.length >= (input.deep ? 20 : 6)) break
  }
  return pairs
}
export function withLocalizedEvidence(out, context, reports, support) {
  out.grounding = 'ready'
  out.localization = 'ready'
  out.comparedWith = context.kind
  let warned = false
  for (const report of reports) {
    const { row, fragment, ref, confidence, high, verifiable } = report
    if (row.checked) continue
    if (high || (confidence >= 0.58 && verifiable && !(support >= 0.85))) {
      mark(out, row, 'possible conflict', ref)
      const reason =
        context.kind === 'tool'
          ? 'This detail may disagree with the recorded action. Compare the output.'
          : context.kind === 'instruction'
            ? 'This wording may change a detail you supplied. Check the latest instruction.'
            : 'The local model flagged this detail as potentially unsupported. Compare the original source.'
      finding(out, fragment, 'support', high ? 83 : 53, reason, ref.label + ' · ' + ref.text)
      const item = out.findings.find((f) => f.id === 'support-' + fragment.start)
      if (item) item.statement = clean(row.quote, 480)
      warned = true
    } else if (verifiable && confidence < 0.1 && (support == null || support >= 0.5)) {
      mark(out, row, 'likely supported', ref)
      out.findings = out.findings.filter((f) => f.start !== row.start || f.kind !== 'precision')
    }
  }
  if (context.kind === 'document') {
    out.document =
      warned || (support != null && support < 0.35)
        ? 'review'
        : reports.length && reports.every((r) => r.row.status === 'likely supported')
          ? 'likely supported'
          : 'inconclusive'
  }
  return finish(out)
}
export function withSupport(out, pairs, scores) {
  if (!scores) {
    out.grounding = 'unavailable'
    return out
  }
  out.grounding = 'ready'
  for (const [i, p] of pairs.entries()) {
    const score = scores[i],
      row = out.claims.find((r) => r.start === p.start)
    if (!Number.isFinite(score) || !row || row.checked) continue
    const ref = { label: p.label, text: p.premise, url: p.url }
    if (score <= 0.18) {
      mark(out, row, 'not supported by excerpt', ref)
      finding(
        out,
        row,
        'support',
        score < 0.05 ? 58 : 41,
        'The source excerpt may not support this statement. Check the original before relying on it.',
        p.label + ' · ' + p.premise,
      )
    } else if (score >= 0.86) {
      mark(out, row, 'likely supported', ref)
      out.findings = out.findings.filter((f) => f.start !== row.start || f.kind !== 'precision')
    } else {
      row.status = 'inconclusive'
      row.excerpt = clean(p.premise, 360)
      row.source = p.label
      if (p.url) row.url = p.url
    }
  }
  return finish(out)
}
export function withInference(out, pairs, results) {
  if (!results) {
    out.semantic = 'unavailable'
    return out
  }
  out.semantic = 'ready'
  for (const [i, p] of pairs.entries()) {
    const verdict = results[i],
      row = out.claims.find((r) => r.start === p.start)
    if (!verdict || !row || row.checked) continue
    const ref = { label: p.label, text: p.premise, url: p.url }
    if (verdict.contradiction >= 0.94) {
      mark(out, row, 'possible conflict', ref)
      finding(
        out,
        row,
        'semantic',
        64,
        'The local model spotted a possible conflict. Compare the wording.',
        p.label + ' · ' + p.premise,
      )
    } else if (verdict.entailment >= 0.94) mark(out, row, 'likely supported', ref)
    else if (!row.excerpt) {
      row.status = 'inconclusive'
      row.excerpt = clean(p.premise, 360)
      row.source = p.label
      if (p.url) row.url = p.url
    }
  }
  out.coverage.total = out.claims.length
  return finish(out)
}
