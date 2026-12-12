p = 'app.css'
s = open(p, encoding='utf-8').read()
old = """.cc__answer {
  margin: 2px 8px 0;
  padding: 10px 12px;
  border-radius: 10px;
  background: rgba(20, 18, 16, 0.82);
  border: 1px solid rgba(201, 154, 114, 0.35);
  backdrop-filter: blur(6px);
}"""
new = """.cc__answer {
  margin: 2px 8px 0;
  padding: 10px 12px;
  border-radius: 10px;
  background: rgba(20, 18, 16, 0.82);
  border: 1px solid rgba(201, 154, 114, 0.35);
  backdrop-filter: blur(6px);
  /* Never eat the whole widget: the transcript below stays readable. */
  max-height: 58%;
  overflow-y: auto;
  scrollbar-width: thin;
}"""
assert old in s
s = s.replace(old, new, 1)
open(p, 'w', encoding='utf-8').write(s)
print('answer card height capped')
