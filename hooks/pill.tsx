// The pill's surface module: draws the counters and, while the pointer is on a
// counter that has one, its hover list; a press on a line posts the session to open, and
// whether it opens beside the others.

import type { ClientModule } from 'claude-code'

import {
  BAR, CLOSED, GAP, LIST_PAD, REPO_GAP, cells, dragged, headingOf, layout, moved, opensBy, pressTarget, pressed,
} from './pill-model'
import type { Entry, Line, PillProps, PillState } from './pill-model'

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
    if (event.type === 'down') {
      const opens = opensBy(props.clicks, event)
      const id = pressTarget(props, now, x, y)
      if (id && opens !== 'none') surface.post({ open: id, beside: opens === 'beside' })
      if (event.button === 'left') return set(pressed(props, now, x, y, row))
    }
    set(moved(props, now, x, y))
  })

  const { list } = layout(props, state)
  const isGrouped = props.listLayout === 'groups'
  // Rows have no padding at their right: the app cuts a text that fills its box to the cell, so
  // the blank cell there is left to the text, which the model never counts in it.
  const arrow = (glyph: string, left: number, y: number) => (
    <Box key={`arrow-${glyph}`} paddingLeft={LIST_PAD} backgroundColor={state.row === y && left > 0 ? props.listHighlight : undefined}>
      <Text color="text" dimColor={left === 0}>{left > 0 ? `${glyph} ${left}` : glyph}</Text>
    </Box>
  )

  // What a line says: what it names, then what is said of it, grey when that is "no session".
  // Grey by its key and not `dimColor`, which the desktop app draws darker than that.
  const words = (entry: Entry, isLit: boolean) => {
    const isGrey = entry.sessionId === '' && !isLit
    return (
      <Text color="text" wrap="truncate-end">
        {entry.name}
        <Text color={isGrey ? 'inactive' : 'text'}>{entry.name !== '' && entry.detail !== '' ? ` · ${entry.detail}` : entry.detail}</Text>
      </Text>
    )
  }

  // In groups, a stripe down the edge keeps a group's color once its heading is scrolled away.
  // It is laid over the padding: it takes no cell, so what the model counts stays true.
  const stripe = (color: string) =>
    isGrouped && color !== '' && (
      <Box position="absolute" top={0} left={0} width={0.5} height={1} backgroundColor={color} />
    )

  const row = (line: Line, i: number, { first, lead, width, bar }: NonNullable<typeof list>) => {
    if (line.kind === 'heading') {
      return (
        <Box key={`heading-${i}`} paddingLeft={LIST_PAD}>
          {stripe(line.color)}
          <Text color={line.color} weight="bold" wrap="truncate-end">
            {headingOf(line)}
          </Text>
        </Box>
      )
    }
    const { entry } = line
    const isLit = state.row === first + i
    const isInColumn = !isGrouped && lead > 0
    return (
      <Box
        key={`line-${i}`}
        flexDirection="row"
        paddingLeft={LIST_PAD + (isGrouped ? lead : 0)}
        backgroundColor={isLit ? props.listHighlight : undefined}
      >
        {stripe(entry.color)}
        {isInColumn && (
          <Box key="repo" width={lead} paddingRight={REPO_GAP - 1} flexShrink={0}>
            {entry.repo !== '' && (
              <Text color={entry.color} weight="bold" wrap="truncate-end">
                {entry.repo}
              </Text>
            )}
          </Box>
        )}
        <Box key="text" width={width - (bar ? BAR : 0) - LIST_PAD - lead} flexShrink={0}>
          {words(entry, isLit)}
        </Box>
      </Box>
    )
  }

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
            <Text {...style} weight="bold">
              {word}
            </Text>
          </Box>
          {!isLast && (
            <Text {...style} weight="bold" wrap="clip">
              {BLANK}
            </Text>
          )}
        </Box>
      )
    })

  return (
    <Box flexDirection="column" alignItems="flex-end">
      {list && (
        // The ground is opaque, for a list whose own background is see-through: the
        // conversation is under it.
        <Box key="ground" width={list.width} backgroundColor="inverseText">
          <Box key="list" width={list.width} flexDirection="column" backgroundColor={props.listBackground}>
            <Box key="title-0" paddingLeft={LIST_PAD}>
              <Text color="text" weight="bold" wrap="truncate-end">
                {list.title}
              </Text>
            </Box>
            {list.bar && arrow('▲', list.above, 1)}
            <Box flexDirection="row">
              {/* Each line keeps its own padding, so a lit line is lit edge to edge. */}
              <Box key="lines" width={list.width - (list.bar ? BAR : 0)} flexShrink={0} flexDirection="column">
                {list.lines.map((line, i) => row(line, i, list))}
              </Box>
              {list.bar && (
                <Box key="bar" width={BAR} height={list.lines.length} flexShrink={0} backgroundColor={props.listHighlight}>
                  <Box position="absolute" top={list.bar.thumb} left={0} width={BAR} height={list.bar.size} backgroundColor="inactive" />
                </Box>
              )}
            </Box>
            {list.bar && arrow('▼', list.below, list.first + list.lines.length)}
          </Box>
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
