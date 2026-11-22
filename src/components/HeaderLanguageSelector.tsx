import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, Globe, Search, X } from 'lucide-react';
import {
  SITE_LANGUAGES,
  ensureGoogleTranslateLoaded,
  getActiveSiteLanguage,
  switchSiteLanguage,
} from '../lib/googleTranslate';

export function HeaderLanguageSelector() {
  const [activeCode, setActiveCode] = useState<string>(() => getActiveSiteLanguage());
  const [menuOpen, setMenuOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [switching, setSwitching] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);

  const activeLanguage = useMemo(
    () => SITE_LANGUAGES.find((lang) => lang.code === activeCode) || SITE_LANGUAGES[0],
    [activeCode]
  );

  const filteredLanguages = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return SITE_LANGUAGES;
    return SITE_LANGUAGES.filter(
      (l) =>
        l.label.toLowerCase().includes(q) ||
        l.englishName.toLowerCase().includes(q) ||
        l.shortCode.toLowerCase().includes(q)
    );
  }, [searchQuery]);

  // Keep Google Translate ready if a non-English language is already active
  useEffect(() => {
    if (activeCode !== 'en') {
      ensureGoogleTranslateLoaded();
    }
  }, [activeCode]);

  // Close dropdown on outside click or Escape
  useEffect(() => {
    if (!menuOpen) return;

    const handlePointerDown = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setMenuOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setMenuOpen(false);
      }
    };

    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [menuOpen]);

  const handleSelectLanguage = async (code: string) => {
    setMenuOpen(false);
    setSearchQuery('');
    if (code === activeCode) return;

    setActiveCode(code);
    setSwitching(true);
    try {
      await switchSiteLanguage(code);
    } finally {
      setSwitching(false);
    }
  };

  return (
    <div ref={containerRef} translate="no" className="notranslate relative shrink-0">
      <button
        type="button"
        onClick={() => setMenuOpen((prev) => !prev)}
        aria-expanded={menuOpen}
        aria-haspopup="dialog"
        aria-label="Change website language"
        className="inline-flex items-center gap-1.5 h-10 px-2.5 sm:px-3 border border-[#D6DAE2] bg-white hover:border-[#0B172A] text-[#0B172A] text-xs font-medium transition-colors cursor-pointer whitespace-nowrap"
      >
        <Globe className="w-3.5 h-3.5 text-[#997837] shrink-0" />
        <span className="font-mono text-[11px] font-semibold tracking-wider text-[#0B172A]">
          {switching ? '...' : activeLanguage.shortCode}
        </span>
        <ChevronDown
          className={`w-3.5 h-3.5 text-[#4A5260] shrink-0 transition-transform duration-150 ${
            menuOpen ? 'rotate-180' : ''
          }`}
        />
      </button>

      {menuOpen && (
        <div
          role="dialog"
          aria-label="Select website language"
          className="absolute top-full right-0 mt-2 z-50 w-[280px] sm:w-[328px] max-w-[calc(100vw-2rem)] bg-[#FCFBF8] text-[#0B172A] border border-[#D6DAE2] shadow-[0_18px_42px_rgba(6,14,28,0.16)]"
        >
          <div className="px-4 py-3 border-b border-[#E5E8EE] bg-[#F9F7F2] flex items-center justify-between gap-2">
            <div>
              <div className="text-[10px] uppercase tracking-[0.18em] text-[#997837] font-semibold">
                Language Preference
              </div>
              <div className="text-xs text-[#4A5260] mt-0.5">
                Current: <span className="font-semibold text-[#0B172A]">{activeLanguage.label}</span>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setMenuOpen(false)}
              aria-label="Close language selector"
              className="w-7 h-7 inline-flex items-center justify-center border border-[#D6DAE2] bg-white text-[#4A5260] hover:text-[#0B172A] cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="p-2.5 border-b border-[#E5E8EE] bg-white">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-[#8E99AA] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search language..."
                className="w-full pl-8 pr-3 py-1.5 text-xs bg-[#FCFBF8] border border-[#D6DAE2] text-[#0B172A] placeholder:text-[#8E99AA] focus:outline-none focus:border-[#0B172A]"
              />
            </div>
          </div>

          <div className="max-h-60 overflow-y-auto p-1.5 grid grid-cols-2 gap-1 bg-[#FCFBF8]">
            {filteredLanguages.length === 0 ? (
              <div className="col-span-2 py-5 text-center text-xs text-[#4A5260]">
                No matching language found.
              </div>
            ) : (
              filteredLanguages.map((lang) => {
                const isSelected = lang.code === activeCode;
                return (
                  <button
                    key={lang.code}
                    type="button"
                    onClick={() => handleSelectLanguage(lang.code)}
                    className={`w-full px-2.5 py-2 text-left flex items-center justify-between gap-2 border transition-colors cursor-pointer ${
                      isSelected
                        ? 'bg-[#0B172A] text-[#FCFBF8] border-[#0B172A]'
                        : 'bg-white text-[#1C2026] border-transparent hover:border-[#D6DAE2] hover:bg-[#F9F7F2]'
                    }`}
                  >
                    <span className="min-w-0 flex items-center gap-2">
                      <span
                        className={`font-mono text-[10px] font-semibold shrink-0 ${
                          isSelected ? 'text-[#C9A968]' : 'text-[#997837]'
                        }`}
                      >
                        {lang.shortCode}
                      </span>
                      <span className="text-xs font-medium truncate">{lang.label}</span>
                    </span>
                    {isSelected && <Check className="w-3.5 h-3.5 text-[#C9A968] shrink-0" />}
                  </button>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
}
