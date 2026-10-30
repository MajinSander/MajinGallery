import type { ReactNode } from 'react';

export function HdrBadge({ className = '' }: { className?: string }) {
  return (
    <span
      className={`rounded bg-black/70 px-1.5 py-px text-[10px] font-bold tracking-wide text-hdr ring-1 ring-hdr/40 ${className}`}
      title="Contenido HDR"
    >
      HDR
    </span>
  );
}

export function LiveBadge() {
  return (
    <span className="flex items-center gap-1 rounded bg-danger px-1.5 py-px text-[10px] font-bold uppercase tracking-wide text-white">
      <span className="size-1.5 animate-pulse rounded-full bg-white" />
      Grabando
    </span>
  );
}

export function IconButton({
  title,
  onClick,
  children,
  active = false,
  className = '',
}: {
  title: string;
  onClick: () => void;
  children: ReactNode;
  active?: boolean;
  className?: string;
}) {
  return (
    <button
      type="button"
      title={title}
      aria-label={title}
      onClick={onClick}
      className={`grid size-9 place-items-center rounded-md transition-colors ${
        active ? 'bg-white/15 text-strong' : 'text-normal hover:bg-white/10 hover:text-strong'
      } ${className}`}
    >
      {children}
    </button>
  );
}

export function Segmented<T extends string>({
  value,
  options,
  onChange,
}: {
  value: T;
  options: { value: T; label: ReactNode; disabled?: boolean }[];
  onChange: (v: T) => void;
}) {
  return (
    <div className="flex rounded-md bg-input p-0.5">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          disabled={o.disabled}
          onClick={() => onChange(o.value)}
          className={`flex items-center gap-1.5 rounded px-3 py-1 text-sm font-medium transition-colors disabled:opacity-40 ${
            value === o.value ? 'bg-active text-strong' : 'text-muted hover:text-normal'
          }`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}
