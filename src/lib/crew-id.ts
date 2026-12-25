// A crew's code: ten hex digits, made at random. It is the only way in: the
// server never lists crews, so whoever has the code (the phone that made the
// crew, and anyone its owner gave it to) sees the crew, and nobody else does.

const CREW_ID = /^[0-9a-f]{10}$/;

export const isCrewId = (id: unknown): id is string => typeof id === "string" && CREW_ID.test(id);

export function newCrewId(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(5)), (b) => b.toString(16).padStart(2, "0")).join("");
}

/** The crew a request names. One that names none gets a new one, which nobody shares. */
export const crewIdFrom = (id: unknown): string => (isCrewId(id) ? id : newCrewId());

/** How a code is shown: "A3F91-C2B77". */
export const showCrewCode = (id: string) => `${id.slice(0, 5)}-${id.slice(5)}`.toUpperCase();

/** A code as someone types it (any case, with or without the dash, O for 0, I or L for 1). Null when it is not one. */
export function readCrewCode(typed: string): string | null {
  const id = typed
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "")
    .replace(/o/g, "0")
    .replace(/[il]/g, "1");
  return isCrewId(id) ? id : null;
}

/** The crews a phone says are its own: at most this many are kept. */
export const MAX_MY_CREWS = 12;

/** The cookie the server gives a phone with its crews' codes, the chosen one first, so a browser that clears the page's storage does not lose them. */
export const CREW_COOKIE = "molok-crews";
export const crewCookie = (ids: string[], secure: boolean) =>
  `${CREW_COOKIE}=${ids.slice(0, MAX_MY_CREWS).join(".")}; Path=/; Max-Age=34560000; SameSite=Lax${secure ? "; Secure" : ""}`;

/** The crews in a page's or a request's cookies, the chosen one first. */
export const crewsInCookie = (cookies: string | null | undefined) =>
  crewIdsIn(
    (cookies ?? "")
      .split(";")
      .map((part) => part.trim())
      .find((part) => part.startsWith(`${CREW_COOKIE}=`))
      ?.slice(CREW_COOKIE.length + 1),
    ".",
  );

/** The valid codes in a list as a request or a cookie carries it, each once. */
export const crewIdsIn = (list: string | null | undefined, separator: string) => [...new Set((list ?? "").split(separator).filter(isCrewId))].slice(0, MAX_MY_CREWS);
