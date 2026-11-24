import { Suspense } from "react";
import { ScreenRoom } from "@/components/ScreenRoom";

// The big screen for a room: open it on a TV or laptop and everyone can watch.
export default function Page({ params }: PageProps<"/[lang]/room/[code]/screen">) {
  return (
    <Suspense fallback={null}>
      {params.then(({ code }) => {
        const clean = code.toUpperCase().replace(/[^A-Z]/g, "").slice(0, 4);
        return <ScreenRoom key={clean} code={clean} />;
      })}
    </Suspense>
  );
}
