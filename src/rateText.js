import {t} from './i18n-core.js';
/** One earning rate in its rule's own unit; units are never converted. */
export const rateText=r=>r.unit==='cashback-percent'?`${r.multiplier}%`:r.unit==='HKD-per-mile'?`HK$${r.multiplier} / ${t('里数')}`:r.unit==='points-per-HKD'?`${r.multiplier} / HK$1`:r.unit==='points-per-CAD'?`${r.multiplier} / CA$1`:`${r.multiplier}×`;
