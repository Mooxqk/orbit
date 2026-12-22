/** Klein, ohne Akzente: "Übung" -> "ubung", "Lösung" -> "losung". */
export function norm(s: string): string {
  return s
    .toLocaleLowerCase("de-DE")
    .replace(/ß/g, "ss")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[_\-./]+/g, " ");
}
