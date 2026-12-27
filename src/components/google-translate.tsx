'use client';

import { useEffect } from 'react';

export interface IndianLanguageOption {
  code: string;
  label: string;
  nativeLabel: string;
}

export const INDIAN_LANGUAGES: IndianLanguageOption[] = [
  { code: 'en', label: 'English', nativeLabel: 'English' },
  { code: 'hi', label: 'Hindi', nativeLabel: 'हिन्दी' },
  { code: 'mr', label: 'Marathi', nativeLabel: 'मराठी' },
  { code: 'bn', label: 'Bengali', nativeLabel: 'বাংলা' },
  { code: 'ta', label: 'Tamil', nativeLabel: 'தமிழ்' },
  { code: 'te', label: 'Telugu', nativeLabel: 'తెలుగు' },
  { code: 'gu', label: 'Gujarati', nativeLabel: 'ગુજરાતી' },
  { code: 'kn', label: 'Kannada', nativeLabel: 'ಕನ್ನಡ' },
  { code: 'ml', label: 'Malayalam', nativeLabel: 'മലയാളം' },
  { code: 'pa', label: 'Punjabi', nativeLabel: 'ਪੰਜਾਬੀ' },
  { code: 'or', label: 'Odia', nativeLabel: 'ଓଡ଼ିଆ' },
  { code: 'ur', label: 'Urdu', nativeLabel: 'اردو' },
];

const STORAGE_KEY = 'finsaathi_lang';
const INCLUDED_LANGUAGES = INDIAN_LANGUAGES.map((l) => l.code).join(',');

declare global {
  interface Window {
    google?: {
      translate?: {
        TranslateElement?: new (
          options: {
            pageLanguage: string;
            includedLanguages: string;
            autoDisplay: boolean;
            layout?: number;
          },
          elementId: string
        ) => unknown;
      };
    };
    googleTranslateElementInit?: () => void;
  }
}

export function getSavedLanguage(): string {
  if (typeof window === 'undefined') return 'en';
  try {
    return window.localStorage.getItem(STORAGE_KEY) || 'en';
  } catch {
    return 'en';
  }
}

function setGoogTransCookie(langCode: string): void {
  if (typeof document === 'undefined') return;
  if (langCode === 'en') {
    document.cookie = 'googtrans=; path=/; expires=Thu, 01 Jan 1970 00:00:00 GMT';
    document.cookie = `googtrans=; path=/; domain=${window.location.hostname}; expires=Thu, 01 Jan 1970 00:00:00 GMT`;
  } else {
    const val = `/en/${langCode}`;
    document.cookie = `googtrans=${val}; path=/; SameSite=Lax`;
    document.cookie = `googtrans=${val}; path=/; domain=${window.location.hostname}; SameSite=Lax`;
  }
}

export function applyGoogleTranslateLanguage(langCode: string): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(STORAGE_KEY, langCode);
  } catch {
    // Ignore storage errors
  }
  setGoogTransCookie(langCode);

  const select = document.querySelector<HTMLSelectElement>('.goog-te-combo');
  if (select) {
    select.value = langCode;
    select.dispatchEvent(new Event('change'));
    if (langCode === 'en') {
      // Reload cleanly to restore original untranslated DOM nodes
      window.location.reload();
    }
    return;
  }

  // Fallback when widget hasn't mounted its <select> yet
  window.location.reload();
}

export function GoogleTranslateLoader() {
  useEffect(() => {
    const saved = getSavedLanguage();
    if (saved && saved !== 'en') {
      setGoogTransCookie(saved);
    }

    const initWidget = () => {
      const container = document.getElementById('google_translate_element');
      if (!container || container.childElementCount > 0) return;
      if (window.google?.translate?.TranslateElement) {
        new window.google.translate.TranslateElement(
          {
            pageLanguage: 'en',
            includedLanguages: INCLUDED_LANGUAGES,
            autoDisplay: false,
          },
          'google_translate_element'
        );
      }
    };

    window.googleTranslateElementInit = initWidget;

    if (document.getElementById('google-translate-script')) {
      initWidget();
      return;
    }

    const script = document.createElement('script');
    script.id = 'google-translate-script';
    script.src =
      'https://translate.google.com/translate_a/element.js?cb=googleTranslateElementInit';
    script.async = true;
    document.body.appendChild(script);
  }, []);

  return <div id="google_translate_element" className="hidden" aria-hidden="true" />;
}
