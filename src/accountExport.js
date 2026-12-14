// "Download what the server holds" (stl00/Cardybara#802): the account export the gateway answers at GET /v2/account/export,
// saved as a local JSON file. The file name carries the date only, never the email. No platform API is needed.

import {saveFile} from './saveFile.js';

const pad=n=>String(n).padStart(2,'0');
/** The account export file name, ending in the local date (year-month-day) and `.json`. */
export const accountExportFileName=(d=new Date())=>`cardybara-account-export-${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())}.json`;

/** Saves `value` as pretty-printed JSON under `name` through `saveFile`; resolves to what `saveFile` did. */
export const saveJsonFile=(name,value,opts)=>saveFile(name,new Blob([JSON.stringify(value,null,2)+'\n'],{type:'application/json'}),opts);
