/** Central terminal palette. Kept as plain hex strings so OpenTUI can parse them directly. */
export interface Theme {
  bg: string
  bgAlt: string
  panel: string
  panelAlt: string
  border: string
  borderFocus: string
  text: string
  textStrong: string
  muted: string
  dim: string
  accent: string
  accentAlt: string
  green: string
  yellow: string
  red: string
  magenta: string
  cyan: string
  userBg: string
  assistantBg: string
  toolBg: string
  selectedBg: string
  selectedText: string
  codeBg: string
}

export const darkTheme: Theme = {
  bg: '#0b0d12',
  bgAlt: '#0e1118',
  panel: '#11141c',
  panelAlt: '#151925',
  border: '#242a38',
  borderFocus: '#4d6fa8',
  text: '#d6dae6',
  textStrong: '#f2f4fb',
  muted: '#8b93aa',
  dim: '#5a6278',
  accent: '#7aa2f7',
  accentAlt: '#bb9af7',
  green: '#9ece6a',
  yellow: '#e0af68',
  red: '#f7768e',
  magenta: '#ff79c6',
  cyan: '#7dcfff',
  userBg: '#172033',
  assistantBg: '#10131b',
  toolBg: '#121722',
  selectedBg: '#22304d',
  selectedText: '#ffffff',
  codeBg: '#0d1017',
}

export const lightTheme: Theme = {
  bg: '#f7f5f0',
  bgAlt: '#efede7',
  panel: '#f0eee8',
  panelAlt: '#e8e5dd',
  border: '#d4d0c5',
  borderFocus: '#3766b0',
  text: '#2b2f38',
  textStrong: '#141821',
  muted: '#616a7b',
  dim: '#8b919f',
  accent: '#2f5fa8',
  accentAlt: '#7347b8',
  green: '#2f7a4f',
  yellow: '#986814',
  red: '#b8324a',
  magenta: '#a6337f',
  cyan: '#1d7188',
  userBg: '#e4ebf7',
  assistantBg: '#fbfaf7',
  toolBg: '#eeecf5',
  selectedBg: '#d7e3f6',
  selectedText: '#101826',
  codeBg: '#eeece6',
}

export function resolveTheme(name: string | undefined, env: NodeJS.ProcessEnv = process.env): Theme {
  if (name === 'light') return lightTheme
  if (name === 'dark') return darkTheme
  if (name === 'auto') {
    // COLORFGBG is widely set by terminals; 0-6 backgrounds are usually dark.
    const bg = env.COLORFGBG?.split(';').pop()?.trim()
    if (bg !== undefined && /^[0-6]$/.test(bg)) return darkTheme
    if (bg !== undefined) return lightTheme
  }
  return darkTheme
}
