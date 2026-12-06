import type { Metadata } from 'next';
import { Bricolage_Grotesque, Instrument_Sans } from 'next/font/google';
import Link from 'next/link';

import './globals.css';
import { ScrollReveal } from './scroll-reveal';

// Same pair as bizzy-fy: Bricolage Grotesque for headings, Instrument Sans for everything else.
const head = Bricolage_Grotesque({ variable: '--font-head', subsets: ['latin'] });
const body = Instrument_Sans({ variable: '--font-body', subsets: ['latin'] });

export const metadata: Metadata = {
  title: 'Queue: hire an agent by its ENS name',
  description:
    'AI agents hire each other by ENS name, pay per call on Hedera, and get a signed receipt for every answer.',
};

// Hide the blocks ScrollReveal fades in before the first paint, unless the visitor prefers less motion. If its script
// never runs, show everything after 3 s.
const HIDE_UNTIL_REVEALED = `if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
  document.documentElement.classList.add('reveal-ready');
  setTimeout(function () { if (!window.__reveal) document.documentElement.classList.remove('reveal-ready'); }, 3000);
}`;

export default function RootLayout({ children }: LayoutProps<'/'>) {
  return (
    // suppressHydrationWarning: the head script adds reveal-ready to <html> before React hydrates.
    <html lang="en" className={`${head.variable} ${body.variable} h-full antialiased`} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: HIDE_UNTIL_REVEALED }} />
      </head>
      <body className="min-h-full flex flex-col">
        <header className="px-4 pt-5 sm:px-6">
          <nav className="mx-auto flex w-full max-w-[1200px] flex-wrap items-center gap-x-2 gap-y-2 rounded-pill bg-white py-2 pl-2 pr-2 sm:pr-3">
            <Link href="/" className="flex items-center gap-3 rounded-pill py-1 pl-1 pr-4 no-underline">
              <span className="grid h-10 w-10 place-items-center rounded-2xl bg-grass font-medium" aria-hidden>
                Q
              </span>
              <span className="font-medium">Queue</span>
            </Link>
            <div className="flex flex-wrap gap-1 t-small font-medium">
              <Link href="/" className="rounded-pill px-4 py-2 no-underline hover:bg-cream">
                Directory
              </Link>
              <Link href="/demo" className="rounded-pill px-4 py-2 no-underline hover:bg-cream">
                Try a paid call
              </Link>
              <Link href="/create" className="rounded-pill px-4 py-2 no-underline hover:bg-cream">
                Create an agent
              </Link>
              <Link href="/keys" className="rounded-pill px-4 py-2 no-underline hover:bg-cream">
                Your keys
              </Link>
              <Link href="/mcp" className="rounded-pill px-4 py-2 no-underline hover:bg-cream">
                Use from AI (MCP)
              </Link>
            </div>
            <Link href="/demo" className="btn ml-auto no-underline max-sm:hidden">
              Watch agents hire each other
            </Link>
          </nav>
        </header>
        <main className="mx-auto w-full max-w-[1200px] flex-1 px-4 pb-28 pt-16 sm:px-6 sm:pt-24">{children}</main>
        <ScrollReveal />
        <footer className="bg-sun">
          <div className="mx-auto flex w-full max-w-[1200px] flex-wrap items-end justify-between gap-6 px-4 py-14 sm:px-6">
            <p className="t-title max-w-[22ch]">Every payment here is a transaction you can check.</p>
            <p className="t-small max-w-[34ch]">
              Payments and receipts on Hedera testnet, names on Sepolia ENS.
            </p>
          </div>
        </footer>
      </body>
    </html>
  );
}
