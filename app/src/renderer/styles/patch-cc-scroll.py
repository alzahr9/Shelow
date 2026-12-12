p = 'app.css'
s = open(p, encoding='utf-8').read()
anchor = """.cc__answer.is-busy {"""
add = """.cc__answer::-webkit-scrollbar {
  width: 6px;
}
.cc__answer::-webkit-scrollbar-thumb {
  background: rgba(201, 154, 114, 0.32);
  border-radius: 3px;
}
.cc__answer::-webkit-scrollbar-track {
  background: transparent;
}

.cc__answer.is-busy {"""
assert anchor in s
s = s.replace(anchor, add, 1)
open(p, 'w', encoding='utf-8').write(s)
print('scrollbar styled')
