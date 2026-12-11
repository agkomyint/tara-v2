/** Colours for the terminal. `NO_COLOR` turns them off. */
const on = !process.env.NO_COLOR;
const wrap = (open: string, close: string) => (text: string) => (on ? `\x1b[${open}m${text}\x1b[${close}m` : text);

export const paint = {
  bold: wrap("1", "22"),
  dim: wrap("2", "22"),
  italic: wrap("3", "23"),
  underline: wrap("4", "24"),
  strike: wrap("9", "29"),
  code: wrap("38;5;180", "39"),
  inverse: wrap("7", "27"),
  accent: wrap("38;5;111", "39"),
  good: wrap("38;5;114", "39"),
  bad: wrap("38;5;203", "39"),
  warn: wrap("38;5;221", "39"),
};
