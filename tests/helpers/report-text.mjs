// The report's own timestamps can match a synthetic amount by chance (27.301Z holds "27.30").
const ISO=/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?Z$/;
export const reportText=report=>JSON.stringify(report,(key,value)=>(key==='createdAt'||key==='capturedAt')&&ISO.test(value)?'[time]':value);
