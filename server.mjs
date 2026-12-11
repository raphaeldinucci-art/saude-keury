import express from "express";
import rateLimit from "express-rate-limit";
import pg from "pg";
import {createHmac, timingSafeEqual, randomBytes, createHash} from "node:crypto";
import {resolve} from "node:path";
const app=express();
app.disable("x-powered-by");
app.set("trust proxy",1);
const {DATABASE_URL,SESSION_SECRET,RENDER_EXTERNAL_URL}=process.env;
if(!DATABASE_URL||!SESSION_SECRET||SESSION_SECRET.length<32)throw Error("Configure DATABASE_URL e SESSION_SECRET (32+).");
const pool=new pg.Pool({connectionString:DATABASE_URL,max:3});
await pool.query("CREATE TABLE IF NOT EXISTS health_history (id integer PRIMARY KEY CHECK(id=1), revision integer NOT NULL, data jsonb NOT NULL, updated_at timestamptz NOT NULL DEFAULT now())");
await pool.query("CREATE TABLE IF NOT EXISTS health_history_revisions (revision integer PRIMARY KEY, data jsonb NOT NULL, saved_at timestamptz NOT NULL DEFAULT now())");
const hash=x=>createHash("sha256").update(x).digest();
const eq=(a,b)=>timingSafeEqual(hash(a),hash(b));
const sig=x=>createHmac("sha256",SESSION_SECRET).update(x).digest("hex");
const COOKIE="__Host-saude";
const token=()=>{const p=String(Date.now()+90*86400000)+"."+randomBytes(24).toString("hex");return p+"."+sig(p);};
function authorized(req){const c=(req.headers.cookie||"").split(";").map(x=>x.trim()).find(x=>x.startsWith(COOKIE+"="))?.slice(COOKIE.length+1)||"";const parts=c.split(".");return parts.length===3&&Number(parts[0])>Date.now()&&eq(sig(parts.slice(0,2).join(".")),parts[2]);}
app.use((req,res,next)=>{res.set({"X-Content-Type-Options":"nosniff","X-Frame-Options":"DENY","Referrer-Policy":"same-origin","Cache-Control":"no-store","X-Robots-Tag":"noindex, nofollow","Permissions-Policy":"camera=(self), microphone=(), geolocation=()"});next();});
app.get("/healthz",async(req,res)=>{try{await pool.query("SELECT 1");res.send("ok");}catch{res.status(503).send("unavailable");}});
app.use(express.json({limit:"2mb"}));app.use(express.urlencoded({extended:false,limit:"4kb"}));
const allowedOrigin="https://saude-keury-wvgv.onrender.com";
app.use((req,res,next)=>{
  if(!["POST","PUT","DELETE","PATCH"].includes(req.method))return next();
  const origin=req.get("origin");
  const site=req.get("sec-fetch-site");
  if(site==="cross-site" || (origin && origin!=="null" && origin!==allowedOrigin))return res.status(403).send("Origem não autorizada.");
  // The access endpoint separately verifies the private 256-bit link key.
  if(req.method==="POST" && req.path==="/api/access-link" && req.is("application/json"))return next();
  // Safari may omit Origin or send null. Only accept same-origin fetches in that case.
  if(origin===allowedOrigin || ((!origin||origin==="null") && site==="same-origin"))return next();
  return res.status(403).send("Origem não autorizada.");
});
const loginLimiter=rateLimit({windowMs:15*60*1000,limit:8,standardHeaders:true,legacyHeaders:false,message:"Muitas tentativas. Tente novamente mais tarde."});
// Only a SHA-256 digest of the high-entropy private access link is stored.
const ACCESS_DIGEST=Buffer.from("a580662b47d5b06a3e8dfbd7e6930662eaa12e31b0771c7d2dd9d6bcc5f84657","hex");
const loginPage=()=>`<!doctype html><html lang="pt-BR"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="theme-color" content="#fff"><link rel="manifest" href="/manifest.webmanifest"><link rel="apple-touch-icon" sizes="180x180" href="/apple-touch-icon.png"><title>Saúde em Dia</title><style>body{margin:0;background:#fff;color:#173327;font:16px system-ui}main{max-width:380px;margin:14vh auto;padding:24px}img{width:48px}h1{font-size:26px;margin:16px 0 4px}p{color:#607169}</style><main><img src="/icon.svg" alt=""><h1>Saúde em Dia</h1><p id="message">Abra seu link pessoal de acesso para entrar sem senha.</p></main><script>(async()=>{const key=new URLSearchParams(location.hash.slice(1)).get("acesso");if(!key)return;history.replaceState(null,"",location.pathname);const message=document.getElementById("message");message.textContent="Abrindo acesso protegido…";try{const r=await fetch("/api/access-link",{method:"POST",credentials:"same-origin",headers:{"Content-Type":"application/json"},body:JSON.stringify({key})});if(!r.ok)throw Error();location.replace("/");}catch{message.textContent="Não foi possível entrar. Abra novamente seu link pessoal de acesso.";}})();</script></html>`;
app.get("/acesso",(req,res)=>res.send(loginPage()));
app.post("/api/access-link",loginLimiter,(req,res)=>{const key=req.body?.key;if(typeof key!=="string"||key.length!==43||!timingSafeEqual(hash(key),ACCESS_DIGEST))return res.status(401).json({error:"invalid link"});res.cookie(COOKIE,token(),{secure:true,httpOnly:true,sameSite:"strict",path:"/",maxAge:90*86400000});res.json({ok:true});});
app.get(["/icon.svg","/manifest.webmanifest","/apple-touch-icon.png"],(req,res)=>res.sendFile(resolve("dist",req.path.slice(1))));
app.use((req,res,next)=>{if(authorized(req))return next();if(req.path.startsWith("/api/"))return res.status(401).json({error:"login"});if(req.method==="GET")return res.send(loginPage());res.sendStatus(401);});
app.post("/api/logout",(req,res)=>{res.clearCookie(COOKIE,{secure:true,httpOnly:true,sameSite:"strict",path:"/"});res.json({ok:true});});
app.get("/api/history",async(req,res)=>{const {rows}=await pool.query("SELECT revision,data FROM health_history WHERE id=1");res.json(rows[0]||{revision:0,data:null});});
const obj=x=>x!==null&&typeof x==="object"&&!Array.isArray(x);
const str=x=>typeof x==="string"&&x.length<=20000;
const statuses=new Set(["ok","high","low","conditional","watch","missing","neutral"]),tones=new Set(["green","orange","red","gray"]);
const mapOf=(x,f)=>obj(x)&&Object.keys(x).length<=2000&&Object.entries(x).every(([k,v])=>k.length<=250&&f(v));
const validDate=s=>typeof s==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(s)&&!Number.isNaN(Date.parse(s))&&new Date(s).toISOString().slice(0,10)===s;
const valid=d=>obj(d)&&d.schema==="saude-local-v1"&&obj(d.profile)&&str(d.profile.name)&&str(d.profile.clinicalHistory)&&Array.isArray(d.markers)&&d.markers.length<=2000&&d.markers.every(m=>obj(m)&&str(m.g)&&str(m.n)&&m.n.length<=250&&str(m.r)&&(m.guidance===undefined||str(m.guidance)))&&Array.isArray(d.history)&&d.history.length<=1000&&d.history.every(h=>obj(h)&&validDate(h.date)&&mapOf(h.values,str)&&mapOf(h.status,v=>statuses.has(v))&&mapOf(h.tone,v=>tones.has(v)));
app.put("/api/history",async(req,res)=>{const {revision,data}=req.body||{};if(!Number.isSafeInteger(revision)||revision<0||!valid(data))return res.status(400).json({error:"invalid"});const c=await pool.connect();try{await c.query("BEGIN");await c.query("SELECT pg_advisory_xact_lock(741920)");const prev=(await c.query("SELECT revision,data FROM health_history WHERE id=1")).rows[0];if((prev?.revision||0)!==revision){await c.query("ROLLBACK");return res.status(409).json({error:"conflict"});}if(prev)await c.query("INSERT INTO health_history_revisions(revision,data) VALUES($1,$2) ON CONFLICT DO NOTHING",[prev.revision,JSON.stringify(prev.data)]);await c.query("INSERT INTO health_history(id,revision,data) VALUES(1,$1,$2) ON CONFLICT(id) DO UPDATE SET revision=EXCLUDED.revision,data=EXCLUDED.data,updated_at=now()",[revision+1,JSON.stringify(data)]);await c.query("COMMIT");res.json({revision:revision+1});}catch(e){await c.query("ROLLBACK");res.status(503).json({error:"save failed"});}finally{c.release();}});
app.use(express.static(resolve("dist"),{index:"index.html"}));
app.use((req,res)=>res.status(404).send("Não encontrado."));
app.use((err,req,res,next)=>{res.status(503).json({error:"Serviço indisponível"});});
app.listen(Number(process.env.PORT||10000),"0.0.0.0");
