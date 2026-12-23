import { createServer } from "node:http";
import { readFileSync, writeFileSync } from "node:fs";
import { timingSafeEqual } from "node:crypto";
import { parseConfig } from "./config.js";

const MAX_BODY = 1_000_000;

function tokenOk(given: string | undefined, token: string): boolean {
  const a = Buffer.from(given ?? "");
  const b = Buffer.from(token);
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * Tiny config editor. Serves one HTML page and GET/PUT /api/config on the raw config.json.
 * Edits are validated with the same parser the worker uses, then written in place
 * (config.json is bind-mounted, so rename-based atomic writes are not possible).
 */
export function startWeb(port: number, configPath: string, token: string | undefined, log: (...a: unknown[]) => void) {
  const server = createServer((req, res) => {
    const send = (code: number, body: string, type = "application/json") => {
      res.writeHead(code, { "content-type": `${type}; charset=utf-8`, "cache-control": "no-store", "x-content-type-options": "nosniff" });
      res.end(body);
    };
    const err = (code: number, message: string) => send(code, JSON.stringify({ error: message }));
    const url = new URL(req.url ?? "/", "http://x");

    if (req.method === "GET" && url.pathname === "/") return send(200, PAGE, "text/html");
    if (url.pathname !== "/api/config") return err(404, "not found");

    if (token && !tokenOk(req.headers["x-token"] as string | undefined, token)) return err(401, "unauthorized");

    if (req.method === "GET") {
      try { return send(200, readFileSync(configPath, "utf8")); } catch (e: any) { return err(500, e.message); }
    }
    if (req.method !== "PUT") return err(405, "method not allowed");

    // Block cross-site writes: JSON content type forces a CORS preflight, and Origin must match Host.
    if (!String(req.headers["content-type"]).startsWith("application/json")) return err(415, "json only");
    const origin = req.headers.origin;
    if (origin && new URL(origin).host !== req.headers.host) return err(403, "bad origin");

    let body = "";
    let tooBig = false;
    req.on("data", (c) => {
      body += c;
      if (body.length > MAX_BODY) { tooBig = true; req.destroy(); }
    });
    req.on("end", () => {
      if (tooBig) return;
      try {
        const raw = JSON.parse(body);
        parseConfig(raw); // throws with a readable message if invalid
        writeFileSync(configPath, JSON.stringify(raw, null, 2) + "\n");
        log("config saved from web page");
        send(200, JSON.stringify({ ok: true }));
      } catch (e: any) {
        err(400, e.message);
      }
    });
  });
  server.on("error", (e) => log("web server error:", e.message));
  const host = process.env.WEB_HOST || "0.0.0.0";
  server.listen(port, host, () => log(`config page listening on :${port}${token ? " (token required)" : " (no token)"}`));
}

const PAGE = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Tweet watcher config</title>
<style>
:root{--bg:#fff;--fg:#1a1a1a;--mut:#666;--card:#f5f5f7;--line:#d8d8de;--acc:#2563eb;--bad:#c62828;--ok:#2e7d32}
@media(prefers-color-scheme:dark){:root{--bg:#141416;--fg:#eee;--mut:#9a9aa3;--card:#1e1e22;--line:#34343b;--acc:#6ea0ff;--bad:#ff6b6b;--ok:#6fcf7f}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--fg);font:15px/1.4 system-ui,sans-serif}
main{max-width:760px;margin:0 auto;padding:16px}h1{font-size:20px;margin:8px 0 4px}h2{font-size:15px;margin:0 0 8px}
.hint{color:var(--mut);font-size:13px;margin:0 0 12px}
.card{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:12px;margin:0 0 12px}
.row{display:flex;gap:8px;align-items:center;flex-wrap:wrap}.row+.row{margin-top:8px}
input[type=text],input[type=number],select{background:var(--bg);color:var(--fg);border:1px solid var(--line);border-radius:6px;padding:6px 8px;font:inherit;min-width:0}
input[type=text]{flex:1 1 140px}input[type=number]{width:90px}
button{background:var(--bg);color:var(--fg);border:1px solid var(--line);border-radius:6px;padding:6px 10px;font:inherit;cursor:pointer}
button.p{background:var(--acc);color:#fff;border-color:var(--acc)}button.x{color:var(--bad)}
.handle{font-weight:600;flex:1 1 140px}.chips{display:flex;gap:6px;flex-wrap:wrap}
.chip{display:inline-flex;align-items:center;gap:4px;border:1px solid var(--line);background:var(--bg);border-radius:999px;padding:2px 4px 2px 8px}
.chip.off span{text-decoration:line-through;color:var(--mut)}.chip button{border:0;padding:0 5px;background:none}
label{display:inline-flex;gap:4px;align-items:center}
#bar{position:sticky;bottom:0;background:var(--bg);border-top:1px solid var(--line);padding:10px 16px;display:flex;gap:10px;align-items:center}
#msg.err{color:var(--bad)}#msg.ok{color:var(--ok)}
</style></head><body><main>
<h1>Tweet watcher</h1>
<p class="hint">Changes apply on the next poll after you press Save. Keywords: plain text or <code>/regex/</code>. Click a keyword to switch it off.</p>
<div id="app"></div>
</main>
<div id="bar"><button class="p" id="save">Save</button><button id="reload">Discard changes</button><span id="msg"></span></div>
<script>
let cfg=null,token=localStorage.getItem("token")||"";
const $=(t,p={},...k)=>{const e=document.createElement(t);for(const[a,v]of Object.entries(p)){if(a==="class")e.className=v;else if(a.startsWith("on"))e.addEventListener(a.slice(2),v);else if(v!==undefined)e[a]=v}e.append(...k.filter(x=>x!=null));return e};
const msg=(t,c="")=>{const m=document.getElementById("msg");m.textContent=t;m.className=c};
async function api(method,body){
  const r=await fetch("/api/config",{method,headers:{"content-type":"application/json","x-token":token},body:body&&JSON.stringify(body)});
  if(r.status===401){token=prompt("Access token")||"";localStorage.setItem("token",token);return api(method,body)}
  const j=await r.json();if(!r.ok)throw new Error(j.error||r.statusText);return j}
const kwText=k=>typeof k==="string"?k:k.text, kwOn=k=>typeof k==="string"||k.enabled!==false;
const setKw=(t,on)=>on?t:{text:t,enabled:false};

function keywordEditor(list,onChange){
  const box=$("div");
  const draw=()=>{
    box.replaceChildren();
    const chips=$("div",{class:"chips"});
    list.forEach((k,i)=>{
      const t=kwText(k),on=kwOn(k);
      chips.append($("span",{class:"chip"+(on?"":" off"),title:on?"Click to disable":"Click to enable"},
        $("span",{onclick:()=>{list[i]=setKw(t,!on);draw()},style:"cursor:pointer"},t),
        $("button",{textContent:"×",title:"Remove",onclick:()=>{list.splice(i,1);draw()}})));
    });
    const inp=$("input",{type:"text",placeholder:"add keyword, press Enter"});
    const add=()=>{const v=inp.value.trim();if(v){list.push(v);draw();box.querySelector("input").focus()}};
    inp.addEventListener("keydown",e=>{if(e.key==="Enter"){e.preventDefault();add()}});
    box.append(chips,$("div",{class:"row"},inp,$("button",{textContent:"Add",onclick:add})));
  };
  draw();return box;
}

function wholeWordSelect(obj,key,defLabel){
  const s=$("select",{},$("option",{value:"",textContent:defLabel}),$("option",{value:"true",textContent:"whole words"}),$("option",{value:"false",textContent:"substring"}));
  s.value=obj[key]===undefined?"":String(obj[key]);
  s.onchange=()=>{if(s.value==="")delete obj[key];else obj[key]=s.value==="true"};
  return s;
}

function render(){
  const app=document.getElementById("app");app.replaceChildren();
  cfg.accounts=cfg.accounts||[];
  cfg.accounts.forEach((a,i)=>{
    a.keywords=a.keywords||[];
    app.append($("div",{class:"card"},
      $("div",{class:"row"},
        $("span",{class:"handle",textContent:"@"+a.handle}),
        $("label",{},$("input",{type:"checkbox",checked:a.enabled!==false,onchange:e=>{a.enabled=e.target.checked}}),"enabled"),
        wholeWordSelect(a,"wholeWord","match: default"),
        $("button",{class:"x",textContent:"Remove",onclick:()=>{if(confirm("Remove @"+a.handle+"?")){cfg.accounts.splice(i,1);render()}}})),
      $("div",{class:"row"},keywordEditor(a.keywords))));
  });
  const h=$("input",{type:"text",placeholder:"new account handle (without @)"});
  const addAcc=()=>{const v=h.value.trim().replace(/^@/,"");
    if(!v)return;if(cfg.accounts.some(a=>a.handle.toLowerCase()===v.toLowerCase()))return msg("Already added","err");
    cfg.accounts.push({handle:v,keywords:[]});render()};
  h.addEventListener("keydown",e=>{if(e.key==="Enter")addAcc()});
  app.append($("div",{class:"card"},$("h2",{textContent:"Add account"}),$("div",{class:"row"},h,$("button",{textContent:"Add",onclick:addAcc}))));

  if(cfg.list){
    cfg.list.defaultKeywords=cfg.list.defaultKeywords||[];
    const iv=$("input",{type:"number",min:20,value:cfg.list.pollIntervalSec??45,onchange:e=>{cfg.list.pollIntervalSec=Number(e.target.value)}});
    app.append($("div",{class:"card"},$("h2",{textContent:"List default rule"}),
      $("p",{class:"hint",textContent:"Applies to list members that have no account entry above. List "+cfg.list.id}),
      $("div",{class:"row"},wholeWordSelect(cfg.list,"defaultWholeWord","match: default"),$("label",{},"poll every",iv,"s")),
      $("div",{class:"row"},keywordEditor(cfg.list.defaultKeywords))));
  }
}
async function load(){try{cfg=await api("GET");render();msg("")}catch(e){msg(e.message,"err")}}
document.getElementById("save").onclick=async()=>{try{await api("PUT",cfg);msg("Saved","ok")}catch(e){msg(e.message,"err")}};
document.getElementById("reload").onclick=load;
load();
</script></body></html>`;
