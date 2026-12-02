import React from 'react';

function renderInline(text: string): React.ReactNode[] {
  const tokens: React.ReactNode[] = [];
  const regex = /(\*\*[^*]+\*\*|`[^`]+`|《[^》]+》)/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let keyIdx = 0;

  while ((match = regex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      tokens.push(text.slice(lastIndex, match.index));
    }
    const raw = match[0];
    if (raw.startsWith('**') && raw.endsWith('**')) {
      tokens.push(
        <strong
          key={`b_${keyIdx++}`}
          className="font-semibold text-[var(--foreground)]"
        >
          {raw.slice(2, -2)}
        </strong>,
      );
    } else if (raw.startsWith('`') && raw.endsWith('`')) {
      tokens.push(
        <code
          key={`c_${keyIdx++}`}
          className="px-1.5 py-0.5 rounded bg-[var(--accent)] text-[12px] font-mono text-[var(--foreground)]"
        >
          {raw.slice(1, -1)}
        </code>,
      );
    } else if (raw.startsWith('《') && raw.endsWith('》')) {
      tokens.push(
        <span
          key={`t_${keyIdx++}`}
          className="font-medium text-[var(--foreground)]"
        >
          {raw}
        </span>,
      );
    } else {
      tokens.push(raw);
    }
    lastIndex = match.index + raw.length;
  }

  if (lastIndex < text.length) {
    tokens.push(text.slice(lastIndex));
  }

  return tokens;
}

export function ChatMarkdown({ text }: { text: string }) {
  const blocks = text
    .replace(/\r\n/g, '\n')
    .split(/\n{2,}/)
    .map((b) => b.trim())
    .filter(Boolean);

  if (blocks.length === 0) {
    return null;
  }

  return (
    <div className="space-y-2.5 text-[14px] leading-[1.7] text-[var(--foreground)]/92">
      {blocks.map((block, blockIdx) => {
        const lines = block.split('\n').map((l) => l.trimEnd());
        const isUnordered = lines.every((l) => /^[-*•]\s+/.test(l.trim()));
        const isOrdered = lines.every((l) => /^\d+\.\s+/.test(l.trim()));

        if (isUnordered) {
          return (
            <ul key={blockIdx} className="space-y-1.5 pl-4 list-disc marker:text-[var(--muted-foreground)]">
              {lines.map((line, i) => (
                <li key={i}>{renderInline(line.trim().replace(/^[-*•]\s+/, ''))}</li>
              ))}
            </ul>
          );
        }

        if (isOrdered) {
          return (
            <ol key={blockIdx} className="space-y-1.5 pl-5 list-decimal marker:text-[var(--muted-foreground)] marker:font-mono marker:text-xs">
              {lines.map((line, i) => (
                <li key={i}>{renderInline(line.trim().replace(/^\d+\.\s+/, ''))}</li>
              ))}
            </ol>
          );
        }

        return (
          <p key={blockIdx} className="whitespace-pre-wrap">
            {renderInline(block)}
          </p>
        );
      })}
    </div>
  );
}
