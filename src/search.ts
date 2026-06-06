export function isCjk(char: string): boolean {
  const code = char.charCodeAt(0);
  return (code >= 0x4e00 && code <= 0x9fff)
      || (code >= 0x3040 && code <= 0x309f)
      || (code >= 0x30a0 && code <= 0x30ff)
      || (code >= 0x3400 && code <= 0x4dbf);
}

export function isLatin(char: string): boolean {
  const code = char.charCodeAt(0);
  return (code >= 0x41 && code <= 0x5a)
      || (code >= 0x61 && code <= 0x7a)
      || (code >= 0xc0 && code <= 0x24f);
}

export function isDigit(char: string): boolean {
  const code = char.charCodeAt(0);
  return code >= 0x30 && code <= 0x39;
}

type CharType = "cjk" | "latin" | "digit" | "other";

function charType(char: string): CharType {
  if (isCjk(char)) return "cjk";
  if (isLatin(char)) return "latin";
  if (isDigit(char)) return "digit";
  return "other";
}

export function segmentText(text: string): string[] {
  const segments: string[] = [];
  let current = "";
  let currentType: CharType | null = null;
  for (const char of text) {
    const type = charType(char);
    if (type === "other") {
      if (current) { segments.push(current); current = ""; }
      currentType = null;
      continue;
    }
    if (currentType !== null && type !== currentType) {
      segments.push(current);
      current = "";
    }
    current += char;
    currentType = type;
  }
  if (current) segments.push(current);
  return segments;
}

export function tokenizeCjk(text: string): string[] {
  const tokens: string[] = [];
  for (let i = 0; i < text.length; i++) tokens.push(text[i]);
  for (let i = 0; i < text.length - 1; i++) tokens.push(text.slice(i, i + 2));
  return tokens;
}

export function tokenizeLatin(text: string): string[] {
  return text.toLowerCase().split(/[^a-z0-9\u00c0-\u024f]+/).filter(Boolean);
}

export function tokenize(text: string): string[] {
  const tokens: string[] = [];
  const segments = segmentText(text);
  for (const segment of segments) {
    if (segment.length === 0) continue;
    const type = charType(segment[0]);
    if (type === "cjk") tokens.push(...tokenizeCjk(segment));
    else if (type === "latin") tokens.push(...tokenizeLatin(segment));
    else if (type === "digit") tokens.push(segment);
  }
  return tokens;
}
