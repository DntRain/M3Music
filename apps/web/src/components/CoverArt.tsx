import { useEffect, useState } from 'react';
import { Disc3 } from 'lucide-react';
import { proxyImageUrl } from '../lib/api';

export function CoverArt({
  src,
  alt,
  className = 'w-9 h-9 rounded-md',
  iconSize = 15,
  borderless = false,
}: {
  src?: string;
  alt: string;
  className?: string;
  iconSize?: number;
  borderless?: boolean;
}) {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [src]);

  const proxied = proxyImageUrl(src);
  const frameClass = borderless
    ? 'bg-white/6'
    : 'bg-[var(--t3-surface-raised)] border border-[var(--t3-border)] m3-cover';

  if (!proxied || failed) {
    return (
      <div
        className={`${className} shrink-0 flex items-center justify-center ${
          borderless
            ? 'bg-white/6 text-white/45'
            : 'bg-[var(--t3-surface-raised)] border border-[var(--t3-border)] text-[var(--t3-text-muted)] m3-cover'
        }`}
      >
        <Disc3 size={iconSize} />
      </div>
    );
  }

  return (
    <img
      src={proxied}
      alt={alt}
      loading="lazy"
      decoding="async"
      onError={() => setFailed(true)}
      className={`${className} shrink-0 object-cover ${frameClass}`}
    />
  );
}
