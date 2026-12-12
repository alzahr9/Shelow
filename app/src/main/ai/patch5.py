p = 'live.ts'
s = open(p, encoding='utf-8').read()
old = """  const oneLine = cleaned.replace(/\\s*\\n\\s*/g, ' ').replace(/\\s{2,}/g, ' ').trim()
  return maxWords > 0 ? clampWords(oneLine, maxWords) : oneLine"""
new = """  const oneLine = cleaned.replace(/\\s*\\n\\s*/g, ' ').replace(/\\s{2,}/g, ' ').trim()
  if (maxWords === 0) return oneLine
  const spoken = clampWords(oneLine, maxWords)
  // A provider can end a stream mid-word (rate limit, dropped socket). Better a
  // shorter sentence than a half one read out loud.
  if (!/[.!?]["'\u201d]?$/.test(spoken)) {
    const lastStop = Math.max(spoken.lastIndexOf('. '), spoken.lastIndexOf('! '), spoken.lastIndexOf('? '))
    if (lastStop > 0) return spoken.slice(0, lastStop + 1)
  }
  return spoken"""
assert old in s
s = s.replace(old, new, 1)
open(p, 'w', encoding='utf-8').write(s)
print('patched truncated-tail guard')
