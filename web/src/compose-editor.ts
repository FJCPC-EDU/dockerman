// 纯函数：编辑器缩进 / 注释 / 对齐校验。不依赖 React，便于自检。

export interface EditRange {
  text: string
  anchor: number
  caret: number
}

function lineStartOf(text: string, at: number) {
  const i = text.lastIndexOf('\n', at - 1)
  return i < 0 ? 0 : i + 1
}

function lineEndOf(text: string, at: number) {
  const i = text.indexOf('\n', at)
  return i < 0 ? text.length : i
}

export function indentLines(text: string, start: number, end: number, outdent: boolean): EditRange {
  const lineStart = lineStartOf(text, start)
  const lineEnd = lineEndOf(text, end)
  const lines = text.slice(lineStart, lineEnd).split('\n')
  const next = outdent
    ? lines.map((line) => (line.startsWith('  ') ? line.slice(2) : line.startsWith(' ') ? line.slice(1) : line)).join('\n')
    : lines.map((line) => (line === '' ? line : '  ' + line)).join('\n')
  return {
    text: text.slice(0, lineStart) + next + text.slice(lineEnd),
    anchor: lineStart,
    caret: lineStart + next.length,
  }
}

export function insertSpaces(text: string, start: number, end: number): EditRange {
  return {
    text: text.slice(0, start) + '  ' + text.slice(end),
    anchor: start + 2,
    caret: start + 2,
  }
}

export function commentLines(text: string, start: number, end: number): EditRange {
  const lineStart = lineStartOf(text, start)
  const lineEnd = lineEndOf(text, end === start ? start : end)
  const lines = text.slice(lineStart, lineEnd).split('\n')
  const filled = lines.filter((line) => line.trim() !== '')
  const commented = filled.length > 0 && filled.every((line) => line.trimStart().startsWith('#'))
  const next = lines
    .map((line) => {
      if (line.trim() === '') return line
      return commented ? line.replace(/^(\s*)#\s?/, '$1') : line.replace(/^(\s*)/, '$1# ')
    })
    .join('\n')
  return {
    text: text.slice(0, lineStart) + next + text.slice(lineEnd),
    anchor: lineStart,
    caret: lineStart + next.length,
  }
}

// 对齐校验：无 Tab 字符，缩进为 2 空格的整数倍。返回问题清单（空数组即通过）。
export function alignmentProblems(text: string): string[] {
  const problems: string[] = []
  text.split('\n').forEach((line, i) => {
    if (line.trim() === '') return
    if (line.includes('\t')) {
      problems.push(`第 ${i + 1} 行含 Tab`)
      return
    }
    const lead = /^ +/.exec(line)
    if (lead && lead[0].length % 2 !== 0) {
      problems.push(`第 ${i + 1} 行缩进 ${lead[0].length} 空格，非 2 的倍数`)
    }
  })
  return problems
}