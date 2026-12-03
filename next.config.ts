import type { NextConfig } from "next";
import { networkInterfaces } from "node:os";

// `MOLOK_TARGET=cloudflare next build` makes the Cloudflare version: plain
// files in out/ that Cloudflare serves for free, while a small Worker
// (cloudflare/src/) answers /api and runs each room in a Durable Object. A
// static export needs Cache Components and partial prefetching off, and it
// cannot hold route handlers or the proxy, so only .tsx files count as pages
// there: that leaves out every route.ts and proxy.ts, whose work the Worker
// does instead. Next's own type check is skipped in that build, because the
// left-out route handlers name route types it no longer generates; `npm run
// typecheck` checks everything. Without the variable, the build is the Node
// server as before.
const cloudflare = process.env.MOLOK_TARGET === "cloudflare";

// This machine's addresses on the home network, so phones on the same Wi-Fi
// can open the dev server too (`npm run dev` only trusts localhost otherwise).
const lanAddresses = Object.values(networkInterfaces())
  .flat()
  .filter((net) => net && net.family === "IPv4" && !net.internal)
  .map((net) => net!.address);

const nextConfig: NextConfig = {
  // The Docker image runs Next's minimal standalone server (see Dockerfile).
  output: cloudflare ? "export" : process.env.MOLOK_STANDALONE ? "standalone" : undefined,
  ...(cloudflare && { pageExtensions: ["tsx"], typescript: { ignoreBuildErrors: true } }),
  // Read by the room pages and the room's live feed, baked in at build time.
  env: { MOLOK_TARGET: cloudflare ? "cloudflare" : "node" },
  // What the server remembers lives in data/ at run time; it is never part of a build.
  outputFileTracingExcludes: { "*": ["./data/**/*"] },
  cacheComponents: !cloudflare,
  partialPrefetching: !cloudflare,
  // The dev badge would sit on top of the game's own buttons on a phone.
  devIndicators: false,
  // Tunnels used to play with friends who are somewhere else.
  allowedDevOrigins: [...lanAddresses, "*.trycloudflare.com", "*.ngrok-free.app", "*.ngrok.app"],
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
