import { navigate, usePath } from "../router";

// next/navigation for the Claude edition.

export function useRouter() {
  return {
    push: (path: string) => navigate(path),
    replace: (path: string) => navigate(path, true),
    back: () => history.back(),
    forward: () => history.forward(),
    refresh: () => {},
    prefetch: () => {},
  };
}

export const usePathname = (): string => usePath();

export function notFound(): never {
  throw new Error("not found");
}
