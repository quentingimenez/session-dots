// The pill's surface module: draws the counters and, while the pointer is on a
// counter that has one, its hover list; a press on a line posts the session to open.

import type { ClientModule } from 'claude-code'

import { GAP, LIST_PAD, cells, layout, lineAt, nextHover, pressTarget } from './pill-model'
import type { PillProps, PillState } from './pill-model'

/** U+2800, the empty braille cell: one blank cell that is no space, so it takes the pointer. */
const BLANK = '⠀'

const Pill: ClientModule<PillProps, PillState> = (props, surface) => {
  const { Box, Text } = surface.elements
  const hovered = surface.state?.hovered ?? null
  const row = surface.state?.row ?? null

  // Set on every call, so the listener reads this call's props and hover.
  surface.onPointer(event => {
    if (event.type === 'leave') {
      if (hovered !== null || row !== null) surface.setState({ hovered: null, row: null })
      return
    }
    if (event.type === 'down' && event.button === 'left') {
      const id = pressTarget(props, hovered, event.x, event.y)
      if (id) surface.post({ open: id })
      return
    }
    if (event.type === 'move' || event.type === 'enter') {
      const next = nextHover(props, hovered, event.x, event.y)
      // The line is read in the list as it stands; a list that changes lights none yet.
      const nextRow = next === hovered ? lineAt(props, hovered, event.x, event.y) : null
      if (next !== hovered || nextRow !== row) surface.setState({ hovered: next, row: nextRow })
    }
  })

  const { list } = layout(props, hovered)

  // The pointer comes in cells of one digit's width, and the model counts one cell per
  // character, but a symbol such as "⎇" or BLANK is drawn wider than that. Each word gets
  // a box of the cells the model counts, and so does the list, so what is drawn stays
  // where the model looks for it. The blank after a word shares its box and is cut first,
  // so a wide symbol is drawn whole.
  const draw = (text: string, style: { color: string; dimColor: boolean; underline: boolean }) =>
    text.split(' ').map((word, i, words) => {
      const isLast = i === words.length - 1
      return (
        <Box width={cells(word) + (isLast ? 0 : 1)} flexShrink={0} flexDirection="row">
          <Box flexShrink={0}>
            <Text {...style}>{word}</Text>
          </Box>
          {!isLast && (
            <Text {...style} wrap="clip">
              {BLANK}
            </Text>
          )}
        </Box>
      )
    })

  return (
    <Box flexDirection="column" alignItems="flex-end">
      {list && (
        <Box key="list" width={list.width} flexDirection="column" backgroundColor={props.listBackground}>
          <Box paddingX={LIST_PAD}>
            <Text dimColor wrap="truncate-end">
              {list.title}
            </Text>
          </Box>
          {/* Each line keeps its own padding, so a lit line is lit edge to edge. */}
          {list.entries.map((entry, i) => (
            <Box paddingX={LIST_PAD} backgroundColor={i === row ? props.listHighlight : undefined}>
              <Text dimColor={entry.sessionId === '' && i !== row} wrap="truncate-end">
                {entry.label}
              </Text>
            </Box>
          ))}
        </Box>
      )}
      {/* The desktop passes the pointer through layout gaps and through every space
          character, inside a Text too: the row draws each blank as BLANK instead. */}
      <Box flexDirection="row">
        {props.items.flatMap((item, i) => [
          ...(i > 0
            ? [
                <Box width={GAP} flexShrink={0}>
                  <Text>{BLANK.repeat(GAP)}</Text>
                </Box>,
              ]
            : []),
          <Box key={`counter-${item.key}`} flexDirection="row" flexShrink={0}>
            {draw(item.text, { color: item.color, dimColor: item.isDim, underline: item.key === hovered })}
          </Box>,
        ])}
      </Box>
    </Box>
  )
}

export default Pill
