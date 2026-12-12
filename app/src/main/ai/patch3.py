p = 'live.ts'
s = open(p, encoding='utf-8').read()

old_tidy = """export function tidyAnswer(raw: string): string {
  return raw
    .replace(/^\\s*["'\u201c\u201d]+|["'\u201c\u201d]+\\s*$/g, '')
    .replace(/\\*\\*(.+?)\\*\\*/g, '$1')
    .replace(/^\\s*[-*\u2022]\\s+/gm, '')
    .replace(/^\\s*#+\\s*/gm, '')
    .replace(/\\n{2,}/g, '\\n')
    .trim()
}"""
assert old_tidy in s, 'tidyAnswer not found'

new_tidy = """/** Keeps whole sentences while they fit the budget, so a long reply still reads well. */
function clampWords(text: string, maxWords: number): string {
  const words = text.split(/\\s+/).filter(Boolean)
  if (words.length <= maxWords) return text
  const sentences = text.match(/[^.!?]+[.!?]+["'\u201d]?/g) ?? []
  let out = ''
  for (const sentence of sentences) {
    const next = (out ? `${out} ` : '') + sentence.trim()
    if (next.split(/\\s+/).filter(Boolean).length > maxWords) break
    out = next
  }
  if (out) return out
  return `${words.slice(0, maxWords).join(' ')}\u2026`
}

export function tidyAnswer(raw: string, maxWords = 0): string {
  const cleaned = raw
    .replace(/^\\s*["'\u201c\u201d]+|["'\u201c\u201d]+\\s*$/g, '')
    .replace(/\\*\\*(.+?)\\*\\*/g, '$1')
    .replace(/^\\s*[-*\u2022]\\s+/gm, '')
    .replace(/^\\s*#+\\s*/gm, '')
    .replace(/\\n{2,}/g, '\\n')
    .trim()
  // A spoken answer is one paragraph: join the model's line breaks, then trim.
  const oneLine = cleaned.replace(/\\s*\\n\\s*/g, ' ').replace(/\\s{2,}/g, ' ').trim()
  return maxWords > 0 ? clampWords(oneLine, maxWords) : oneLine
}"""
s = s.replace(old_tidy, new_tidy, 1)

old_use = "      const cleaned = tidyAnswer(reply)"
new_use = "      const budget = live.answerStyle === 'normal' ? 110 : 65\n      const cleaned = tidyAnswer(reply, budget)"
assert old_use in s, 'call site not found'
s = s.replace(old_use, new_use, 1)
open(p, 'w', encoding='utf-8').write(s)
print('patched tidyAnswer + budget')
