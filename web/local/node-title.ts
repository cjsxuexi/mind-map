// XMind 的纯文本标题可能是 <bean> 一类代码。未声明格式的旧图沿用原有处理。
export function nodeTitle(data: { text?: unknown; richText?: unknown }): string {
  const value = String(data.text ?? '')
  return (data.richText === false ? value : value.replace(/<[^>]*>/g, '')).trim()
}
