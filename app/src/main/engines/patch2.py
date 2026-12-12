p = 'llm.ts'
s = open(p, encoding='utf-8').read()

old = """      try {
        const text = await streamChat(
          `${this.options.baseUrl.replace(/\\/+$/, '')}/chat/completions`,
          { authorization: `Bearer ${this.options.apiKey}` },
          {
            model,
            messages,
            stream: true,
            temperature: options.temperature ?? 0.2,
            max_tokens: options.maxTokens ?? 1200
          },
          options,
          onToken
        )
"""
new = """      try {
        // Gemini's OpenAI shim counts its thinking pass against max_tokens, so a
        // tight cap (200 for a short live answer) comes back as finish=length
        // after three or four words. Give it headroom; the prompt still keeps
        // the answer to a few sentences.
        const requested = options.maxTokens ?? 1200
        const cap = GEMINI_HOST.test(this.options.baseUrl) ? Math.max(requested, 2048) : requested
        const { text, finish } = await streamChat(
          `${this.options.baseUrl.replace(/\\/+$/, '')}/chat/completions`,
          { authorization: `Bearer ${this.options.apiKey}` },
          {
            model,
            messages,
            stream: true,
            temperature: options.temperature ?? 0.2,
            max_tokens: cap
          },
          options,
          onToken
        )
        if (finish === 'length' && text.trim().length < 60) {
          console.warn(`[llm] '${model}' stopped on the token cap after ${text.length} chars (cap ${cap})`)
        }
"""
assert old in s, 'call site not found'
s = s.replace(old, new, 1)

marker = "/** Streams an OpenAI-compatible /chat/completions response, returning the full text. */"
assert marker in s
s = s.replace(marker, "const GEMINI_HOST = /generativelanguage\\.googleapis\\.com/\n\n" + marker, 1)
open(p, 'w', encoding='utf-8').write(s)
print('patched RemoteLlm')
