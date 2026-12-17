import { html } from './htm'

export type IconName =
  | 'note'
  | 'notepaper'
  | 'chat'
  | 'recipe'
  | 'settings'
  | 'search'
  | 'plus'
  | 'mic'
  | 'mic-off'
  | 'close'
  | 'minimize'
  | 'maximize'
  | 'restore'
  | 'trash'
  | 'sparkle'
  | 'calendar'
  | 'check'
  | 'chevron-right'
  | 'dots'
  | 'play'
  | 'send'
  | 'copy'
  | 'stop'
  | 'folder'
  | 'users'
  | 'download'
  | 'captions'
  | 'globe'
  | 'key'
  | 'cpu'
  | 'cloud'
  | 'bolt'
  | 'heart'

const paths: Record<IconName, string> = {
  notepaper: 'M6 3h9l5 5v13H6zM15 3v5h5M9 13h6M9 17h6',
  note: 'M7 3h7l5 5v13a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1Zm7 0v5h5',
  chat: 'M21 11.5a8.4 8.4 0 0 1-8.5 8.5 8.9 8.9 0 0 1-3.8-.85L4 21l1.5-4.2A8.4 8.4 0 0 1 3.5 11.5 8.4 8.4 0 0 1 12 3a8.4 8.4 0 0 1 9 8.5Z',
  recipe: 'M12 3v3m0 12v3M3 12h3m12 0h3M6 6l2 2m8 8 2 2m0-12-2 2M8 16l-2 2M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6Z',
  settings:
    'M12 15.2a3.2 3.2 0 1 0 0-6.4 3.2 3.2 0 0 0 0 6.4Zm8.4-3.2c0 .5 0 1-.1 1.4l2 1.5-1.9 3.3-2.4-1a7.9 7.9 0 0 1-2.4 1.4l-.4 2.6h-3.8l-.4-2.6a7.9 7.9 0 0 1-2.4-1.4l-2.4 1L2 15l2-1.5a8.6 8.6 0 0 1 0-2.8L2 9.2l1.9-3.3 2.4 1a7.9 7.9 0 0 1 2.4-1.4l.4-2.6h3.8l.4 2.6a7.9 7.9 0 0 1 2.4 1.4l2.4-1L20.4 9l-2 1.5c.1.4.1.9.1 1.5Z',
  search: 'M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14Zm5.2-1.8L21 21',
  plus: 'M12 5v14M5 12h14',
  mic: 'M12 3a3 3 0 0 1 3 3v5a3 3 0 0 1-6 0V6a3 3 0 0 1 3-3Zm-6 8a6 6 0 0 0 12 0M12 17v4M8 21h8',
  'mic-off': 'M3 3l18 18M15 9V6a3 3 0 0 0-5.6-1.5M9 9v2a3 3 0 0 0 4.5 2.6M6 11a6 6 0 0 0 9.3 5.1M12 17v4M8 21h8',
  close: 'M6 6l12 12M18 6 6 18',
  minimize: 'M5 12h14',
  maximize: 'M5 5h14v14H5z',
  restore: 'M8 8V5h11v11h-3M5 8h11v11H5z',
  trash: 'M4 7h16M9 7V5h6v2m-8 0 1 13h8l1-13M10 11v6M14 11v6',
  sparkle: 'M12 3l1.8 4.7L18.5 9.5l-4.7 1.8L12 16l-1.8-4.7L5.5 9.5l4.7-1.8L12 3Zm6.5 9.5l.9 2.3 2.3.9-2.3.9-.9 2.3-.9-2.3-2.3-.9 2.3-.9.9-2.3Z',
  calendar: 'M4 6h16v14H4zM4 10h16M8 3v4M16 3v4',
  check: 'M4 12.5 9 17.5 20 6.5',
  'chevron-right': 'M9 6l6 6-6 6',
  dots: 'M6 12h.01M12 12h.01M18 12h.01',
  play: 'M8 5l11 7-11 7V5Z',
  send: 'M4 12l16-8-6 8 6 8-16-8Z',
  copy: 'M9 9h10v12H9zM5 15V3h10',
  stop: 'M6 6h12v12H6z',
  folder: 'M3 7a1 1 0 0 1 1-1h5l2 2h8a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V7Z',
  users:
    'M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7Zm7 0a3 3 0 1 0 0-6 3 3 0 0 0 0 6ZM3 20a6 6 0 0 1 12 0M15 14.5a5.5 5.5 0 0 1 6 5.5',
  download: 'M12 3v12m0 0 4-4m-4 4-4-4M4 21h16',
  captions: 'M3 5h18v13H3zM6 21l3-3M18 21l-3-3M7 11h4M13 11h4',
  globe: 'M12 3a9 9 0 1 0 0 18a9 9 0 0 0 0-18M3 12h18M12 3c2.5 2.6 3.8 5.7 3.8 9s-1.3 6.4-3.8 9c-2.5-2.6-3.8-5.7-3.8-9S9.5 5.6 12 3',
  key: 'M14 10a4 4 0 1 1-3.5-3.97L21 3v3l-2 2h-2v2h-2M7 14l3 3',
  cpu: 'M7 7h10v10H7zM4 9v6M20 9v6M9 4h6M9 20h6M9 9h6v6H9z',
  cloud: 'M7 18a4 4 0 0 1 0-8 5.5 5.5 0 0 1 10.5 1.5A3.5 3.5 0 0 1 17 18H7Z',
  bolt: 'M13 2 4.5 13.5H11l-1 8.5 8.5-11.5H12l1-8.5Z',
  heart: 'M12 20.5s-7.5-4.4-7.5-10.2a4.3 4.3 0 0 1 7.5-2.8 4.3 4.3 0 0 1 7.5 2.8c0 5.8-7.5 10.2-7.5 10.2Z'
}

export interface IconProps {
  name: IconName
  size?: number
  class?: string
  strokeWidth?: number
}

export function Icon({ name, size = 18, class: cls, strokeWidth = 1.6 }: IconProps) {
  return html`<svg
    class=${cls ?? ''}
    width=${size}
    height=${size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    stroke-width=${strokeWidth}
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
  >
    <path d=${paths[name]} />
  </svg>`
}



