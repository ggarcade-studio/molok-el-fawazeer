import { imageFor } from "@/lib/server/images";

// A photo for a picture question, under an address that says nothing about
// who or what is in it.
export async function GET(_request: Request, ctx: RouteContext<"/api/img/[key]">) {
  const { key } = await ctx.params;
  const photo = await imageFor(key);
  if (!photo) return new Response(null, { status: 404 });
  return new Response(new Uint8Array(photo.body), {
    headers: { "Content-Type": photo.type, "Cache-Control": "private, max-age=3600", "X-Content-Type-Options": "nosniff", "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'" },
  });
}
