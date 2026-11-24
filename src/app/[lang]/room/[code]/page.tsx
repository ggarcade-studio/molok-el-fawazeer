import { Suspense } from "react";
import { OnlineRoom } from "@/components/OnlineRoom";

// The room code is only known when someone opens the link, so the page shell
// is sent first and the room fills in as soon as the code is read.
export default function Page({ params }: PageProps<"/[lang]/room/[code]">) {
  return (
    <Suspense fallback={null}>
      {params.then(({ code }) => {
        const clean = code.toUpperCase().replace(/[^A-Z]/g, "").slice(0, 4);
        return <OnlineRoom key={clean} code={clean} />;
      })}
    </Suspense>
  );
}
