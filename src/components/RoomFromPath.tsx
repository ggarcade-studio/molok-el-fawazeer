"use client";

// The room pages of the Cloudflare build. One page serves every room code (and
// one every big screen), so the code comes from the address bar
// (/ar/room/ABCD, /ar/room/ABCD/screen), not from the page's build-time
// parameters. It is read only after the page has come alive in the browser,
// because the HTML was built for the placeholder code "_".

import { usePathname } from "next/navigation";
import { useSyncExternalStore } from "react";
import { OnlineRoom } from "./OnlineRoom";
import { ScreenRoom } from "./ScreenRoom";

const noSubscribe = () => () => {};

export function RoomFromPath({ screen = false }: { screen?: boolean }) {
  const pathname = usePathname() ?? "";
  const inBrowser = useSyncExternalStore(
    noSubscribe,
    () => true,
    () => false,
  );
  if (!inBrowser) return null;
  const code = (/\/room\/([^/]+)/.exec(pathname)?.[1] ?? "").toUpperCase().replace(/[^A-Z]/g, "").slice(0, 4);
  return screen ? <ScreenRoom key={code} code={code} /> : <OnlineRoom key={code} code={code} />;
}
