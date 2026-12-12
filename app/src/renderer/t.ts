import { store } from './state/store'
import { normaliseLang, translate } from './i18n'

/**
 * Translates one interface string for the language currently in the store.
 * Components call this during render, so a settings change repaints them.
 */
export function t(text: string, vars?: Record<string, string | number>): string {
  return translate(normaliseLang(store.get().settings.uiLanguage), text, vars)
}
