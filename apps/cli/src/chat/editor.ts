/** The text box: a string and a place in it. Every move returns a new state. */
export type Editor = { text: string; cursor: number };

export const empty: Editor = { text: "", cursor: 0 };

export const insert = (editor: Editor, text: string): Editor => ({
  text: editor.text.slice(0, editor.cursor) + text + editor.text.slice(editor.cursor),
  cursor: editor.cursor + text.length,
});

export function backspace(editor: Editor): Editor {
  if (editor.cursor === 0) return editor;
  const before = Array.from(editor.text.slice(0, editor.cursor));
  const removed = before.pop()!;
  return { text: before.join("") + editor.text.slice(editor.cursor), cursor: editor.cursor - removed.length };
}

export function del(editor: Editor): Editor {
  if (editor.cursor >= editor.text.length) return editor;
  const [next] = Array.from(editor.text.slice(editor.cursor));
  return { text: editor.text.slice(0, editor.cursor) + editor.text.slice(editor.cursor + next.length), cursor: editor.cursor };
}

export function left(editor: Editor): Editor {
  const before = Array.from(editor.text.slice(0, editor.cursor));
  return before.length ? { ...editor, cursor: editor.cursor - before.at(-1)!.length } : editor;
}

export function right(editor: Editor): Editor {
  const [next] = Array.from(editor.text.slice(editor.cursor));
  return next ? { ...editor, cursor: editor.cursor + next.length } : editor;
}

const lineStart = (text: string, at: number) => text.lastIndexOf("\n", at - 1) + 1;
const lineEnd = (text: string, at: number) => {
  const end = text.indexOf("\n", at);
  return end === -1 ? text.length : end;
};

export const home = (editor: Editor): Editor => ({ ...editor, cursor: lineStart(editor.text, editor.cursor) });
export const end = (editor: Editor): Editor => ({ ...editor, cursor: lineEnd(editor.text, editor.cursor) });

export function wordLeft(editor: Editor): Editor {
  let at = editor.cursor;
  while (at > 0 && /\s/.test(editor.text[at - 1])) at--;
  while (at > 0 && !/\s/.test(editor.text[at - 1])) at--;
  return { ...editor, cursor: at };
}

export function wordRight(editor: Editor): Editor {
  let at = editor.cursor;
  while (at < editor.text.length && /\s/.test(editor.text[at])) at++;
  while (at < editor.text.length && !/\s/.test(editor.text[at])) at++;
  return { ...editor, cursor: at };
}

/** Deletes the word before the cursor (Ctrl+W). */
export function deleteWord(editor: Editor): Editor {
  const to = wordLeft(editor).cursor;
  return { text: editor.text.slice(0, to) + editor.text.slice(editor.cursor), cursor: to };
}

/** Deletes from the start of the line to the cursor (Ctrl+U). */
export function deleteToStart(editor: Editor): Editor {
  const from = lineStart(editor.text, editor.cursor);
  return { text: editor.text.slice(0, from) + editor.text.slice(editor.cursor), cursor: from };
}

/** Deletes from the cursor to the end of the line (Ctrl+K). */
export function deleteToEnd(editor: Editor): Editor {
  return { text: editor.text.slice(0, editor.cursor) + editor.text.slice(lineEnd(editor.text, editor.cursor)), cursor: editor.cursor };
}

/** Moves a line up or down, keeping the column. Returns null at the first or last line, so the caller can use the key for history. */
export function vertical(editor: Editor, by: -1 | 1): Editor | null {
  const start = lineStart(editor.text, editor.cursor);
  const column = editor.cursor - start;
  if (by === -1) {
    if (start === 0) return null;
    const previous = lineStart(editor.text, start - 1);
    return { ...editor, cursor: previous + Math.min(column, start - 1 - previous) };
  }
  const finish = lineEnd(editor.text, editor.cursor);
  if (finish >= editor.text.length) return null;
  const next = finish + 1;
  return { ...editor, cursor: next + Math.min(column, lineEnd(editor.text, next) - next) };
}
