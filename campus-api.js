const {Pool}=require('pg');
const {randomUUID}=require('crypto');
const pool=process.env.DATABASE_URL?new Pool({connectionString:process.env.DATABASE_URL}):null;
let ready;
function init(){return ready||(ready=pool.query('CREATE TABLE IF NOT EXISTS campus_reports(id text PRIMARY KEY, kind text NOT NULL, data jsonb NOT NULL, owner text NOT NULL, created_at timestamptz DEFAULT now())').catch(e=>{ready=null;throw e}));}
module.exports=async function campus(req,res){
 const url=new URL(req.url,'http://localhost');
 if(!url.pathname.startsWith('/api/reports'))return false;
 const origin=req.headers.origin;
 if(origin==='https://airforce-subh-pandey.github.io'){res.setHeader('Access-Control-Allow-Origin',origin);res.setHeader('Vary','Origin');res.setHeader('Access-Control-Allow-Methods','GET,POST,PATCH,OPTIONS');res.setHeader('Access-Control-Allow-Headers','Content-Type');}
 const send=(code,obj)=>{res.writeHead(code,{'Content-Type':'application/json'});res.end(JSON.stringify(obj));};
 if(req.method==='OPTIONS'){res.writeHead(204);res.end();return true;}
 if(!pool){send(503,{error:'Database not configured'});return true;}
 try{
 await init();
 if(req.method==='GET'&&url.pathname==='/api/reports'){
 const {rows}=await pool.query('SELECT id,kind,data FROM campus_reports ORDER BY created_at DESC LIMIT 1000');
 send(200,rows.map(r=>{const {person,srn,...data}=r.data;return {...data,id:r.id,kind:r.kind}}));return true;
 }
 let body='';for await(const chunk of req){body+=chunk;if(body.length>32000){send(413,{error:'Too large'});return true;}}
 const x=JSON.parse(body||'{}');
 if(typeof x.owner!=='string'||x.owner.length<20||x.owner.length>100){send(400,{error:'Invalid owner'});return true;}
 if(req.method==='POST'&&url.pathname==='/api/reports'){
 if(!['lost','found'].includes(x.kind)||!x.report){send(400,{error:'Invalid report'});return true;}
 const data={};for(const k of ['person','srn','name','cat','loc','date','desc','contact']){if(typeof x.report[k]!=='string'||x.report[k].length>2000){send(400,{error:'Invalid fields'});return true;}data[k]=x.report[k];}
 if(!data.name.trim()||!data.loc.trim()){send(400,{error:'Missing fields'});return true;}
 data.status=x.kind==='lost'?'Pending':'Available';
 const id=(x.kind==='lost'?'L':'F')+'-'+randomUUID();
 await pool.query('INSERT INTO campus_reports(id,kind,data,owner) VALUES($1,$2,$3,$4)',[id,x.kind,data,x.owner]);
 send(201,{...data,id,kind:x.kind});return true;
 }
 if(req.method==='PATCH'&&url.pathname.startsWith('/api/reports/')){
 if(!['Returned','Matched'].includes(x.status)){send(400,{error:'Invalid status'});return true;}
 const result=await pool.query("UPDATE campus_reports SET data=jsonb_set(data,'{status}',to_jsonb($1::text)) WHERE id=$2 AND owner=$3 RETURNING id",[x.status,decodeURIComponent(url.pathname.slice('/api/reports/'.length)),x.owner]);
 send(result.rowCount?200:403,{ok:!!result.rowCount});return true;
 }
 send(404,{error:'Not found'});
 }catch(e){console.error('Campus request failed:',e.message);if(!res.headersSent)send(500,{error:'Unable to process request'});}
 return true;
};