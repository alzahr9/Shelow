p = 'captions.ts'
s = open(p, encoding='utf-8').read()

a = "  const [answer, setAnswer] = useState<{ question: string; text: string; busy: boolean } | null>(null)"
b = "  const [answer, setAnswer] = useState<{ question: string; text: string; busy: boolean } | null>(null)\n  const [answerOn, setAnswerOn] = useState(readAnswerOn)"
assert a in s
s = s.replace(a, b, 1)

# a fresh answer always brings the card back: the toggle is a "moved out of the way" switch, not a mute
a2 = """      if (event.type === 'live-start') {
        setAnswer({ question: event.question, text: '', busy: true })"""
b2 = """      if (event.type === 'live-start') {
        setAnswer({ question: event.question, text: '', busy: true })
        setAnswerOn(true)
        localStorage.setItem('shelow.captions.answer', 'on')"""
assert a2 in s
s = s.replace(a2, b2, 1)

# chrome button, next to the lightning one
a3 = """      <button class="cc__btn cc__btn--accent" title="Answer the last question" onClick=${() => void api.liveAsk?.()}>
        ⚡
      </button>"""
b3 = """      <button class="cc__btn cc__btn--accent" title="Answer the last question" onClick=${() => void api.liveAsk?.()}>
        ⚡
      </button>
      <button
        class=${'cc__btn' + (answerOn ? ' cc__btn--on' : '')}
        title=${answerOn ? 'Hide the answer card' : 'Show the answer card'}
        onClick=${() => toggleAnswer()}
      >
        ${answerOn ? '▾' : '▴'}
      </button>"""
assert a3 in s
s = s.replace(a3, b3, 1)

# only render the card when the switch is on
a4 = """    ${answer
      ? html`<div class=${'cc__answer' + (answer.busy ? ' is-busy' : '')}>"""
b4 = """    ${answer && answerOn
      ? html`<div class=${'cc__answer' + (answer.busy ? ' is-busy' : '')}>"""
assert a4 in s
s = s.replace(a4, b4, 1)

# the handler, next to bump()
a5 = """  const bump = (direction: -1 | 1) => {"""
b5 = """  const toggleAnswer = () => {
    setAnswerOn((current) => {
      const next = !current
      localStorage.setItem('shelow.captions.answer', next ? 'on' : 'off')
      return next
    })
  }

  const bump = (direction: -1 | 1) => {"""
assert a5 in s
s = s.replace(a5, b5, 1)

open(p, 'w', encoding='utf-8').write(s)
print('captions toggle added')
