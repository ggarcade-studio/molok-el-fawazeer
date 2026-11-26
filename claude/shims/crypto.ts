// node:crypto for the Claude edition: the little the room code uses (random ids).

export function randomBytes(n: number) {
  const bytes = crypto.getRandomValues(new Uint8Array(n));
  return {
    toString(encoding: "hex" | "base64url" = "hex") {
      if (encoding === "hex") return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
      return btoa(String.fromCharCode(...bytes))
        .replace(/\+/g, "-")
        .replace(/\//g, "_")
        .replace(/=+$/, "");
    },
  };
}

export const randomUUID = () => crypto.randomUUID();
