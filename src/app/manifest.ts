import type { MetadataRoute } from "next";

// Lets a phone add the game to its home screen and open it full screen, like an app.
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "ملوك الفوازير",
    short_name: "الفوازير",
    description: "سهرة فوازير مع الصحاب · Trivia night with friends",
    start_url: "/",
    display: "standalone",
    orientation: "portrait",
    background_color: "#1c0f45",
    theme_color: "#1c0f45",
    icons: [{ src: "/icon.svg", sizes: "any", type: "image/svg+xml", purpose: "any" }],
  };
}
