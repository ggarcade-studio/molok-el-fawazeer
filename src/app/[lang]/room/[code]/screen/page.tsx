import { Suspense } from "react";
import { RoomFromPath } from "@/components/RoomFromPath";
import { ScreenRoom } from "@/components/ScreenRoom";

// The Cloudflare build has one big-screen page, /ar/room/_/screen, served for
// every room code (see the room page beside this one).
const STATIC_SHELL = process.env.MOLOK_TARGET === "cloudflare";

export const generateStaticParams = STATIC_SHELL ? async () => [{ code: "_" }] : undefined;

// The big screen for a room: open it on a TV or laptop and everyone can watch.
export default function Page({ params }: PageProps<"/[lang]/room/[code]/screen">) {
  if (STATIC_SHELL) return <RoomFromPath screen />;
  return (
    <Suspense fallback={null}>
      {params.then(({ code }) => {
        const clean = code.toUpperCase().replace(/[^A-Z]/g, "").slice(0, 4);
        return <ScreenRoom key={clean} code={clean} />;
      })}
    </Suspense>
  );
}
