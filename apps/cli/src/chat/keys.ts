/** Raw terminal input, as key presses. Pure, so it can be tested without a terminal. */
export type Key = {
  name: string;
  /** What to type, for a character key or a paste. */
  text?: string;
  ctrl?: boolean;
  alt?: boolean;
};

const CSI: Record<string, string> = { A: "up", B: "down", C: "right", D: "left", H: "home", F: "end", Z: "shift-tab" };
const TILDE: Record<string, string> = { "1": "home", "3": "delete", "4": "end", "5": "pageup", "6": "pagedown", "7": "home", "8": "end" };

/** Splits what the terminal sent into key presses. A paste arrives whole, between the bracketed-paste marks. */
export function parseKeys(input: string): Key[] {
  const keys: Key[] = [];
  let i = 0;
  while (i < input.length) {
    const rest = input.slice(i);
    if (rest.startsWith("\x1b[200~")) {
      const end = rest.indexOf("\x1b[201~");
      const body = end === -1 ? rest.slice(6) : rest.slice(6, end);
      keys.push({ name: "paste", text: body.replace(/\r\n?/g, "\n") });
      i += end === -1 ? rest.length : end + 6;
      continue;
    }
    if (rest[0] === "\x1b") {
      const match = /^\x1b\[([0-9;]*)([A-Za-z~])/.exec(rest);
      if (match) {
        const [whole, params, final] = match;
        const mod = Number(params.split(";")[1] ?? 1) - 1;
        const name = final === "~" ? TILDE[params.split(";")[0]] : CSI[final];
        if (name) keys.push({ name, ctrl: Boolean(mod & 4), alt: Boolean(mod & 2) });
        i += whole.length;
        continue;
      }
      const ss3 = /^\x1bO([A-Za-z])/.exec(rest);
      if (ss3) {
        const name = CSI[ss3[1]];
        if (name) keys.push({ name });
        i += 3;
        continue;
      }
      // Alt plus a key arrives as escape then the key.
      if (rest.length > 1 && rest[1] !== "\x1b") {
        const [inner] = parseKeys(rest.slice(1, 2));
        if (inner) keys.push({ ...inner, alt: true });
        i += 2;
        continue;
      }
      keys.push({ name: "escape" });
      i += 1;
      continue;
    }
    const char = String.fromCodePoint(rest.codePointAt(0)!);
    i += char.length;
    if (char === "\r") keys.push({ name: "enter" });
    else if (char === "\n") keys.push({ name: "newline" });
    else if (char === "\t") keys.push({ name: "tab" });
    else if (char === "\x7f" || char === "\b") keys.push({ name: "backspace" });
    else if (char < " ") keys.push({ name: String.fromCharCode(char.charCodeAt(0) + 96), ctrl: true });
    else keys.push({ name: "char", text: char });
  }
  return keys;
}
