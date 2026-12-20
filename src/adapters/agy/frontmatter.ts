export interface ParsedFrontmatter {
  hasFrontmatter: boolean;
  fields: Record<string, string>;
  body: string;
  bodyStartLine: number;
}

/**
 * Lightweight, safe parser for leading YAML frontmatter (`---\n...\n---`).
 * Avoids unsafe YAML deserialization; handles simple key: value and folded/literal blocks.
 */
export function parseFrontmatter(content: string): ParsedFrontmatter {
  const normalized = content.replace(/\r\n/g, "\n");
  if (!normalized.startsWith("---\n")) {
    return { hasFrontmatter: false, fields: {}, body: normalized, bodyStartLine: 1 };
  }

  const endMarker = normalized.indexOf("\n---", 4);
  if (endMarker === -1) {
    return { hasFrontmatter: false, fields: {}, body: normalized, bodyStartLine: 1 };
  }

  const afterEnd = normalized.indexOf("\n", endMarker + 4);
  const block = normalized.slice(4, endMarker);
  const body = afterEnd === -1 ? "" : normalized.slice(afterEnd + 1);
  const bodyStartLine = afterEnd === -1 ? 1 : normalized.slice(0, afterEnd + 1).split("\n").length;

  const fields: Record<string, string> = {};
  const lines = block.split("\n");
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    const match = /^([A-Za-z_][A-Za-z0-9_-]*):\s*(.*)$/.exec(line);
    if (!match) {
      i += 1;
      continue;
    }
    const key = match[1];
    let val = match[2].trim();
    if (val === ">-" || val === ">" || val === "|-" || val === "|") {
      const collected: string[] = [];
      let j = i + 1;
      while (
        j < lines.length &&
        (lines[j].startsWith("  ") || lines[j].startsWith("\t") || lines[j].trim() === "")
      ) {
        collected.push(lines[j].trim());
        j += 1;
      }
      val = collected.filter((s) => s.length > 0).join(val.startsWith(">") ? " " : "\n");
      i = j;
    } else {
      if (
        (val.startsWith('"') && val.endsWith('"') && val.length >= 2) ||
        (val.startsWith("'") && val.endsWith("'") && val.length >= 2)
      ) {
        val = val.slice(1, -1);
      }
      i += 1;
    }
    fields[key] = val;
  }

  return { hasFrontmatter: true, fields, body, bodyStartLine };
}
