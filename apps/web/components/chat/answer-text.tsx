import { Fragment, type ReactNode } from "react";

/**
 * Renders an answer's light Markdown: paragraphs, "-", "*" or "1." list items, **bold**, and
 * citation labels like [S1] or [S1, S2] as small badges. Built from React elements, never HTML,
 * so text from documents (untrusted) can't inject markup. Anything else stays plain text.
 */
export function AnswerText({ text }: { text: string }) {
  const blocks: ReactNode[] = [];
  let list: { ordered: boolean; items: Array<{ text: string; number?: number }> } | null = null;
  let paragraph: string[] = [];

  const flushParagraph = () => {
    if (paragraph.length > 0) blocks.push(<p key={blocks.length}>{inline(paragraph.join("\n"))}</p>);
    paragraph = [];
  };
  const flushList = () => {
    if (!list) return;
    // Each item keeps the number written in the text: an <ol> would otherwise renumber from 1.
    const items = list.items.map((item, i) => <li key={i} value={item.number}>{inline(item.text)}</li>);
    blocks.push(
      list.ordered ? (
        <ol key={blocks.length} className="list-decimal space-y-1 pl-5">{items}</ol>
      ) : (
        <ul key={blocks.length} className="list-disc space-y-1 pl-5">{items}</ul>
      ),
    );
    list = null;
  };

  for (const line of text.split("\n")) {
    const bullet = /^\s*[-*•]\s+(.*)$/.exec(line);
    // One or two digits only, so a wrapped line starting with a year ("2025. …") stays text.
    const numbered = /^\s*(\d{1,2})[.)]\s+(.*)$/.exec(line);
    if (bullet || numbered) {
      flushParagraph();
      const ordered = bullet === null;
      if (list && list.ordered !== ordered) flushList();
      list ??= { ordered, items: [] };
      list.items.push(bullet ? { text: bullet[1]! } : { text: numbered![2]!, number: Number(numbered![1]) });
    } else if (line.trim() === "") {
      flushParagraph();
      flushList();
    } else {
      flushList();
      paragraph.push(line);
    }
  }
  flushParagraph();
  flushList();

  return <div className="space-y-2 leading-relaxed">{blocks}</div>;
}

/** **bold** and [S1]-style labels inside a line; newlines kept. */
function inline(text: string): ReactNode {
  const parts = text.split(/(\*\*[^*\n]+\*\*|\[S\d+(?:\s*[-–,;]\s*S?\d+)*\])/g);
  return parts.map((part, i) => {
    if (/^\*\*[^*\n]+\*\*$/.test(part)) return <strong key={i}>{part.slice(2, -2)}</strong>;
    if (/^\[S\d/.test(part)) {
      return (
        <span key={i} className="mx-0.5 rounded bg-brand-50 px-1 align-baseline text-xs font-semibold text-brand-700">
          {part.slice(1, -1)}
        </span>
      );
    }
    return <Fragment key={i}>{part.split("\n").flatMap((line, j) => (j === 0 ? [line] : [<br key={`b${j}`} />, line]))}</Fragment>;
  });
}
