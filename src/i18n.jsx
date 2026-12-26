import React, {createContext, useContext, useEffect, useRef, useState, useSyncExternalStore} from 'react';
import {App, ConfigProvider, theme} from 'antd';
import zhCN from 'antd/locale/zh_CN';
import zhTW from 'antd/locale/zh_TW';
import enUS from 'antd/locale/en_US';
import {activateLanguage, normalizeLanguage, initialLanguage, LANGUAGES} from './i18n-core';
import {subscribeSystemDark, systemPrefersDark} from './colorScheme';
import {usePhone} from './usePhone';
import {withPhoneSwitch} from './switchTheme';
export {t, tx, currentLanguage, ruleField, formatNumber, formatDateTime,formatReadDate} from './i18n-core';
const locales = {'zh-CN':zhCN, 'zh-TW':zhTW, 'en-US':enUS};
const LanguageContext = createContext(null);
const STORAGE_KEY = 'cardybara-language';
const LIGHT_THEME = {algorithm:theme.defaultAlgorithm};
// The dark algorithm's selected-menu text reads at only 2.5:1 on its own highlight.
const DARK_THEME = {algorithm:theme.darkAlgorithm, components:{Menu:{itemSelectedColor:'#65a9f3'}}};
export function I18nProvider({children}) {
  // A detected language is not saved: only a saved or chosen one is, so the phone's setting keeps deciding until the user picks.
  const persist = useRef(false);
  const [language, setLanguage] = useState(() => {
    let saved = null;
    try { saved = localStorage.getItem(STORAGE_KEY); } catch { /* No storage: the browser's language decides. */ }
    persist.current = LANGUAGES.includes(saved);
    return initialLanguage(saved, globalThis.navigator?.languages);
  });
  const dark = useSyncExternalStore(subscribeSystemDark, systemPrefersDark, () => false);
  const phone = usePhone();
  activateLanguage(language);
  useEffect(() => {
    if (persist.current) try { localStorage.setItem(STORAGE_KEY, language); } catch { /* Language still works when storage is unavailable. */ }
    document.documentElement.lang = language;
    document.title = language === 'en-US' ? 'Cardybara' : 'Cardybara · 卡疲扒拉';
  }, [language]);
  return <LanguageContext.Provider value={{language, setLanguage:value=>{persist.current=true;setLanguage(normalizeLanguage(value));}}}>
    <ConfigProvider locale={locales[language]} theme={withPhoneSwitch(dark ? DARK_THEME : LIGHT_THEME, phone)}><App>{children}</App></ConfigProvider>
  </LanguageContext.Provider>;
}
export function useI18n() { return useContext(LanguageContext); }
