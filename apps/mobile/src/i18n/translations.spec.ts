import { NEXA_MAIN_TAB_ORDER, NEXA_TAB_VISUALS } from '../navigation/nexaTabIdentity';
import { languageFromStorage, translator } from './translations';

describe('NEXUS interface language', () => {
  it('only restores supported preferences', () => {
    expect(languageFromStorage('bg')).toBe('bg');
    for (const raw of [null, '', 'en', 'unknown']) expect(languageFromStorage(raw)).toBe('en');
  });

  it('localizes visible labels and screen reader descriptions independently of routes', () => {
    const bg = translator('bg');
    expect(NEXA_MAIN_TAB_ORDER.map((key) => bg(NEXA_TAB_VISUALS[key].label)))
      .toEqual(['Карта', 'Събития', 'Възможности', 'Контакти', 'Профил']);
    for (const key of NEXA_MAIN_TAB_ORDER) {
      const visual = NEXA_TAB_VISUALS[key];
      expect(bg(visual.accessibilityLabel)).toMatch(/[а-я]/i);
      expect(translator('en')(visual.label)).toBe(key);
    }
  });

  it('switches in both directions and keeps missing strings readable', () => {
    expect(translator('bg')('Settings')).toBe('Настройки');
    expect(translator('en')('Settings')).toBe('Settings');
    expect(translator('bg')('Untranslated')).toBe('Untranslated');
    expect(translator('bg')('Delete account?')).toBe('Да се изтрие ли акаунтът?');
  });
});
