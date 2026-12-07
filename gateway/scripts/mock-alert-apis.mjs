// Loopback stand-in for the two APIs the alert check and the weekly report call (#991): the Analytics Engine SQL API
// and the GitHub issue endpoints. Synthetic numbers and an in-memory issue list only. Each request is recorded as
// method, path and the names of its headers, never a header value.
import {createServer} from 'node:http';
import {HOUR_SQL,ACCOUNTS_SQL} from '../src/alerts.js';

// One breached signal (errors: a quarter of the last hour's turns failed) and one clean one (accounts: no 5xx). Every
// other query answers no rows.
const ROWS=new Map([[HOUR_SQL,[{turns:40,errors:10,repaired:0,fallbacks:0}]],[ACCOUNTS_SQL,[{requests:100,server_errors:0}]]]);

/** Listens on a free 127.0.0.1 port. issues: open issues to start with, as {title, labels}. */
export async function startMockApis({issues=[]}={}){
 const mock={requests:[],issues:[],comments:[],queries:[]};
 const add=({title,body='',labels=[]})=>{const issue={number:mock.issues.length+1,title,body,labels,state:'open',comments:0,updated_at:new Date().toISOString()};mock.issues.push(issue);return issue;};
 issues.forEach(add);
 const view=i=>({...i,labels:i.labels.map(name=>({name}))});
 const answer=(method,url,headers,text)=>{
  if(!headers.authorization?.startsWith('Bearer '))return [401,{message:'no authorization'}];
  if(/^\/client\/v4\/accounts\/[^/]+\/analytics_engine\/sql$/.test(url.pathname)){
   if(method!=='POST'||!text.startsWith('SELECT ')||!text.endsWith(' FORMAT JSON'))return [400,{message:'not a query'}];
   mock.queries.push(text);
   return [200,{data:ROWS.get(text)||[]}];
  }
  const m=url.pathname.match(/^\/repos\/stl00\/Cardybara\/issues(?:\/(\d+))?(\/comments)?$/);
  if(!m)return [404,{message:'not found'}];
  // GitHub refuses a request without a User-Agent, and workerd adds none of its own.
  if(!headers['user-agent'])return [403,{message:'no user agent'}];
  let json=null;
  if(method==='POST'||method==='PATCH'){
   if(!headers['content-type']?.startsWith('application/json'))return [415,{message:'not JSON'}];
   try{json=JSON.parse(text);}catch{return [400,{message:'not JSON'}];}
  }
  const filled=v=>typeof v==='string'&&v.length>0;
  const issue=m[1]&&mock.issues.find(i=>i.number===Number(m[1]));
  if(m[1]&&!issue)return [404,{message:'no such issue'}];
  if(!m[1]&&!m[2]&&method==='GET'){
   const label=url.searchParams.get('labels'),page=Number(url.searchParams.get('page')||1),per=Number(url.searchParams.get('per_page')||30);
   return [200,mock.issues.filter(i=>i.state==='open'&&(!label||i.labels.includes(label))).slice((page-1)*per,page*per).map(view)];
  }
  if(!m[1]&&!m[2]&&method==='POST')return filled(json?.title)&&filled(json.body)&&Array.isArray(json.labels)?[201,view(add(json))]:[422,{message:'invalid issue'}];
  if(issue&&m[2]&&method==='GET'){
   const page=Number(url.searchParams.get('page')||1),per=Number(url.searchParams.get('per_page')||30);
   return [200,mock.comments.filter(c=>c.number===issue.number).slice((page-1)*per,page*per)];
  }
  if(issue&&m[2]&&method==='POST'){
   if(!filled(json?.body))return [422,{message:'invalid comment'}];
   const comment={number:issue.number,body:json.body};mock.comments.push(comment);issue.comments++;issue.updated_at=new Date().toISOString();
   return [201,comment];
  }
  if(issue&&!m[2]&&method==='PATCH'){
   if(json?.state!=='closed')return [422,{message:'invalid change'}];
   issue.state='closed';
   return [200,view(issue)];
  }
  return [404,{message:'not found'}];
 };
 const server=createServer((request,response)=>{
  const chunks=[];
  request.on('data',c=>chunks.push(c));
  request.on('end',()=>{
   const url=new URL(request.url,'http://127.0.0.1');
   const [status,body]=answer(request.method,url,request.headers,Buffer.concat(chunks).toString('utf8'));
   mock.requests.push({method:request.method,path:url.pathname+url.search,headers:Object.keys(request.headers).sort(),status});
   response.writeHead(status,{'content-type':'application/json'});response.end(JSON.stringify(body));
  });
 });
 await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
 mock.url=`http://127.0.0.1:${server.address().port}`;
 mock.close=()=>new Promise(resolve=>{server.close(()=>resolve());server.closeAllConnections();});
 return mock;
}
