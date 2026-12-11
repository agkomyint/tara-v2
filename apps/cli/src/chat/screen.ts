/** The terminal screen: takes it over, draws only the rows that changed, and gives it back. */
export type Cursor = { row: number; col: number } | null;

export function openScreen(out: NodeJS.WriteStream = process.stdout) {
  let previous: string[] = [];
  let size = "";
  let closed = false;
  // Alternate screen, bracketed paste, no wrapping at the edge.
  out.write("\x1b[?1049h\x1b[?2004h\x1b[?7l\x1b[2J");

  return {
    size: () => ({ cols: out.columns || 80, rows: out.rows || 24 }),
    draw(rows: string[], cursor: Cursor) {
      if (closed) return;
      const now = `${out.columns}x${out.rows}`;
      if (now !== size) {
        size = now;
        previous = [];
        out.write("\x1b[2J");
      }
      let buffer = "\x1b[?25l";
      rows.forEach((row, at) => {
        if (previous[at] !== row) buffer += `\x1b[${at + 1};1H\x1b[2K${row}`;
      });
      previous = rows.slice();
      if (cursor) buffer += `\x1b[${cursor.row + 1};${cursor.col + 1}H\x1b[?25h`;
      out.write(buffer);
    },
    /** Forget what is on screen, so the next draw writes every row. */
    reset() {
      previous = [];
      out.write("\x1b[2J");
    },
    close() {
      if (closed) return;
      closed = true;
      out.write("\x1b[?7h\x1b[?2004l\x1b[?25h\x1b[?1049l");
    },
  };
}
