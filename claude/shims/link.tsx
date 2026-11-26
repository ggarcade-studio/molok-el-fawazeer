import type { AnchorHTMLAttributes, MouseEvent, ReactNode } from "react";
import { nameFromPath, navigate } from "../router";

// next/link for the Claude edition: a plain link that moves the page itself.

type Props = Omit<AnchorHTMLAttributes<HTMLAnchorElement>, "href"> & {
  href: string;
  children?: ReactNode;
  prefetch?: unknown;
  scroll?: unknown;
  replace?: boolean;
};

export default function Link({ href, children, onClick, prefetch, scroll, replace, ...rest }: Props) {
  void prefetch;
  void scroll;
  return (
    <a
      {...rest}
      href={`#${nameFromPath(href)}`}
      onClick={(e: MouseEvent<HTMLAnchorElement>) => {
        onClick?.(e);
        if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.shiftKey) return;
        e.preventDefault();
        navigate(href, replace);
      }}
    >
      {children}
    </a>
  );
}
