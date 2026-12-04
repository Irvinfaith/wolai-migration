export function cleanFileName(title: string): string {
  // Remove Windows-reserved filename characters, wiki-link delimiters, and C0 controls.
  const printable = Array.from(title, character => character.charCodeAt(0) < 0x20 ? " " : character).join("");
  return printable.replace(/[\\/:*?"<>|#^[\]]/g, " ").replace(/\s+/g, " ").trim();
}
