import { createContext, useContext } from 'react';
import { translator, type Language } from './translations';

interface LanguageState {
  language: Language;
  t: (source: string) => string;
  select: (next: Language) => void;
  failed: boolean;
}

export const LanguageContext = createContext<LanguageState>({
  language: 'en', t: translator('en'), select: () => undefined, failed: false,
});

export function useLanguage(): LanguageState {
  return useContext(LanguageContext);
}

