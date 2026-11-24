// The few pictograms the game needs, drawn inline so they take the text colour.

type Props = { className?: string };

const base = { viewBox: "0 0 24 24", width: "1em", height: "1em", fill: "currentColor", "aria-hidden": true } as const;

export const ArrowUp = ({ className }: Props) => (
  <svg {...base} className={className}>
    <path d="M12 3.5 21.5 19h-19z" />
  </svg>
);

export const ArrowDown = ({ className }: Props) => (
  <svg {...base} className={className}>
    <path d="M12 20.5 2.5 5h19z" />
  </svg>
);

export const Crown = ({ className }: Props) => (
  <svg {...base} className={className}>
    <path d="M3.5 17 2 6.5l5.6 4.3L12 4l4.4 6.8L22 6.5 20.5 17zM3.5 18.5h17V21h-17z" />
  </svg>
);

export const Heart = ({ className }: Props) => (
  <svg {...base} className={className}>
    <path d="M12 21s-8.5-5.3-8.5-11.4A4.6 4.6 0 0 1 12 7.2a4.6 4.6 0 0 1 8.5 2.4C20.5 15.7 12 21 12 21z" />
  </svg>
);

export const SoundOn = ({ className }: Props) => (
  <svg {...base} className={className} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5z" fill="currentColor" />
    <path d="M15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11" />
  </svg>
);

export const SoundOff = ({ className }: Props) => (
  <svg {...base} className={className} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5z" fill="currentColor" />
    <path d="m16 9.5 5 5m0-5-5 5" />
  </svg>
);

export const Close = ({ className }: Props) => (
  <svg {...base} className={className} fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round">
    <path d="m6 6 12 12M18 6 6 18" />
  </svg>
);

export const Check = ({ className }: Props) => (
  <svg {...base} className={className} fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
    <path d="m5 12.5 4.5 4.5L19 7.5" />
  </svg>
);
