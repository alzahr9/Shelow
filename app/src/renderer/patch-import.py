p = 'main.ts'
s = open(p, encoding='utf-8').read()
old = "import { render } from 'preact'"
new = "import { render } from 'preact'\nimport type { AppSettings } from '@shared/types'"
assert old in s
s = s.replace(old, new, 1)
open(p, 'w', encoding='utf-8').write(s)
print('type import added')
