import re
p = 'llm.ts'
s = open(p, encoding='utf-8').read()

s = s.replace("""  let buffer = ''
  let text = ''
""", """  let buffer = ''
  let text = ''
  let finish: string | null = null
""", 1)

s = s.replace("""        const delta = parsed.choices?.[0]?.delta?.content
        if (delta) {
          text += delta
          onToken?.(delta)
        }""", """        const choice = parsed.choices?.[0]
        if (choice?.finish_reason) finish = choice.finish_reason
        const delta = choice?.delta?.content
        if (delta) {
          text += delta
          onToken?.(delta)
        }""", 1)

s = s.replace("""  return text
}

/** llama.cpp server running the local GGUF model. */""", """  return { text, finish }
}

/** llama.cpp server running the local GGUF model. */""", 1)
open(p, 'w', encoding='utf-8').write(s)
print('patched streamChat')
