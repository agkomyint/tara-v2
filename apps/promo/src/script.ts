// What the voice says, one line per scene. scripts/voice.ts reads it to make the audio,
// and the video reads it for captions. Change a line, then run `bun run voice`.
export const LINES = [
  { id: "hook", text: "Most star ratings are just noise." },
  { id: "real", text: "On Taraspace, every review comes from a real member." },
  { id: "signin", text: "Sign in with Google. One tap, and you're in." },
  { id: "write", text: "Pick a place, give it stars, and say what you honestly think." },
  { id: "ask", text: "Tara asks before anything goes public." },
  { id: "share", text: "Every review gets its own link to share." },
  { id: "offer", text: "Reviews launch today. And every member gets fifteen dollars of credit to try everything, until January first." },
  { id: "cta", text: "Taraspace dot space. See you there." },
] as const;

export type LineId = (typeof LINES)[number]["id"];
