import { networkInterfaces } from "node:os";
import { connection } from "next/server";

// The addresses this machine answers on inside the home network, so the lobby
// can show a link that phones on the same Wi-Fi can open (localhost only works
// on the host's own computer).
export async function GET() {
  await connection();
  const addresses: string[] = [];
  for (const list of Object.values(networkInterfaces())) {
    for (const net of list ?? []) {
      if (net.family === "IPv4" && !net.internal) addresses.push(net.address);
    }
  }
  // Home networks first; virtual adapters (WSL, VPN) tend to use other ranges.
  addresses.sort((a, b) => Number(b.startsWith("192.168.")) - Number(a.startsWith("192.168.")));
  return Response.json({ addresses }, { headers: { "Cache-Control": "no-store" } });
}
