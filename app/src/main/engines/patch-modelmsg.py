p = 'llm.ts'
s = open(p, encoding='utf-8').read()
old = "      if (!fs.existsSync(this.model)) throw new Error(`model missing: ${this.model}`)"
new = """      if (!fs.existsSync(this.model)) {
        throw new Error(
          'The offline brain is not installed. Download one in Settings → Local models, or switch to a cloud engine.'
        )
      }"""
assert old in s
s = s.replace(old, new, 1)
open(p, 'w', encoding='utf-8').write(s)
print('missing-model message is user-facing now')
