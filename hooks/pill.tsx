// The pill's surface module: draws the counters and, while the pointer is on a
// counter that has one, its hover list; a press on a line posts the session to open.

import type { ClientModule } from 'claude-code'

import { BAR, CLOSED, GAP, LIST_PAD, cells, dragged, layout, moved, pressTarget, pressed } from './pill-model'
import type { PillProps, PillState } from './pill-model'

/** U+2800, the empty braille cell: one blank cell that is no space, so it takes the pointer. */
const BLANK = '⠀'

const Pill: ClientModule<PillProps, PillState> = (props, surface) => {
  const { Box, Text } = surface.elements
  const state: PillState = surface.state ?? CLOSED
  // What the next event starts from: a second one may come before the first was drawn.
  let now = state

  // Set on every call, so the listener reads this call's props and state.
  surface.onPointer(event => {
    const { x, y } = event
    const row = event.fine?.y ?? y + 0.5
    const set = (next: PillState) => {
      if (JSON.stringify(next) === JSON.stringify(now)) return
      now = next
      surface.setState(next)
    }
    if ((now.grab ?? null) !== null) {
      // Held, the bar follows the pointer past the list's edges too, until it is let go.
      if (event.type === 'move' && event.button === 'left') set(dragged(props, now, row))
      else if (event.type !== 'enter' && event.type !== 'leave') {
        const { width, pillY } = layout(props, now)
        const isOut = x < 0 || y < 0 || x >= width || y > pillY
        set(isOut ? CLOSED : { ...now, grab: null })
      }
      return
    }
    if (event.type === 'leave') return set(CLOSED)
    if (event.type === 'down' && event.button === 'left') {
      const id = pressTarget(props, now, x, y)
      if (id) surface.post({ open: id })
      return set(pressed(props, now, x, y, row))
    }
    set(moved(props, now, x, y))
  })

  const { list } = layout(props, state)
  const arrow = (glyph: string, left: number, y: number) => (
    <Box paddingX={LIST_PAD} backgroundColor={state.row === y && left > 0 ? props.listHighlight : undefined}>
      <Text dimColor={left === 0}>{left > 0 ? `${glyph} ${left}` : glyph}</Text>
    </Box>
  )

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
          {list.bar && arrow('▲', list.above, 1)}
          <Box flexDirection="row">
            {/* Each line keeps its own padding, so a lit line is lit edge to edge. */}
            <Box key="lines" width={list.width - (list.bar ? BAR : 0)} flexShrink={0} flexDirection="column">
              {list.entries.map((entry, i) => {
                const isLit = state.row === list.first + i
                return (
                  <Box paddingX={LIST_PAD} backgroundColor={isLit ? props.listHighlight : undefined}>
                    <Text dimColor={entry.sessionId === '' && !isLit} wrap="truncate-end">
                      {entry.label}
                    </Text>
                  </Box>
                )
              })}
            </Box>
            {list.bar && (
              <Box key="bar" width={BAR} height={list.entries.length} flexShrink={0} backgroundColor={props.listHighlight}>
                <Box position="absolute" top={list.bar.thumb} left={0} width={BAR} height={list.bar.size} backgroundColor="inactive" />
              </Box>
            )}
          </Box>
          {list.bar && arrow('▼', list.below, list.first + list.entries.length)}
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
            {draw(item.text, { color: item.color, dimColor: item.isDim, underline: item.key === state.hovered })}
          </Box>,
        ])}
      </Box>
    </Box>
  )
}

export default Pill
