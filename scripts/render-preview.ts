#!/usr/bin/env bun
/**
 * Convert a styled `rex capture --format=html` dump into a crisp, self-contained SVG
 * for documentation. Usage: bun run scripts/render-preview.ts capture.html docs/preview.svg
 */
import { readFileSync, writeFileSync } from 'node:fs'

interface Segment {
  text: string
  fg: string
  bg: string
  bold: boolean
}

const CELL_W = 8.8
const LINE_H = 20.5
const FONT_SIZE = 14.5
const PAD_X = 18
const TITLE_H = 34
const PAD_BOTTOM = 18

function decodeEntities(text: string): string {
  return text
    .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) => String.fromCodePoint(Number.parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec: string) => String.fromCodePoint(Number.parseInt(dec, 10)))
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
}

function escapeXml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

function charWidth(codePoint: number): number {
  if (codePoint === 0) return 0
  if (codePoint < 32 || (codePoint >= 0x7f && codePoint < 0xa0)) return 0
  if ((codePoint >= 0x300 && codePoint <= 0x36f) || (codePoint >= 0x200b && codePoint <= 0x200f)) return 0
  if (
    (codePoint >= 0x1100 && codePoint <= 0x115f) ||
    (codePoint >= 0x2e80 && codePoint <= 0xa4cf && codePoint !== 0x303f) ||
    (codePoint >= 0xac00 && codePoint <= 0xd7a3) ||
    (codePoint >= 0xf900 && codePoint <= 0xfaff) ||
    (codePoint >= 0xfe30 && codePoint <= 0xfe4f) ||
    (codePoint >= 0xff00 && codePoint <= 0xff60) ||
    (codePoint >= 0xffe0 && codePoint <= 0xffe6) ||
    (codePoint >= 0x1f300 && codePoint <= 0x1faff) ||
    (codePoint >= 0x20000 && codePoint <= 0x3fffd)
  )
    return 2
  return 1
}

function textColumns(text: string): number {
  let columns = 0
  for (const char of text) columns += charWidth(char.codePointAt(0) ?? 0)
  return columns
}

function parseRows(html: string): Segment[][] {
  const rows: Segment[][] = []
  for (const line of html.replace(/\r/g, '').split('\n')) {
    const segments: Segment[] = []
    const span = /<div style="([^"]*)">([\s\S]*?)<\/div>/g
    let match: RegExpExecArray | null
    while ((match = span.exec(line)) !== null) {
      const style = match[1] ?? ''
      const fg = /(?:^|;)color:\s*([^;]+)/.exec(style)?.[1]?.trim() ?? '#d6dae6'
      const bg = /background-color:\s*([^;]+)/.exec(style)?.[1]?.trim() ?? '#0b0d12'
      const bold = /font-weight:\s*bold/.test(style)
      const text = decodeEntities((match[2] ?? '').replace(/<[^>]+>/g, ''))
      segments.push({ text, fg, bg, bold })
    }
    if (segments.length === 0) {
      const plain = decodeEntities(line.replace(/<[^>]+>/g, ''))
      if (plain.length > 0) segments.push({ text: plain, fg: '#d6dae6', bg: '#0b0d12', bold: false })
    }
    rows.push(segments)
  }
  // Drop trailing empty rows but keep internal spacing.
  while (rows.length > 0 && (rows[rows.length - 1] ?? []).every((segment) => segment.text.trim() === '')) rows.pop()
  return rows
}

const [input = '.scratch/preview.html', output = 'docs/preview.svg', title = 'DSH Mirror — mock session'] =
  process.argv.slice(2)
const rows = parseRows(readFileSync(input, 'utf8'))
const columns = Math.max(1, ...rows.map((row) => row.reduce((sum, segment) => sum + textColumns(segment.text), 0)))
const width = Math.ceil(PAD_X * 2 + columns * CELL_W)
const contentTop = TITLE_H + PAD_X
const height = Math.ceil(contentTop + rows.length * LINE_H + PAD_BOTTOM)
const parts: string[] = []
parts.push(
  `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="${escapeXml(title)}">`,
)
parts.push(
  `<defs><linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#0f1320"/><stop offset="1" stop-color="#07090f"/></linearGradient></defs>`,
)
parts.push(`<rect width="${width}" height="${height}" rx="16" fill="url(#bg)"/>`)
parts.push(`<rect x="0.5" y="0.5" width="${width - 1}" height="${height - 1}" rx="15.5" fill="none" stroke="#283044"/>`)
parts.push(
  `<circle cx="22" cy="18" r="6" fill="#ff5f57"/><circle cx="42" cy="18" r="6" fill="#febc2e"/><circle cx="62" cy="18" r="6" fill="#28c840"/>`,
)
parts.push(
  `<text x="${width / 2}" y="22" text-anchor="middle" font-family="'SFMono-Regular', Menlo, Consolas, monospace" font-size="12.5" fill="#8b93aa">${escapeXml(title)}</text>`,
)
parts.push(`<line x1="0" y1="${TITLE_H}" x2="${width}" y2="${TITLE_H}" stroke="#1e2433"/>`)
parts.push(
  `<g font-family="'JetBrains Mono', 'SFMono-Regular', Menlo, Monaco, Consolas, 'Liberation Mono', monospace" font-size="${FONT_SIZE}" dominant-baseline="central" xml:space="preserve">`,
)

rows.forEach((row, rowIndex) => {
  const y = contentTop + rowIndex * LINE_H
  let column = 0
  // Backgrounds first, then glyphs, so a later segment's background never covers a neighbour's glyph.
  for (const segment of row) {
    const cols = textColumns(segment.text)
    if (cols <= 0) continue
    const x = PAD_X + column * CELL_W
    if (segment.bg.toLowerCase() !== '#0b0d12') {
      parts.push(
        `<rect x="${(x - 1).toFixed(2)}" y="${(y + 1.5).toFixed(2)}" width="${(cols * CELL_W + 2).toFixed(2)}" height="${LINE_H - 3}" fill="${segment.bg}"/>`,
      )
    }
    column += cols
  }
  column = 0
  for (const segment of row) {
    const weight = segment.bold ? ' font-weight="700"' : ''
    for (const char of segment.text) {
      const cols = charWidth(char.codePointAt(0) ?? 0)
      if (cols <= 0) continue
      if (char.trim() !== '') {
        const cx = PAD_X + (column + cols / 2) * CELL_W
        parts.push(
          `<text x="${cx.toFixed(2)}" y="${(y + LINE_H / 2).toFixed(2)}" text-anchor="middle" fill="${segment.fg}"${weight}>${escapeXml(char)}</text>`,
        )
      }
      column += cols
    }
  }
})

parts.push('</g></svg>')
writeFileSync(output, `${parts.join('\n')}\n`)
process.stdout.write(`Wrote ${output} (${width}×${height}, ${rows.length} rows, ${columns} columns)\n`)
