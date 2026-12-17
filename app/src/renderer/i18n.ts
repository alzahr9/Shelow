/**
 * Interface strings. The keys are the English text itself, so a missing key
 * simply falls back to English and a half-translated screen still reads
 * correctly instead of showing `settings.nav.transcription`.
 *
 * Spanish and Portuguese cover every screen. French, German and Italian cover
 * the navigation, the Live view and the settings headings, which is the part a
 * first-time user meets before they switch back.
 */
export type Lang = 'en' | 'es' | 'pt' | 'fr' | 'de' | 'it'

export interface LanguageOption {
  id: Lang
  /** Shown in the picker, in the language itself. */
  label: string
  /** "English" in English, for the settings hint. */
  english: string
}

export const LANGUAGES: LanguageOption[] = [
  { id: 'en', label: 'English', english: 'English' },
  { id: 'es', label: 'Español', english: 'Spanish' },
  { id: 'pt', label: 'Português', english: 'Portuguese' },
  { id: 'fr', label: 'Français', english: 'French' },
  { id: 'de', label: 'Deutsch', english: 'German' },
  { id: 'it', label: 'Italiano', english: 'Italian' }
]

type Dict = Record<string, string>

const es: Dict = {
  Live: 'En vivo',
  Notes: 'Notas',
  Notepad: 'Bloc',
  Chat: 'Chat',
  Recipes: 'Recetas',
  Settings: 'Ajustes',
  Recording: 'Grabando',
  Minimize: 'Minimizar',
  Maximize: 'Maximizar',
  Restore: 'Restaurar',
  Close: 'Cerrar',
  'Live copilot': 'Copiloto en vivo',
  Start: 'Iniciar',
  Stop: 'Detener',
  'Starting…': 'Iniciando…',
  'Answer now': 'Responder ya',
  Overlay: 'Superposición',
  You: 'Tú',
  Them: 'Ellos',
  Question: 'Pregunta',
  'Say this': 'Di esto',
  Answer: 'Responder',
  'Ask anything — Shelow answers from this meeting': 'Pregunta lo que sea: Shelow responde con esta reunión',
  'Earlier answers': 'Respuestas anteriores',
  Transcript: 'Transcripción',
  '{n} lines': '{n} líneas',
  'writing…': 'escribiendo…',
  'Thinking…': 'Pensando…',
  cancel: 'cancelar',
  clear: 'borrar',
  'auto mode · answers trigger themselves': 'modo automático · las respuestas se activan solas',
  'manual mode · press {hotkey} or Answer now': 'modo manual · pulsa {hotkey} o Responder ya',
  'Nothing asked yet.': 'Aún no se ha preguntado nada.',
  'Waiting for the first good question…': 'Esperando la primera pregunta clara…',
  'Answers appear here, written to be spoken, not read.':
    'Las respuestas aparecen aquí, escritas para decirlas en voz alta.',
  'Your microphone': 'Tu micrófono',
  'System audio — the other side': 'Audio del sistema: la otra persona',
  'Listening to both sides. An answer appears the moment a question lands.':
    'Escuchando a ambos lados. La respuesta aparece en cuanto llega una pregunta.',
  'Start a session and Shelow drafts your answers while the other person is still talking.':
    'Inicia una sesión y Shelow redacta tus respuestas mientras la otra persona sigue hablando.',
  'Live answers are off.': 'Las respuestas en vivo están desactivadas.',
  'Turn them on in Settings → Live copilot': 'Actívalas en Ajustes → Copiloto en vivo',
  'Show the floating overlay': 'Mostrar la ventana flotante',
  'Answers are kept with the meeting, so you can review what you said afterwards.':
    'Las respuestas se guardan con la reunión para que puedas revisarlas después.',
  'Speech appears here as it is recognised — about a second behind.':
    'El habla aparece aquí según se reconoce, con un segundo de retraso.',
  Appearance: 'Apariencia',
  Transcription: 'Transcripción',
  'Notes and summaries': 'Notas y resúmenes',
  'Caption widget': 'Widget de subtítulos',
  'Audio capture': 'Captura de audio',
  'Local models': 'Modelos locales',
  Shortcuts: 'Atajos',
  'Files and storage': 'Archivos y almacenamiento',
  Language: 'Idioma',
  Theme: 'Tema',
  Black: 'Negro',
  Wolf: 'Lobo',
  Dusk: 'Ocaso',
  Slate: 'Pizarra',
  Sand: 'Arena',
  System: 'Sistema',
  'Search notes': 'Buscar notas',
  'No notes yet.': 'Aún no hay notas.',
  'Record a meeting or write a note to get started.': 'Graba una reunión o escribe una nota para empezar.',
  'Your meeting notes live here': 'Tus notas de reunión viven aquí',
  'Record meeting': 'Grabar reunión',
  'Loading transcript…': 'Cargando transcripción…',
  'No transcript captured for this note yet.': 'Aún no hay transcripción para esta nota.',
  'Interface language': 'Idioma de la interfaz',
  'Changes the app and the caption widget. The language spoken in meetings is set under Transcription.':
    'Cambia la app y el widget de subtítulos. El idioma que se habla en las reuniones se ajusta en Transcripción.',
  'Pick the palette for the app and the caption widget. Black is the default.':
    'Elige la paleta de la app y del widget de subtítulos. Negro es la opción por defecto.',
  'Spanish and Portuguese are complete; French, German and Italian cover the main screens.':
    'El español y el portugués están completos; el francés, el alemán y el italiano cubren las pantallas principales.',
  'Answer the last question': 'Responder a la última pregunta',
  'Hide the answer card': 'Ocultar la tarjeta de respuesta',
  'Show the answer card': 'Mostrar la tarjeta de respuesta',
  'Smaller text': 'Texto más pequeño',
  'Larger text': 'Texto más grande',
  'Caption settings': 'Ajustes de subtítulos',
  'Hide captions': 'Ocultar subtítulos',
  Size: 'Tamaño',
  'Transparency — {n}% opaque': 'Transparencia — {n}% opaco',
  'Always on top': 'Siempre visible',
  'Press keys…': 'Pulsa las teclas…',
  Shortcut: 'Atajo',
  'Drag to resize': 'Arrastra para cambiar el tamaño',
  'Listening… the first lines appear as soon as someone speaks.':
    'Escuchando… las primeras líneas aparecen en cuanto alguien habla.',
  'Not recording. Start a meeting in Shelow to see live captions here.':
    'No se está grabando. Inicia una reunión en Shelow para ver los subtítulos en vivo aquí.'
}

const pt: Dict = {
  Live: 'Ao vivo',
  Notes: 'Notas',
  Notepad: 'Bloco',
  Chat: 'Chat',
  Recipes: 'Receitas',
  Settings: 'Configurações',
  Recording: 'Gravando',
  Minimize: 'Minimizar',
  Maximize: 'Maximizar',
  Restore: 'Restaurar',
  Close: 'Fechar',
  'Live copilot': 'Copiloto ao vivo',
  Start: 'Iniciar',
  Stop: 'Parar',
  'Starting…': 'Iniciando…',
  'Answer now': 'Responder agora',
  Overlay: 'Sobreposição',
  You: 'Você',
  Them: 'Eles',
  Question: 'Pergunta',
  'Say this': 'Diga isto',
  Answer: 'Responder',
  'Ask anything — Shelow answers from this meeting': 'Pergunte qualquer coisa — o Shelow responde com esta reunião',
  'Earlier answers': 'Respostas anteriores',
  Transcript: 'Transcrição',
  '{n} lines': '{n} linhas',
  'writing…': 'escrevendo…',
  'Thinking…': 'Pensando…',
  cancel: 'cancelar',
  clear: 'limpar',
  'auto mode · answers trigger themselves': 'modo automático · as respostas disparam sozinhas',
  'manual mode · press {hotkey} or Answer now': 'modo manual · pressione {hotkey} ou Responder agora',
  'Nothing asked yet.': 'Nada foi perguntado ainda.',
  'Waiting for the first good question…': 'Aguardando a primeira pergunta clara…',
  'Answers appear here, written to be spoken, not read.':
    'As respostas aparecem aqui, escritas para falar em voz alta.',
  'Your microphone': 'Seu microfone',
  'System audio — the other side': 'Áudio do sistema — o outro lado',
  'Listening to both sides. An answer appears the moment a question lands.':
    'Ouvindo os dois lados. A resposta aparece no momento em que surge uma pergunta.',
  'Start a session and Shelow drafts your answers while the other person is still talking.':
    'Inicie uma sessão e o Shelow escreve suas respostas enquanto a outra pessoa ainda fala.',
  'Live answers are off.': 'As respostas ao vivo estão desativadas.',
  'Turn them on in Settings → Live copilot': 'Ative em Configurações → Copiloto ao vivo',
  'Show the floating overlay': 'Mostrar a janela flutuante',
  'Answers are kept with the meeting, so you can review what you said afterwards.':
    'As respostas ficam salvas com a reunião para você revisar depois.',
  'Speech appears here as it is recognised — about a second behind.':
    'A fala aparece aqui conforme é reconhecida, cerca de um segundo atrás.',
  Appearance: 'Aparência',
  Transcription: 'Transcrição',
  'Notes and summaries': 'Notas e resumos',
  'Caption widget': 'Widget de legendas',
  'Audio capture': 'Captura de áudio',
  'Local models': 'Modelos locais',
  Shortcuts: 'Atalhos',
  'Files and storage': 'Arquivos e armazenamento',
  Language: 'Idioma',
  Theme: 'Tema',
  Black: 'Preto',
  Wolf: 'Lobo',
  Dusk: 'Crepúsculo',
  Slate: 'Ardósia',
  Sand: 'Areia',
  System: 'Sistema',
  'Search notes': 'Buscar notas',
  'No notes yet.': 'Nenhuma nota ainda.',
  'Record a meeting or write a note to get started.': 'Grave uma reunião ou escreva uma nota para começar.',
  'Your meeting notes live here': 'Suas notas de reunião ficam aqui',
  'Record meeting': 'Gravar reunião',
  'Loading transcript…': 'Carregando transcrição…',
  'No transcript captured for this note yet.': 'Ainda não há transcrição para esta nota.',
  'Interface language': 'Idioma da interface',
  'Changes the app and the caption widget. The language spoken in meetings is set under Transcription.':
    'Muda o app e o widget de legendas. O idioma falado nas reuniões fica em Transcrição.',
  'Pick the palette for the app and the caption widget. Black is the default.':
    'Escolha a paleta do app e do widget de legendas. Preto é o padrão.',
  'Spanish and Portuguese are complete; French, German and Italian cover the main screens.':
    'Espanhol e português estão completos; francês, alemão e italiano cobrem as telas principais.',
  'Answer the last question': 'Responder à última pergunta',
  'Hide the answer card': 'Ocultar o cartão de resposta',
  'Show the answer card': 'Mostrar o cartão de resposta',
  'Smaller text': 'Texto menor',
  'Larger text': 'Texto maior',
  'Caption settings': 'Ajustes das legendas',
  'Hide captions': 'Ocultar legendas',
  Size: 'Tamanho',
  'Transparency — {n}% opaque': 'Transparência — {n}% opaco',
  'Always on top': 'Sempre visível',
  'Press keys…': 'Pressione as teclas…',
  Shortcut: 'Atalho',
  'Drag to resize': 'Arraste para redimensionar',
  'Listening… the first lines appear as soon as someone speaks.':
    'Ouvindo… as primeiras linhas aparecem assim que alguém fala.',
  'Not recording. Start a meeting in Shelow to see live captions here.':
    'Não está gravando. Inicie uma reunião no Shelow para ver as legendas ao vivo aqui.'
}

const fr: Dict = {
  Live: 'Direct',
  Notes: 'Notes',
  Notepad: 'Bloc-notes',
  Chat: 'Chat',
  Recipes: 'Recettes',
  Settings: 'Réglages',
  Recording: 'Enregistrement',
  'Live copilot': 'Copilote en direct',
  Start: 'Démarrer',
  Stop: 'Arrêter',
  'Answer now': 'Répondre',
  Overlay: 'Superposition',
  You: 'Vous',
  Them: 'Eux',
  Question: 'Question',
  'Say this': 'Dites ceci',
  Answer: 'Répondre',
  Transcript: 'Transcription',
  Appearance: 'Apparence',
  Transcription: 'Transcription',
  'Notes and summaries': 'Notes et résumés',
  'Caption widget': 'Widget de sous-titres',
  'Audio capture': 'Capture audio',
  'Local models': 'Modèles locaux',
  Shortcuts: 'Raccourcis',
  'Files and storage': 'Fichiers et stockage',
  Language: 'Langue',
  Theme: 'Thème',
  Black: 'Noir',
  Wolf: 'Loup',
  Dusk: 'Crépuscule',
  Slate: 'Ardoise',
  Sand: 'Sable',
  System: 'Système',
  'Search notes': 'Rechercher',
  'Record meeting': 'Enregistrer une réunion'
}

const de: Dict = {
  Live: 'Live',
  Notes: 'Notizen',
  Notepad: 'Notizblock',
  Chat: 'Chat',
  Recipes: 'Vorlagen',
  Settings: 'Einstellungen',
  Recording: 'Aufnahme',
  'Live copilot': 'Live-Copilot',
  Start: 'Starten',
  Stop: 'Stoppen',
  'Answer now': 'Jetzt antworten',
  Overlay: 'Overlay',
  You: 'Sie',
  Them: 'Die anderen',
  Question: 'Frage',
  'Say this': 'Sagen Sie das',
  Answer: 'Antworten',
  Transcript: 'Transkript',
  Appearance: 'Darstellung',
  Transcription: 'Transkription',
  'Notes and summaries': 'Notizen und Zusammenfassungen',
  'Caption widget': 'Untertitel-Widget',
  'Audio capture': 'Audioaufnahme',
  'Local models': 'Lokale Modelle',
  Shortcuts: 'Tastenkürzel',
  'Files and storage': 'Dateien und Speicher',
  Language: 'Sprache',
  Theme: 'Design',
  Black: 'Schwarz',
  Wolf: 'Wolf',
  Dusk: 'Dämmerung',
  Slate: 'Schiefer',
  Sand: 'Sand',
  System: 'System',
  'Search notes': 'Notizen suchen',
  'Record meeting': 'Meeting aufnehmen'
}

const it: Dict = {
  Live: 'In diretta',
  Notes: 'Note',
  Notepad: 'Blocco',
  Chat: 'Chat',
  Recipes: 'Ricette',
  Settings: 'Impostazioni',
  Recording: 'Registrazione',
  'Live copilot': 'Copilota live',
  Start: 'Avvia',
  Stop: 'Ferma',
  'Answer now': 'Rispondi ora',
  Overlay: 'Sovrapposizione',
  You: 'Tu',
  Them: 'Loro',
  Question: 'Domanda',
  'Say this': 'Di questo',
  Answer: 'Rispondi',
  Transcript: 'Trascrizione',
  Appearance: 'Aspetto',
  Transcription: 'Trascrizione',
  'Notes and summaries': 'Note e riassunti',
  'Caption widget': 'Widget sottotitoli',
  'Audio capture': 'Cattura audio',
  'Local models': 'Modelli locali',
  Shortcuts: 'Scorciatoie',
  'Files and storage': 'File e archiviazione',
  Language: 'Lingua',
  Theme: 'Tema',
  Black: 'Nero',
  Wolf: 'Lupo',
  Dusk: 'Crepuscolo',
  Slate: 'Ardesia',
  Sand: 'Sabbia',
  System: 'Sistema',
  'Search notes': 'Cerca note',
  'Record meeting': 'Registra riunione'
}

const DICTS: Record<Lang, Dict> = { en: {}, es, pt, fr, de, it }

export function isLang(value: unknown): value is Lang {
  return typeof value === 'string' && value in DICTS
}

/** Normalises a stored value; unknown or empty falls back to English. */
export function normaliseLang(value: unknown): Lang {
  if (isLang(value)) return value
  if (typeof value === 'string') {
    const base = value.toLowerCase().split(/[-_]/)[0]
    if (isLang(base)) return base
  }
  return 'en'
}

/**
 * Looks up one string. Missing keys and English both return the input, so the
 * caller never has to check whether a screen is translated yet.
 */
export function translate(lang: Lang, text: string, vars?: Record<string, string | number>): string {
  const table = DICTS[lang] ?? DICTS.en
  let out = table[text] ?? text
  if (vars) {
    for (const [key, value] of Object.entries(vars)) {
      out = out.split(`{${key}}`).join(String(value))
    }
  }
  return out
}

/** True when this language has a table of its own (used by the settings hint). */
export function translated(lang: Lang): boolean {
  return lang !== 'en' && Object.keys(DICTS[lang] ?? {}).length > 0
}

/** Applies the language to the document so spellcheck and screen readers follow. */
export function applyLanguage(lang: Lang): void {
  document.documentElement.lang = lang
  document.documentElement.dataset.lang = lang
}
