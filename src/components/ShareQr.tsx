"use client";

// QR codes and links for getting phones into the game: one for the site
// itself (home page) and one for a room (lobby, and mid-game for latecomers).

import QRCode from "qrcode";
import { useEffect, useState } from "react";
import { shareLinkFor } from "@/lib/share";
import { useLang } from "./Providers";

interface ShareLink {
  /** The address to hand out. Empty until worked out. */
  link: string;
  /** The same address as a QR image (a data URL). */
  qr: string;
  /** True when "localhost" was swapped for this machine's Wi-Fi address. */
  swapped: boolean;
}

/**
 * The address a phone should open for `path`. "localhost" means nothing on a
 * friend's phone, so on the host's own computer it is swapped for the
 * machine's address on the home network.
 */
export function useShareLink(path: string): ShareLink {
  const [share, setShare] = useState<ShareLink>({ link: "", qr: "", swapped: false });

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const { protocol, hostname, port, origin } = window.location;
      const fixed = shareLinkFor(path);
      let link = fixed ?? origin + path;
      let swapped = false;
      if (!fixed && ["localhost", "127.0.0.1", "[::1]"].includes(hostname)) {
        try {
          const { addresses } = await (await fetch("/api/host-info")).json();
          if (addresses?.[0]) {
            link = `${protocol}//${addresses[0]}${port ? `:${port}` : ""}${path}`;
            swapped = true;
          }
        } catch {
          // keep the localhost link
        }
      }
      const qr = await QRCode.toDataURL(link, { margin: 1, width: 360, color: { dark: "#170b38", light: "#fff6e0" } });
      if (!cancelled) setShare({ link, qr, swapped });
    })();
    return () => {
      cancelled = true;
    };
  }, [path]);

  return share;
}

const bare = (link: string) => link.replace(/^https?:\/\//, "").replace(/\/$/, "");

/** The room code, its QR code and the link to send round. */
export function Invite({ code }: { code: string }) {
  const { t } = useLang();
  const { link, qr, swapped } = useShareLink(`/room/${code}`);
  const [copied, setCopied] = useState(false);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      // clipboard blocked: the link is on screen to copy by hand
    }
  };

  const canShare = typeof navigator !== "undefined" && "share" in navigator;

  return (
    <section className="panel ticket ticket-mango text-center">
      <p className="font-bold molok:text-ink-2">{t.roomCode}</p>
      <p className="bigcode c-display molok:mt-1 classic:text-7xl molok:text-5xl classic:tracking-[0.12em]" dir="ltr">
        {code}
      </p>
      <div className="tear ticket-tear">
        {qr && <img src={qr} alt={t.roomCode} width={180} height={180} className="mx-auto molok:rounded-md molok:border-2 molok:border-ink classic:rounded-xl" />}
        <p className="mt-3 text-sm font-semibold">{t.inviteHint}</p>
        {swapped && <p className="mt-2 text-xs font-semibold molok:text-ink-2 classic:opacity-80">{t.lanHint}</p>}
        <p className="mt-1 text-sm font-bold break-all" dir="ltr">
          {bare(link)}
        </p>
        <div className="mt-3 flex flex-wrap justify-center gap-2">
          <button type="button" className="btn sm btn-ink btn-small" onClick={copy}>
            {copied ? t.copied : t.copyLink}
          </button>
          {canShare && (
            <button type="button" className="btn sm btn-ink btn-small" onClick={() => navigator.share({ title: t.title, text: t.shareText, url: link }).catch(() => {})}>
              {t.share}
            </button>
          )}
        </div>
      </div>
    </section>
  );
}

/** A small QR code for the big screen during a game, for whoever arrives late. */
export function MiniInvite({ code }: { code: string }) {
  const { t } = useLang();
  const { link, qr } = useShareLink(`/room/${code}`);
  return (
    <div className="panel mt-auto flex items-center gap-3 molok:!p-3 classic:rounded-2xl classic:bg-plum classic:p-3" data-mini-invite>
      <div className="h-24 w-24 flex-none overflow-hidden molok:rounded-md classic:rounded-lg molok:border-2 molok:border-ink molok:bg-paper classic:bg-milk">{qr && <img src={qr} alt={t.roomCode} width={96} height={96} />}</div>
      <div className="min-w-0">
        <p className="font-bold">{t.screenJoin}</p>
        <p className="text-sm molok:font-bold classic:font-semibold break-all molok:text-red classic:text-mango" dir="ltr">
          {bare(link)}
        </p>
      </div>
    </div>
  );
}

/** A QR code for the site itself, so nobody has to type the address. */
export function SiteQr() {
  const { t } = useLang();
  const { link, qr } = useShareLink("/");
  return (
    <div className="flex items-center gap-4">
      <div className="h-28 w-28 flex-none overflow-hidden molok:rounded-md classic:rounded-xl molok:border-2 molok:border-ink molok:bg-paper molok:shadow-[var(--shadow-md)] classic:bg-milk">{qr && <img src={qr} alt={t.scanTitle} width={112} height={112} />}</div>
      <div className="min-w-0">
        <h2 className="display text-2xl molok:text-gold">{t.scanTitle}</h2>
        <p className="text-sm molok:font-semibold molok:text-on-table classic:opacity-80">{t.scanHint}</p>
        <p className="mt-1 text-sm font-bold break-all molok:text-gold classic:text-mango" dir="ltr">
          {bare(link)}
        </p>
      </div>
    </div>
  );
}
