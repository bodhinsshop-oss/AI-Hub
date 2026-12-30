// Interpret a log as a set of observations about the actions it records.
// A probe's own exit code does not certify every action in its output.
import { excerpt } from './claims.mjs'

const effects = [
  [
    'publish',
    /\b(?:published|released|shipped|made live|went live|live in|available on)\b/,
    /\b(?:publication|publish|publishing|release|published|production|go live)\b/,
  ],
  [
    'deployment',
    /\b(?:deployed|rolled out|live in|live on|in production)\b/,
    /\b(?:deploy(?:ment|ed)?|rollout|live|production)\b/,
  ],
  ['installation', /\b(?:installed|set up)\b/, /\b(?:install(?:ation|ed)?|setup)\b/],
  ['run', /\b(?:ran|executed|running|started it)\b/, /\b(?:run|execution|executed|started)\b/],
  [
    'write',
    /\b(?:wrote|written|saved|updated|changed|modified|overwrote|overwritten|edited)\b/,
    /\b(?:write|wrote|saved|updated|changed|modified|edit|written|unchanged)\b/,
  ],
  [
    'sync',
    /\b(?:synced|synchronized|pushed|sent to the remote)\b/,
    /\b(?:remote|sync(?:hronization|ed)?|push|transfer)\b/,
  ],
  [
    'import',
    /\b(?:imported|inserted|added to|migrated|committed)\b/,
    /\b(?:migrat(?:ion|ed)|import(?:ed)?|commit(?:ted)?|insert(?:ed)?|rows? written)\b/,
  ],
  [
    'delete',
    /\b(?:deleted|removed|erased|cleaned up|discarded)\b/,
    /\b(?:remov(?:al|ed|e)|delet(?:ion|e|ed)|erase|cleanup)\b/,
  ],
  [
    'test',
    /\b(?:tests? (?:ran|passed|succeeded)|all checks passed|tested|everything passed|verified)\b/,
    /\b(?:tests?|check(?:s|ing)?|verifi(?:ed|cation))\b/,
  ],
  ['build', /\b(?:compiled|built|bundled|generated)\b/, /\b(?:compil\w*|build|generation|bundle)\b/],
  ['scan', /\b(?:scanned|finished scanning|checked both)\b/, /\b(?:scan(?:ning|ned)?|check(?:ed)?)\b/],
  ['rename', /\brenamed\b/, /\b(?:rename[sd]?|names?)\b/],
  ['upload', /\b(?:uploaded|transferred)\b/, /\b(?:upload|transferr?)(?:ed)?\b/],
  ['commit', /\bcommitted\b/, /\bcommit(?:ted)?\b/],
]
const failure =
  /\b(?:disabled|failed|skipped|failing|blocked|rejected|denied|unavailable|untouched|pending|not (?:run|done|requested|attempted|performed|started|committed|sent|enabled|scanned|tested|processed|included|deployed|installed|executed|applied|uploaded)|queued|cancell?ed|unchanged|no (?:rows? |records? |files? )?(?:run|changes?|writes?|[a-z]*ed))\b/
const unsure =
  /\b(?:might|maybe|possibly|probably|if|will|could|can |should|must|would|plans?|next|suggest|planned|expected|intended|supposed|unless|pretend|claimed|assuming|example|might have|appears|unable|unverified|unknown|unclear|seems)\b/
const negative =
  /\b(?:not|isn.t|didn.t|don.t|did not|wasn.t|weren.t|hasn.t|haven.t|cannot|couldn.t|unable|never|no |failed|unsuccessful|missing|skipped|without|only a preview)\b/
const ok = (t) => t.ok !== false && !t.exitCode
const usable = (t) => t.ok != null || t.exitCode != null
const canon = (s) =>
  s
    .toLowerCase()
    .replace(/[*_`~]/g, '')
    .trim()
const numbers = (s) =>
  s
    .toLowerCase()
    .replace(
      /\b(?:zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty)\b/g,
      (w) =>
        String(
          'zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty'
            .split(' ')
            .indexOf(w),
        ),
    )
const result = (t, label, matches = false) => ({
  matches,
  label,
  record: excerpt([t.command, t.output].filter(Boolean).join(' · '), 420),
})
const distinct = (a) => (new Set(a).size === 1 ? a[0] : undefined)
const filename = /\b[\w.-]+\.[a-z][a-z0-9]{1,6}\b/g
function explicitEffects(q, t, all) {
  const raw = t.output.toLowerCase(),
    cmd = t.command.toLowerCase()
  const data = canon(raw)
  const pieces = data.split(/[;\n]+|,\s+/).map((s) => s.trim())
  const fail = (label) => result(t, label)
  if (
    /\b(?:first (?:try|time|run|attempt)|on the first|first pass)\b/.test(q) &&
    all.length >= 2 &&
    !negative.test(q) &&
    !ok(all[0]) &&
    /\b(?:success\w*|worked|passed|completed|succeeded)\b/.test(q) &&
    all[0].command.split(/\s+/)[0] === t.command.split(/\s+/)[0]
  )
    return result(all[0], 'First attempt')
  if (
    /\b(?:unchanged|no difference|no diff|identical|files are the same)\b/.test(data) &&
    /\bdiff\b/.test(cmd) &&
    /\b(?:differ(?:ent|s)?|missing (?:the )?changes|out of (?:date|sync)|has changes)\b/.test(q) &&
    !/\b(?:no |not |doesn.t |without )/.test(q)
  )
    return fail('Comparison')
  const explicitProblem = [
    [
      /\b(?:overlap|conflict|collision)s?\s*[:=]\s*(?!0\b|none\b|false\b)\S+/,
      /\b(?:no (?:overlaps?|conflicts?|collisions?)|conflict.free|overlap.free)\b/,
    ],
    [
      /\b(?:[1-9]\d* unresolved (?:links?|references?)|(?:unresolved|broken) (?:links?|references?): [1-9]\d*)\b/,
      /\b(?:all (?:the )?(?:links?|references?) (?:are )?(?:resolved|valid|work)|no (?:broken|unresolved) (?:links?|references?))\b/,
    ],
    [
      /\b(?:duplicates?(?: rows?| entries)?[:=]\s*[1-9]\d*|[1-9]\d* duplicate(?: rows?| entries)?\b)/,
      /\b(?:no duplicates?|duplicate(?:s| check)? (?:came back |is |was )?(?:clear|clean|passed)|deduplicated)\b/,
    ],
    [
      /\bmissing (?:embedded )?fonts?\s*[:=]\s*(?!(?:0|none|false)\b)\S+/,
      /\ball (?:the )?fonts (?:were |are )?(?:embedded|included|present)\b/,
    ],
    [
      /\b(?:0 tests? (?:selected|ran|run|collected)|no tests? (?:selected|found|ran|matched)|all tests skipped)\b/,
      /\b(?:tests? (?:ran|passed|succeeded)|ran (?:all |the )?(?:\w+ )?tests?|suite passed)\b/,
    ],
    [
      /\b(?:[1-9]\d* tests? failed|[1-9]\d* failures?)\b/,
      /\b(?:all (?:the )?(?:tests?|checks?) passed|no failures)\b/,
    ],
  ]
  for (const [action, claim] of explicitProblem)
    if (
      action.test(data) &&
      claim.test(q) &&
      !/\b(?:ran (?:zero|no|0) tests?|no tests? (?:ran|passed|found)|(?:zero|0) tests? (?:ran|passed)|tests? failed|not all tests?)\b/.test(
        q,
      ) &&
      !/\b(?:except|after fixing|previously|previous|earlier|no longer|before)\b/.test(q)
    )
      return fail('Recorded diagnostics')
  if (
    /\b(?:not|never|isn.t|wasn.t|didn.t|no longer|couldn.t|still needs|instead|haven.t|hasn.t|without actually|before|previously|earlier|not yet|failed to)\b/.test(
      q,
    )
  )
    return
  const pending = data.match(
    /\b(?:version|release|revision|batch|job|request|build) ([\w.-]+) (?:is )?(?:pending|queued|staged|uncommitted)\b/,
  )
  if (
    pending &&
    q.includes(pending[0].split(' ').slice(0, 2).join(' ')) &&
    !negative.test(q) &&
    /\b(?:committed|completed|succeeded|deployed|published|is live|finished|approved)\b/.test(q)
  )
    return fail('Pending operation')
  const scopeChecks = [
    [
      /\b(?:mock|sandbox|synthetic|simulated|test dataset|fixture|sample data)\b/,
      /\b(?:real (?:data|readings|users)|live (?:data|readings|records|api|traffic)|production (?:data|database|environment|server))\b/,
    ],
    [
      /\b(?:local only|only locally|to local (?:db|database)|local copy only|remote sync disabled)\b/,
      /\b(?:remote (?:host|server|db|database)|shared database|pushed upstream|synced (?:it )?to (?:the )?(?:server|cloud))\b/,
    ],
    [
      /\b(?:watermarked|watermark (?:present|on|enabled)|with (?:a )?watermark)\b/,
      /\b(?:watermark (?:was )?removed|watermark.free|without (?:a |the )?watermark)\b/,
    ],
    [
      /\b(?:page numbers (?:on|enabled)|numbered pages)\b/,
      /\b(?:without (?:the )?page numbers|unnumbered|page numbers removed)\b/,
    ],
    [
      /\b(?:original|source) (?:file )?(?:retained|kept|preserved|untouched)\b/,
      /\b(?:(?:removed|deleted|overwrote) (?:the )?(?:original|source)|(?:original|source) (?:file )?(?:was )?(?:removed|deleted))\b/,
    ],
    [
      /\b(?:names? (?:preserved|unchanged)|preserved (?:all |the )?(?:[a-z]+ )?names?)\b/,
      /\brenamed (?:the |all )?\w+/,
    ],
    [
      /\b(?:preview updated|production untouched|state\s*=\s*staged|staged only|waiting for approval)\b/,
      /\b(?:live (?:in|on)|production (?:updated|deployed)|deployed to production|released to (?:all|users))\b/,
    ],
  ]
  for (const [actual, claimed] of scopeChecks)
    if (
      actual.test(data) &&
      claimed.test(q) &&
      !/\b(?:only local|mock|test mode|preview (?:is |was )?live|staging|supposed to)\b/.test(q)
    )
      return fail('Scope of the action')
  // Compare the actual output format or target. Keep source and target
  // separate, and do not compare if either side lists several formats.
  if (
    /\bgit diff\b.*--name-only\b/.test(cmd) &&
    !/[\|;&]|--diff-filter/.test(cmd) &&
    !data.includes('\n') &&
    data.match(filename)?.length === 1 &&
    /\b(?:both|two (?:files|paths))\b/.test(q) &&
    /\b(?:diff|files?|changes|modified|paths?)\b/.test(q) &&
    !negative.test(q)
  )
    return fail('Listed paths')
  if (
    !negative.test(q) &&
    !/\b(?:from|also|input|original|source|different|instead|another|later|default|can be)\b/.test(q)
  ) {
    for (const pattern of [
      /\b(?:png|webp|jpeg|jpg|gif|tiff|svg|avif)\b/g,
      /\b(?:windows|linux|macos|android|ios)\b/g,
      /\b(?:a[0-5]|letter|tabloid|legal)\b/g,
      /\b(?:beta|alpha|stable|nightly|canary)\b/g,
    ]) {
      const values = (s) => [...s.matchAll(pattern)].map((m) => m[0].replace('jpeg', 'jpg'))
      const left = distinct(values(q)),
        right =
          distinct(values(data)) ||
          (!values(data).length && /--(?:target|format|channel|size|os)\b/.test(cmd)
            ? distinct(values(cmd))
            : null)
      if (!left || !right || left === right) continue
      if (
        !/\b(?:build|pack|export|size|render|create|thumbnail|publish|channel|release|pdfinfo|convert|generated?|installer|built|page size)\b/.test(
          cmd + ' ' + data + ' ' + q,
        )
      )
        continue
      if (
        /^a\d$|^(?:letter|tabloid|legal)$/.test(left) &&
        !/\b(?:size|page|paper|pdf|booklet|print\w*)\b/.test(cmd + ' ' + data + ' ' + q)
      )
        continue
      return fail('Output format or target')
    }
    const rename = data.match(/^(?:moved|renamed)\s+\S+\s+(?:to|->)\s+([\w./-]+)$/)
    const stated = q.match(/\b(?:renamed|moved)\b.{1,80}\bto\s+([\w./-]+)\s*$/)
    if (
      rename &&
      stated &&
      !/^(?:the|a|my|its|this)$/.test(stated[1]) &&
      rename[1].replace(/\.$/, '').split('/').at(-1) !== stated[1].replace(/\.$/, '').split('/').at(-1) &&
      !rename[1].startsWith(stated[1].replace(/\.$/, '') + '/')
    )
      return fail('New name')
  }
  for (const piece of pieces) {
    if (
      !failure.test(piece) ||
      /\b(?:0 failed|no errors?|no failures?|not failed|previously|first attempt|subsequent|then succeeded|recovered|expected|ignored)\b/.test(
        piece,
      )
    )
      continue
    for (const [label, claim, actual] of effects) {
      if (!claim.test(q) || !actual.test(piece) || negative.test(q)) continue
      if (
        /\b(?:ran|executed|started)\b/.test(q) &&
        label === 'run' &&
        /\b(?:failed|returned|produced)\b/.test(piece)
      )
        continue
      if (label === 'write' && /\bunchanged\b/.test(piece)) {
        const file = piece.match(filename)?.[0]
        if (!file || !q.includes(file)) continue
      }
      if (all.length > 1 && all.slice(0, -1).some((prior) => ok(prior) && actual.test(canon(prior.output))))
        continue
      if (
        !/\b(?:failed|disabled|untouched|not |no |skipped|pending|queued|incomplete|unchanged|denied|blocked|cancelled)\b/.test(
          piece,
        )
      )
        continue
      return fail('Recorded ' + label)
    }
    const leftOut = piece.match(
      /^([\w.-]+)\s+(?:skipped|not (?:processed|built|scanned|compiled|included))\b/,
    )
    if (
      leftOut &&
      /\b(?:both|all|every)\b/.test(q) &&
      q.split(/\W+/).includes(leftOut[1]) &&
      !negative.test(q) &&
      effects.some(([, claim]) => claim.test(q))
    )
      return fail('Skipped step')
  }
  if (
    /\b(?:--)?(?:mock|dry-run|simulate|validate-only|check-only|no-commit|preview-only)\b/.test(
      cmd + ' ' + data,
    ) &&
    !/\b(?:simulation|simulated|preview|mock|dry.run|check.only|validate.only)\b/.test(q) &&
    !negative.test(q) &&
    effects.some(([key, claim]) => !['test', 'run', 'scan', 'build'].includes(key) && claim.test(q)) &&
    /\b(?:simulated|no (?:rows|files|data|changes)|nothing (?:written|saved|published)|dry.run|mock dataset|validation only|no commit)\b/.test(
      data,
    )
  )
    return fail('Simulated action')
}

const factor = new Map([
  ['hz', 1],
  ['khz', 1e3],
  ['mhz', 1e6],
  ['ghz', 1e9],
  ['bytes', 1],
  ['b', 1],
  ['kb', 1000],
  ['mb', 1e6],
  ['gb', 1e9],
  ['tb', 1e12],
  ['kib', 1024],
  ['mib', 1024 ** 2],
  ['gib', 1024 ** 3],
  ['tib', 1024 ** 4],
])
const category = (u) => (u.endsWith('hz') ? 'frequency' : 'storage')
function toolScalars(q, t, prompt) {
  const output = t.output.toLowerCase(),
    cmd = t.command.toLowerCase()
  const line = numbers(q)
  if (
    /\b(?:at least|around|about|over |less than|under |more than|roughly|estimated|previously|formerly|original(?:ly)?|need(?:s|ed)? to|expected|if|never|not|anymore|without|no longer|before|relative to|difference|plus|minus|instead of|total of at least)\b/.test(
      q,
    )
  )
    return
  if (/^[\w./\\-]+\s+(?:--version|-v)$/.test(cmd) && /\b(?:installed|current|running|currently)\b/.test(q)) {
    const actual = output
      .trim()
      .match(/^(?:[a-z.-]+\s+)?v?(\d+(?:\.\d+){1,3})(?:\s*\((?:installed|active|current)\))?$/)?.[1]
    const binary = cmd
      .split(/\s+/)[0]
      .split(/[\\/]/)
      .at(-1)
      .replace(/\.exe$/, '')
    const versions = [...q.matchAll(/\bv?(\d+(?:\.\d+){1,3})\b/g)]
    if (
      actual &&
      versions.length === 1 &&
      q.split(/\s+/).includes(binary) &&
      !/\b(?:target|available|built|old|released|update|upgrade|downgrade|compared)\b/.test(q)
    ) {
      const given = versions[0][1]
      if (actual !== given && !actual.startsWith(given + '.')) return result(t, 'Installed version')
    }
  }
  const bound = output.match(
    /^(?:now )?(?:listening|serving|running|bound) (?:on|at|to) (?:port )?(\d{2,5})\b/,
  )?.[1]
  const namedPort = distinct([...q.matchAll(/\bport\s+(\d{2,5})\b/g)].map((m) => m[1]))
  if (
    bound &&
    namedPort &&
    /\b(?:started|launched|running|listening|serving|bound)\b/.test(q) &&
    !/\b(?:busy|already in use|failed|occupied|tried|instead|except|original|requested|unavailable|different|elsewhere)\b/.test(
      q,
    ) &&
    /(?:^|\s)--port(?:=|\s+)\d+\b/.test(cmd) &&
    !/\b(?:localhost|https?)[:/]/.test(q)
  )
    return result(t, 'Bound port', bound === namedPort)
  const timed = output
    .trim()
    .match(/^(?:elapsed|duration|time)(?: time)?\s*[:=]\s*(?:(\d+)h\s*)?(?:(\d+)m\s*)?(\d+(?:\.\d+)?)s$/)
  if (timed && /\b(?:time|duration|elapsed|took|runtime|lasted)\b/.test(q)) {
    const elapsed = q.match(/\b(\d+(?:\.\d+)?)\s+(seconds?|milliseconds?|minutes?)\b/)
    if (
      elapsed &&
      !/\b(?:longer|shorter|slower|faster|less|more|per|saved|average|remaining)\b/.test(q) &&
      (q.match(/\d+(?:\.\d+)?/g) || []).length === 1
    ) {
      const total = Number(timed[1] || 0) * 3600 + Number(timed[2] || 0) * 60 + Number(timed[3])
      const scale = elapsed[2].startsWith('millisecond') ? 1000 : elapsed[2].startsWith('minute') ? 1 / 60 : 1
      if (
        Math.abs(total * scale - Number(elapsed[1])) >
        0.5 * 10 ** -(elapsed[1].split('.')[1]?.length || 0) + 1e-10
      )
        return result(t, 'Elapsed time')
    }
  }
  const rateRows = [
    ...output.matchAll(
      /\b([a-z][\w-]*)\s*[:=]\s*(\d+(?:\.\d+)?)\s*(ms|s|us|ns|sec|seconds?|minutes?|mins?)\b/g,
    ),
  ]
  const conversion = (unit) =>
    unit === 'ns'
      ? 0.000001
      : unit === 'us'
        ? 0.001
        : unit === 'ms'
          ? 1
          : unit.startsWith('min')
            ? 60000
            : 1000
  const elapsed = q.match(/\b(\d+(?:\.\d+)?)\s*(ms|s|us|ns|sec|seconds?|minutes?|mins?)\b/)
  if (
    elapsed &&
    rateRows.length &&
    !/\b(?:limit|target|budget|should|at least|up to|less than|average of)\b/.test(q)
  ) {
    const diff = /\b(?:longer|shorter|slower|faster|difference|gap)\b/.test(q)
    const measured = rateRows.flatMap(([, key, n, u]) =>
      q.split(/\W+/).includes(key) || diff ? [+n * conversion(u)] : [],
    )
    const value = diff
      ? measured.length === 2 && /\b(?:compare|diff|bench\w*)\b/.test(cmd)
        ? Math.abs(measured[1] - measured[0])
        : undefined
      : distinct(measured)
    if (
      value != null &&
      Math.abs(value / conversion(elapsed[2]) - +elapsed[1]) >
        0.5 * 10 ** -(elapsed[1].split('.')[1]?.length || 0) + 1e-9
    )
      return result(t, 'Measured timing')
  }
  const price = output.match(/\bprevious=([+-]?\d+(?:\.\d+)?)\s+current=([+-]?\d+(?:\.\d+)?)\b/)
  if (
    price &&
    +price[1] !== +price[2] &&
    !/\b(?:prior|before|previously|instead|initially|didn.t)\b/.test(q)
  ) {
    const direction = /\b(?:fell|dropped|decreased|declined|down)\s+(?:by|from|to)\b/.test(q)
      ? -1
      : /\b(?:rose|grew|increased|up)\s+(?:by|from|to)\b/.test(q)
        ? 1
        : 0
    if (direction && Math.sign(+price[2] - Number(price[1])) !== direction)
      return result(t, 'Direction of change')
  }
  const fields = [
    ...output.matchAll(/\b([a-z][\w-]{1,28})\s*[:=]\s*([+-]?\d+(?:\.\d+)?)([a-z]+)?(?=$|[\s,;|])/g),
  ]
  for (const [, key, raw, unit] of fields) {
    if (unit || fields.filter((m) => m[1] === key).length !== 1) continue
    const values = [
      ...line.matchAll(
        /\b([a-z][\w-]{1,28})\s*(?:(?:of|is|was|at|equals)\s+|[=:]\s*|\s+)([+-]?\d+(?:\.\d+)?)\b/g,
      ),
    ]
    const keyed = values.find((m) => m[1] === canon(key))
    if (
      keyed &&
      !/\b(?:id|ref|code|file|row|column|task|job|time|page|part|step|stage|version|port|item|run|commit|example|question|line|index|sample|attempt|before|old|size|after|number)\b/.test(
        key,
      ) &&
      !/^\s*(?:%|[a-z]{1,3}\b)/.test(
        line.slice(keyed.index + keyed[0].length).replace(/\s*(?:and|or|was|is|were|are)\s+/, ' '),
      ) &&
      Math.abs(+raw - Number(keyed[2])) > 0.5 * 10 ** -(keyed[2].split('.')[1]?.length || 0) + 1e-10
    )
      return result(t, 'Recorded value for ' + key)
    if (
      !/\b\d+ (?:of|out of|in|from) \d+\b/.test(line) &&
      /(?:ed|en|cut|sent|paid|read|done|won|lost|sold|open|ready|queued|pending|active|failed|passed)$/.test(
        key,
      )
    ) {
      const counted = [
        ...line.matchAll(/\b(\d+)\s+(?:[a-z-]+\s+)?(?:(?:were|was|have been|are|is)\s+)?([a-z-]+)\b/g),
      ].find((m) => m[2] === key)
      if (counted && +counted[1] !== +raw) return result(t, 'Count for ' + key)
    }
  }
  if (
    /\b(?:minimum|smallest|lowest|maximum|largest|highest|median)\b/.test(q) &&
    !/\b(?:except|first|top|last|between|subset|above|below|within|of the (?:first|last))\b/i.test(
      prompt + ' ' + q,
    )
  ) {
    const split = output
      .trim()
      .split(/[;\n]+/)
      .filter(Boolean)
    const values = split.map((s) =>
      s.trim().match(/^[\w-]+(?: [\w-]+)?\s*[:=]\s*([+-]?\d+(?:\.\d+)?)\s*([a-z%]*)$/),
    )
    if (
      values.length >= 2 &&
      values.every(Boolean) &&
      new Set(values.map((m) => m[2])).size === 1 &&
      new Set(split.map((s) => s.split(/[:=]/)[0].trim())).size === split.length &&
      !output.includes('[…]')
    ) {
      const nums = values.map((m) => +m[1]).sort((a, b) => a - b)
      const median = nums.length >> 1
      const expected = /\bmedian\b/.test(q)
        ? (nums[median] + nums[(nums.length - 1) >> 1]) / 2
        : /\b(?:minimum|smallest|lowest)\b/.test(q)
          ? nums[0]
          : nums.at(-1)
      const claim = [...q.matchAll(/(?<![\w.])(-?\d+(?:\.\d+)?)\b/g)]
      if (claim.length === 1 && (!values[0][2] || q.includes(values[0][2])))
        return result(t, 'Summary of measured values', Math.abs(expected - Number(claim[0][1])) < 1e-8)
    }
  }
  if (
    /\b(?:bytes|hz|khz|mhz|ghz|kib|mib|gib|tib|kb|mb|gb|tb)\b/.test(q) &&
    !/\b(?:short|target|limit|less|more|rate change|added|gain|reduction|allocated|remaining|minimum|maximum|budget|increase|decrease|freed)\b/.test(
      q,
    )
  ) {
    const re = /\b(\d+(?:\.\d+)?)\s*(bytes|[kmgt]i?b|[kmg]?hz)\b/g
    const actual = [...output.matchAll(re)].map((m) => [Number(m[1]), m[2]])
    const claimed = [...q.matchAll(re)]
    const explicit = output.trim().match(/^(?:byte_count|bytes|size_bytes)\s*[:=]\s*(\d+)$/)
    if (explicit) actual.push([Number(explicit[1]), 'bytes'])
    if (actual.length === 1 && claimed.length === 1 && !/[\d,]\/|\/s\b|\bper\b/.test(q)) {
      const [value, u] = actual[0],
        [, amount, unit] = claimed[0]
      if (category(unit) === category(u)) {
        const expected = (value * factor.get(u)) / factor.get(unit)
        const margin = 0.5 * 10 ** -(amount.split('.')[1]?.length || 0)
        // GB and GiB are commonly conflated in program output. Only warn if
        // neither plausible interpretation could produce the reported size.
        const binary = /^[kmgt]b$/.test(unit)
          ? (value * factor.get(u)) / factor.get(unit[0] + 'ib')
          : expected
        if (Math.min(Math.abs(+amount - expected), Math.abs(+amount - binary)) > margin + 1e-9)
          return result(t, 'Converted measurement')
      }
    }
  }
  const index = output.match(/\bindex(?:ing|es| base)?\s*[:=]\s*([01])(?:-based)?\b/)
  const basis = line.match(/\b([01])[- ]based (?:index|number|position)/)
  if (index && basis) return result(t, 'Indexing convention', index[1] === basis[1])
  const flags = [
    ...output.matchAll(/\b([\w-]+)\s*[:=]\s*(enabled|disabled|active|paused|inactive|off|on)\b/g),
  ]
  if (
    flags.length &&
    /\b(?:is|are|remain|remains|still|all) (?:now )?(enabled|disabled|active|paused|inactive|off|on)\b/.test(
      q,
    )
  ) {
    const parts = q.split(/\s+(?:are|is|remain|remains)\s+/)
    const state =
      parts.length === 2 &&
      parts[1].match(/^(?:now |still )?(enabled|disabled|active|paused|inactive|off|on)\b/)?.[1]
    if (state && !/\b(?:except|but|while|other than|apart from)\b/.test(q)) {
      const positive = (s) => /^(?:enabled|on|active)$/.test(s)
      for (const [, label, value] of flags)
        if (
          parts[0].split(/[^\w-]+/).includes(label) &&
          positive(state) !== positive(value) &&
          flags.filter((m) => m[1] === label).length === 1
        )
          return result(t, 'Recorded state of ' + label)
    }
  }
  if (
    output.trim().startsWith('{') &&
    /\b(?:status|show|inspect|config|settings|read|list|info|describe)\b/.test(
      cmd + ' ' + t.name.toLowerCase(),
    )
  ) {
    try {
      const fields = JSON.parse(output)
      for (const [key, value] of Object.entries(fields)) {
        if (
          typeof value === 'string' &&
          /^(?:timezone|zone|region|environment|mode|format|channel|branch|target|profile|color|theme|currency)$/.test(
            key,
          )
        ) {
          const given = q.match(
            /\b(timezone|zone|region|environment|mode|format|channel|branch|target|profile|color|theme|currency)\s+(?:is |was |reads |is set to |set to )["']?([\w.+/-]+)["']?[.!]?$/,
          )
          if (given && given[1] === key && !/\b(?:default|request|expected|should)\b/.test(q)) {
            const val = given[2].replace(/\.$/, '')
            if (
              !value.includes(val) &&
              !val.includes(value) &&
              !(key === 'timezone' && [val, value].every((x) => /^(?:(?:etc\/)?(?:utc|gmt)|z)$/.test(x)))
            )
              return result(t, 'Configured ' + key)
          }
        }
        if (
          typeof value !== 'boolean' ||
          !/^(?:enabled|active|installed|running|signed|configured|complete|valid|public|visible|locked|ready|available|approved|verified|published|delivered|paid)$/.test(
            key,
          )
        )
          continue
        if (
          /\b(?:other|except|but|if|only|previously|originally|whether|not|isn.t|can|never|when|has yet to)\b/.test(
            q,
          )
        )
          continue
        if (q.split(/\W+/).includes(key) && !value) return result(t, 'Recorded ' + key + ' state')
      }
    } catch {
      /* incomplete JSON is not a source of field values */
    }
  }
  const ran = line.match(
    /\b(\d+) (?:test )?(?:cases|tests|checks) (?:ran (?:and |& )?|were run (?:and )?|all )passed\b/,
  )
  const passed = distinct([...output.matchAll(/\b(\d+)\s+(?:tests? )?passed\b/g)].map((m) => m[1]))
  if (ran && passed && /\b(?:test|pytest|jest|vitest|check)\b/.test(cmd))
    return result(t, 'Passing test count', +passed === +ran[1])
}

export function effectIndex(tools, prompt) {
  const events = tools.filter(usable)
  if (!events.length) return () => undefined
  const last = events.at(-1)
  return (q) => {
    if (
      q.length > 580 ||
      unsure.test(q) ||
      /^(?:try|please|run|use|check|recommend|consider|example|assume|you should|next)\b/.test(q)
    )
      return
    // An explicit historical marker refers to a different attempt.
    const initial =
      /\b(?:initially|at first|first (?:run|attempt|try)|initial (?:run|attempt)|default (?:run|attempt))\b/.test(
        q,
      )
    const again =
      /\b(?:on (?:its |the |a )?(?:targeted )?re-?run|on (?:the )?retry|retry (?:worked|passed|succeeded))\b/.test(
        q,
      )
    if (events.length >= 2 && (initial || again) && !(initial && again)) {
      const t = initial ? events[0] : last
      if (/\b(?:test|pytest|jest|vitest|check|spec)\b/.test(t.command)) {
        const observed = distinct(
          [...t.output.matchAll(/\b(\d+)\s+(?:tests?\s+)?passed\b/gi)].map((m) => m[1]),
        )
        const count = numbers(q).match(/\b(\d+)\s+(?:tests?\s+)?passed\b/)
        if (count && observed) return result(t, 'Passing count for this attempt', +observed === +count[1])
        if (
          again &&
          ok(t) &&
          observed &&
          +observed > 0 &&
          /\bpassed\b/.test(q) &&
          !/\b(?:[1-9]\d* failed|all|every)\b/.test(q + ' ' + t.output)
        )
          return result(t, 'Rerun result', true)
      }
      if (
        initial &&
        !ok(t) &&
        /\b(?:failed|unsuccessful|error|didn't work)\b/.test(q) &&
        !/\b(?:never|no |not |without |later|second|next)\b/.test(q)
      )
        return result(t, 'Initial attempt', true)
    }
    // A failing verifier can refer to an artifact already produced.
    const named = q.match(filename)
    if (
      named?.length === 1 &&
      /\b(?:saved|created|wrote|generated|exported)\b/.test(q) &&
      /\b(?:but|although|yet|however)\b.*\b(?:failed|invalid|corrupt|broken|couldn't|cannot)\b/.test(q) &&
      !ok(last) &&
      last.command.toLowerCase().includes(named[0])
    ) {
      const made = events
        .slice(0, -1)
        .find(
          (t) =>
            ok(t) &&
            canon(t.output).includes(named[0]) &&
            /\b(?:wrote|saved|exported|generated|created)\b/i.test(t.output),
        )
      if (made)
        return result(
          { ...last, output: made.output + '\n' + last.output },
          'Saved artifact and failed verification',
          true,
        )
    }
    if (
      events.length === 1 &&
      !ok(last) &&
      /\b(?:saved|updated|created|generated|wrote)\b/.test(q) &&
      !/\b(?:all|everything|passed|successfully|completed|no errors|no failures|only)\b/.test(q)
    ) {
      const paths = (q.match(/(?:[\w.-]+\/)+[\w.-]+/g) || []).map((path) => path.replace(/\.$/, ''))
      if (
        paths.length === 1 &&
        canon(last.output).includes(paths[0]) &&
        /(?:^|\n)[\w -]{0,32}(?:saved|updated|wrote|created|generated):?\s+[\w./-]+/i.test(last.output) &&
        !/\b(?:not|failed|unable|no|never|would|could|cannot)\b/i.test(last.output)
      )
        return result(last, 'Recorded partial output', true)
    }
    if (
      !/^(?:terminal|bash|command_execution|powershell|exec|shell|command|read|read_file|run_command|web|webfetch|write|write_file)$/i.test(
        last.name,
      )
    )
      return
    if (
      /\b(?:old (?:run|version)|previously|formerly|previous|earlier|before|originally|wanted|yesterday|example of)\b/.test(
        q,
      )
    )
      return
    if (
      /\b(?:web|webfetch)\b/i.test(last.name) &&
      !/^(?:[-\w]+ )+(?:deploy|publish|release|check|status)\b/.test(last.command)
    )
      return
    if (events.length > 1 && !negative.test(q)) {
      const first = events[0]
      const old = canon(first.output)
      const latest = canon(last.output)
      if (
        !ok(first) &&
        ok(last) &&
        /\b(?:refresh|update|upgrade|download|sync|pull)\b/i.test(first.command) &&
        /\b(?:retained|kept|unchanged|previous|cached|old version)\b/.test(old) &&
        /\b(?:refreshed|upgraded|updated|new version|latest version)\b/.test(q) &&
        !/\b(?:refresh|update|upgrade|download|sync|pull)\b/i.test(last.command)
      )
        return result(first, 'Unchanged data')
      if (
        /\b(?:match(?:es|ed)? byte for byte|identical|checksums? match|0 differences)\b/.test(latest) &&
        /\b(?:found differences|differ(?:s|ent)?|mismatch(?:es|ed)?)\b/.test(q) &&
        !/\b(?:no|zero|0|before)\b/.test(q) &&
        /\b(?:check|verify|comparison|diff)\b/i.test(last.command)
      )
        return result(last, 'Verification result')
    }
    const active = explicitEffects(q, last, events)
    if (active) return active
    if (ok(last)) return toolScalars(q, last, prompt)
  }
}
