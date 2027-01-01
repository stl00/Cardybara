import {lazy,Suspense} from 'react';
import {readWalletCheck} from './walletCheck.js';
import {runtimeKind} from './runtime.js';

// The wallet check (#1618) runs only in the web wallet and only in a browser where it was switched on by hand
// (docs/WALLET_CHECK.md). Anywhere else this renders nothing, runs nothing and sends nothing. A runner that cannot load never takes the page down.
const Runner=lazy(()=>import('./WalletCheckRunner.jsx').catch(()=>({default:()=>null})));
const on=()=>{try{return runtimeKind()==='web'&&!!readWalletCheck(globalThis.localStorage);}catch{return false;}};
export default function WalletCheck(props){return on()?<Suspense fallback={null}><Runner {...props}/></Suspense>:null;}
