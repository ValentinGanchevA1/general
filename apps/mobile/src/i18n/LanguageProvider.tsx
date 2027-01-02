import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useAppTheme } from '@/theme';
import { languageFromStorage, translator, type Language } from './translations';

const KEY = '@nexus/language';
const options = { en: 'English', bg: 'Български' } as const;

interface LanguageState {
  language: Language;
  t: (source: string) => string;
  select: (next: Language) => void;
  failed: boolean;
}

const LanguageContext = createContext<LanguageState>({
  language: 'en', t: translator('en'), select: () => undefined, failed: false,
});

export function useLanguage(): LanguageState {
  return useContext(LanguageContext);
}

export function LanguageProvider({ children }: React.PropsWithChildren): React.JSX.Element {
  const [language, setLanguage] = useState<Language>('en');
  const [failed, setFailed] = useState(false);
  const revision = useRef(0);
  const pending = useRef(Promise.resolve());

  useEffect(() => {
    let active = true;
    void AsyncStorage.getItem(KEY).then((value) => {
      if (active && revision.current === 0) setLanguage(languageFromStorage(value));
    }).catch(() => {
      if (active && revision.current === 0) setFailed(true);
    });
    return () => { active = false; };
  }, []);

  const select = useCallback((next: Language) => {
    const id = ++revision.current;
    setLanguage(next);
    setFailed(false);
    // Keep rapid changes in order, even after a failed write.
    pending.current = pending.current.then(() => AsyncStorage.setItem(KEY, next)).catch(() => {
      if (id === revision.current) setFailed(true);
    });
  }, []);

  const value = useMemo(() => ({ language, t: translator(language), select, failed }),
    [language, select, failed]);
  return <LanguageContext.Provider value={value}>{children}</LanguageContext.Provider>;
}

export function LanguagePicker(): React.JSX.Element {
  const { colors } = useAppTheme();
  const { language, select, t, failed } = useLanguage();
  return (
    <View style={styles.group} accessibilityRole="radiogroup" accessibilityLabel={t('Language')}>
      {(['en', 'bg'] as const).map((code) => {
        const selected = language === code;
        return (
          <Pressable key={code} accessibilityRole="radio" accessibilityState={{ checked: selected }}
            accessibilityLabel={options[code]} onPress={() => select(code)}
            style={[styles.choice, { borderColor: selected ? colors.textPrimary : colors.borderDefault }]}>
            <Text style={{ color: colors.textPrimary, fontWeight: selected ? '700' : '400' }}>
              {selected ? '✓ ' : ''}{options[code]}
            </Text>
          </Pressable>
        );
      })}
      {failed ? <Text accessibilityRole="alert" style={{ color: colors.danger }}>
        {t('Language preference unavailable. Select again.')}
      </Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  group: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 8, marginBottom: 16 },
  choice: { minHeight: 44, minWidth: 112, paddingHorizontal: 10, paddingVertical: 6,
    justifyContent: 'center', alignItems: 'center', borderRadius: 12, borderWidth: 1 },
});
