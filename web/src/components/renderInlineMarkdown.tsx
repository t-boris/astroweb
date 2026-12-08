import type { ReactNode } from "react";

/** Render inline `**bold**` / `__bold__` markers within a line of text. */
export function renderInlineMarkdown(text: string, keyPrefix: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  const boldPattern = /(\*\*[^*]+?\*\*|__[^_]+?__)/g;
  let lastIndex = 0;
  let keyIndex = 0;

  for (const match of text.matchAll(boldPattern)) {
    const full = match[0];
    const start = match.index ?? 0;

    if (start > lastIndex) {
      nodes.push(text.slice(lastIndex, start));
    }

    const content = full.slice(2, -2).trim();
    if (content.length > 0) {
      nodes.push(
        <strong key={`${keyPrefix}-b-${keyIndex}`} className="font-semibold text-foreground">
          {content}
        </strong>,
      );
      keyIndex += 1;
    } else {
      nodes.push(full);
    }

    lastIndex = start + full.length;
  }

  if (lastIndex < text.length) {
    nodes.push(text.slice(lastIndex));
  }

  return nodes.length > 0 ? nodes : [text];
}
