import { Suspense } from "react";
import { OnlineRoom } from "@/components/OnlineRoom";
import { RoomFromPath } from "@/components/RoomFromPath";

// Room codes are made up while people play, so the Cloudflare build (plain
// files, no server) cannot have a page per code. It builds one room page,
// /ar/room/_ and /en/room/_, which its Worker serves for every code, and the
// page reads the code from the address bar in the browser.
const STATIC_SHELL = process.env.MOLOK_TARGET === "cloudflare";

export const generateStaticParams = STATIC_SHELL ? async () => [{ code: "_" }] : undefined;

// The room code is only known when someone opens the link, so the page shell
// is sent first and the room fills in as soon as the code is read.
export default function Page({ params }: PageProps<"/[lang]/room/[code]">) {
  if (STATIC_SHELL) return <RoomFromPath />;
  return (
    <Suspense fallback={null}>
      {params.then(({ code }) => {
        const clean = code.toUpperCase().replace(/[^A-Z]/g, "").slice(0, 4);
        return <OnlineRoom key={clean} code={clean} />;
      })}
    </Suspense>
  );
}
