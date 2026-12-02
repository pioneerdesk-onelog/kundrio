import { db } from "@/lib/db";
import { env } from "@/lib/env";

// Einbett-Skript für externe Websites (z. B. onelog.pro):
//   <script defer src="https://<crm>/api/a/script.js?ws=onelog"></script>
// Ohne Cookies, ohne localStorage oder anderen Zugriff auf das Endgerät (§ 25 TDDDG). Conversions: window.pdTrack("newsletter").
// Gesendet wird nur Herkunft + Pfad + utm_*-Parameter (nie andere Query-Teile wie Tokens), Referrer nur als Herkunft.
// Eigene Besuche erkennt der Server (angemeldet im CRM oder aus den eigenen Netzen, ANALYTICS_INTERNAL_IPS).
// Optional am Script-Tag: data-include="/,/preise,/blog/" (nur diese Pfade bzw. Präfixe mit „/“ am Ende)
//                         data-exclude="/app/,/konto/" (diese nie zählen; hat Vorrang)

export async function GET(req: Request) {
  const slug = new URL(req.url).searchParams.get("ws") ?? "";
  const ws = /^[a-z0-9-]{1,60}$/.test(slug) ? await db.workspace.findUnique({ where: { slug }, select: { slug: true } }) : null;
  if (!ws) return new Response("/* unbekannter Sub-Account */", { status: 404, headers: { "content-type": "application/javascript; charset=utf-8" } });

  const endpoint = `${new URL(env.appUrl()).origin}/api/a/collect`;
  const js = `(function(){"use strict";try{
var E=${JSON.stringify(endpoint)},W=${JSON.stringify(ws.slug)},first=true,last=null,S=document.currentScript;
function list(a){var v=S&&S.getAttribute(a);return v?v.split(",").map(function(x){return x.trim();}).filter(Boolean):null;}
var INC=list("data-include"),EXC=list("data-exclude");
function hit(p,l){for(var i=0;i<l.length;i++){var x=l[i];if(x.charAt(x.length-1)==="/"&&x.length>1?p.indexOf(x)===0||p+"/"===x:p===x)return true;}return false;}
function ok(){var p=location.pathname;if(EXC&&hit(p,EXC))return false;return !INC||hit(p,INC);}
function url(){var q=[];new URLSearchParams(location.search).forEach(function(v,k){if(/^utm_(source|medium|campaign|term|content)$/.test(k))q.push(encodeURIComponent(k)+"="+encodeURIComponent(v));});return location.origin+location.pathname+(q.length?"?"+q.join("&"):"");}
function ref(){try{return document.referrer?new URL(document.referrer).origin+"/":undefined;}catch(e){return undefined;}}
function send(k,n){try{if(!ok())return;var b=JSON.stringify({ws:W,k:k,n:n||undefined,u:url(),r:first?ref():undefined});first=false;
if(navigator.sendBeacon&&navigator.sendBeacon(E,new Blob([b],{type:"text/plain"})))return;
fetch(E,{method:"POST",body:b,headers:{"content-type":"text/plain"},keepalive:true,credentials:"omit",mode:"cors"}).catch(function(){});}catch(e){}}
function pv(){var u=location.origin+location.pathname;if(u===last)return;last=u;send("pageview");}
var p=history.pushState;history.pushState=function(){var r=p.apply(this,arguments);setTimeout(pv,0);return r;};
addEventListener("popstate",pv);
window.pdTrack=function(name){send("event",String(name||"conversion").slice(0,120));};
if(document.visibilityState==="prerender"){document.addEventListener("visibilitychange",function v(){if(document.visibilityState!=="prerender"){document.removeEventListener("visibilitychange",v);pv();}});}else{pv();}
}catch(e){}})();`;

  return new Response(js, {
    headers: {
      "content-type": "application/javascript; charset=utf-8",
      "cache-control": "public, max-age=3600",
      "access-control-allow-origin": "*",
    },
  });
}
