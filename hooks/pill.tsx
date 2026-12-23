// The pill's surface module: draws the counters and, while the pointer is on a
// counter that has one, its hover list; a press on a line posts the session to open.

import type { ClientModule } from 'claude-code'

import { GAP, LIST_PAD, layout, lineAt, nextHover, pressTarget } from './pill-model'
import type { PillProps, PillState } from './pill-model'

const LIST_BACKGROUND = '#1f1f1f'

/** The background of the list's line under the pointer. */
const LINE_HIGHLIGHT = '#3a3a3a'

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

  return (
    <Box flexDirection="column" alignItems="flex-end">
      {list && (
        <Box flexDirection="column" backgroundColor={LIST_BACKGROUND}>
          <Box paddingX={LIST_PAD}>
            <Text dimColor>{list.title}</Text>
          </Box>
          {/* Each line keeps its own padding, so a lit line is lit edge to edge. */}
          {list.entries.map((entry, i) => (
            <Box paddingX={LIST_PAD} backgroundColor={i === row ? LINE_HIGHLIGHT : undefined}>
              <Text dimColor={entry.sessionId === '' && i !== row}>{entry.label}</Text>
            </Box>
          ))}
        </Box>
      )}
      {/* The desktop passes the pointer through layout gaps and through every space
          character, inside a Text too: the row draws each blank as BLANK instead. */}
      <Box flexDirection="row">
        {props.items.flatMap((item, i) => [
          ...(i > 0 ? [<Text>{BLANK.repeat(GAP)}</Text>] : []),
          <Text color={item.color} dimColor={item.isDim} underline={item.key === hovered}>
            {item.text.replace(/ /g, BLANK)}
          </Text>,
        ])}
      </Box>
    </Box>
  )
}

export default Pill
