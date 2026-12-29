import { createContext, useContext } from 'react'
import type { SyntaxStyle } from '@opentui/core'
import { darkTheme, type Theme } from '../theme.ts'

export const ThemeContext = createContext<Theme>(darkTheme)
export const SyntaxStyleContext = createContext<SyntaxStyle | null>(null)

export function useTheme(): Theme {
  return useContext(ThemeContext)
}

export function useSyntaxStyle(): SyntaxStyle | null {
  return useContext(SyntaxStyleContext)
}
