import MarkdownIt from 'markdown-it'

export type Heading = { heading: string; line: number; level: number }

// Block tokens keep headings inside fenced code, indented code, blockquotes and
// HTML comments out of the index. The front matter is metadata, not a chapter.
const parser = new MarkdownIt({ html: true })
// The block pass already provides raw heading text, nesting and source lines.
// Leave inline formatting to the separate reader when a section is opened.
parser.core.ruler.enableOnly(['normalize', 'block'])

export function headings(text: string): Heading[] {
  const lines = text.split('\n')
  if (lines[0]?.trimEnd() === '---') {
    const end = lines.findIndex(
      (line, i) => i > 0 && /^(---|\.\.\.)\s*$/.test(line)
    )
    if (end > 0) lines.fill('', 0, end + 1)
  }
  const tokens = parser.parse(lines.join('\n'), {})
  return tokens.flatMap((token, i) => {
    if (token.type !== 'heading_open' || token.level !== 0 || !token.map)
      return []
    const heading = tokens[i + 1].content.trim()
    if (!heading || /[\r\n]/.test(heading)) return []
    return [{ heading, line: token.map[0] + 1, level: Number(token.tag.slice(1)) }]
  })
}
