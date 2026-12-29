// Open the bank app from the card detail on touch devices (#582).
// Only https paths that the bank itself lists in its public apple-app-site-association file; no custom schemes.
// Snapshots live in tests/fixtures/aasa/ and tests/bank-app-links.test.mjs checks every entry against them.
// Banks absent here (Amex US/HK: only a generic /go/* redirect, BOA: only /deeplink/redirect.go whose parameters are not public,
// HSBC HK, SC HK: no readable file) keep the website link.
// #758 (AASA files read signed out on 2026-12-03): Barclays /accountsummary/ and Wells Fargo /auth/login/ulink/ both land on
// the bank's sign-in page when the app is missing; Bilt /app is the app's own entry path. The manual banks without an app
// link are listed in noAppLink with the reason, and keep their sign-in page.
export const bankAppLinks={
 Chase:{url:'https://secure.chase.com/web/auth/nav',aasa:'secure.chase.com'},
 'Citi US':{url:'https://online.citi.com/US/ag/accstatement',aasa:'online.citi.com'},
 'Wells Fargo':{url:'https://connect.secure.wellsfargo.com/auth/login/ulink/',aasa:'connect.secure.wellsfargo.com'},
 Bilt:{url:'https://bilt.com/app',aasa:'bilt.com'},
 Barclays:{url:'https://www.barclaycardus.com/accountsummary/',aasa:'www.barclaycardus.com'}
};
// Why a manual bank (src/manualBanks.js) has no app link, checked 2026-12-03.
export const noAppLink={
 'Capital One':'www.capitalone.com lists only /cars for the Auto Navigator app; verified.capitalone.com has webcredentials only',
 Discover:'www.discover.com, portal.discover.com and card.discover.com list no paths',
 'U.S. Bank':'www.usbank.com lists only PayPal and /authentify/authorize OAuth paths whose parameters are not public; onlinebanking.usbank.com has no file',
 'HSBC US':'www.us.hsbc.com lists only /auth, /mAuth/getOAuthCode and /mobile-app paths whose parameters are not public (checked 2026-12-17)',
 'BOC HK':'www.bochk.com serves no apple-app-site-association file (404, checked 2026-12-22)',
 CNCBI:'not checked: www.cncbinternational.com refused automated requests on 2026-12-22',
 'Hang Seng':'www.hangseng.com serves no apple-app-site-association file (404, checked 2026-12-22)',
 Mox:'mox.com publishes app paths, but none is confirmed as an account entry (checked 2026-12-22)',
 'Citi HK':'www.citibank.com.hk serves no apple-app-site-association file (404, checked 2026-12-22)',
 'Amex UK':'not checked: Amex UK is a manual-only bank and its app link is not confirmed (#1378)',
 TD:'not checked: TD is a manual-only bank and its app link is not confirmed (#1406)'
};
export const isTouchDevice=()=>{try{return navigator.maxTouchPoints>0&&matchMedia('(pointer:coarse)').matches}catch{return false}};
export const opensBankApp=(bank,touch=isTouchDevice())=>Boolean(touch&&bankAppLinks[bank]);
export const bankLink=(bank,websiteUrls,touch=isTouchDevice())=>opensBankApp(bank,touch)?bankAppLinks[bank].url:websiteUrls[bank];
