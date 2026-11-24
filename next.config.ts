import type { NextConfig } from "next";
import { networkInterfaces } from "node:os";

// This machine's addresses on the home network, so phones on the same Wi-Fi
// can open the dev server too (`npm run dev` only trusts localhost otherwise).
const lanAddresses = Object.values(networkInterfaces())
  .flat()
  .filter((net) => net && net.family === "IPv4" && !net.internal)
  .map((net) => net!.address);

const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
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
