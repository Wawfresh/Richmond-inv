const TELEGRAM_HANDLE = '@Rmigsuport';
const TELEGRAM_URL = 'https://t.me/Rmigsuport';

function TelegramMark({ className = 'w-4 h-4' }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      className={className}
    >
      <path
        d="M21.2 4.35L2.95 11.42C1.7 11.92 1.71 12.62 2.72 12.93L7.41 14.39L18.25 7.55C18.76 7.24 19.23 7.41 18.84 7.75L10.06 15.67H10.05L10.06 15.68L9.74 20.51C10.21 20.51 10.42 20.29 10.69 20.03L12.96 17.82L17.69 21.31C18.56 21.79 19.19 21.54 19.41 20.5L22.52 5.83C22.84 4.56 22.03 3.98 21.2 4.35Z"
        fill="currentColor"
      />
    </svg>
  );
}

/**
 * Floating Telegram Support button anchored on the bottom-left.
 * Pass sidebarOffset={true} inside the Investor Portal so it clears the desktop left sidebar cleanly.
 */
export function TelegramSupportFloat({ sidebarOffset = false }: { sidebarOffset?: boolean }) {
  return (
    <div
      translate="no"
      className={`notranslate no-print fixed bottom-4 left-4 sm:bottom-6 z-30 max-w-[calc(100vw-2rem)] ${
        sidebarOffset ? 'lg:left-[276px]' : 'sm:left-6'
      }`}
    >
      <a
        href={TELEGRAM_URL}
        target="_blank"
        rel="noopener noreferrer"
        aria-label={`Telegram Support ${TELEGRAM_HANDLE}`}
        className="inline-flex items-center gap-2 px-3.5 py-2.5 bg-[#0B172A] text-[#FCFBF8] border border-[#2A4166] shadow-[0_12px_30px_rgba(6,14,28,0.22)] hover:bg-[#132542] transition-colors whitespace-nowrap"
      >
        <TelegramMark className="w-4 h-4 text-[#C9A968] shrink-0" />
        <span className="text-xs font-medium text-[#E5E8EE]">Telegram Support</span>
        <span className="hidden sm:inline font-mono text-xs font-semibold text-[#C9A968]">{TELEGRAM_HANDLE}</span>
      </a>
    </div>
  );
}
