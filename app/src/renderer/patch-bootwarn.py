p = 'main.ts'
s = open(p, encoding='utf-8').read()
old = """  try {
    const settings = await api?.getSettings?.()
    if (settings) {
      store.set({ settings })
      applyTheme(settings.theme)
    }
  } catch {
    /* defaults are fine */
  }
}"""
new = """  try {
    const settings = await api?.getSettings?.()
    if (settings) {
      store.set({ settings })
      applyTheme(settings.theme)
      warnIfBrainMissing(settings)
    }
  } catch {
    /* defaults are fine */
  }
}

/**
 * A slim install ships without the language model. Say so once on first run
 * instead of letting the first summary fail with a spawn error.
 */
function warnIfBrainMissing(settings: AppSettings): void {
  if (settings.engines?.llm?.engine !== 'local-llama') return
  void api
    ?.listModels?.()
    .then((models) => {
      const entry = models?.find((model) => model.id === settings.engines.llm.model)
      if (entry && !entry.present) {
        toast(
          'No offline brain installed — download one in Settings → Local models, or connect a cloud key',
          'info',
          9000
        )
      }
    })
    .catch(() => undefined)
}"""
assert old in s
s = s.replace(old, new, 1)
open(p, 'w', encoding='utf-8').write(s)
print('boot warning added')
