// Preview HTML must reach the browser byte-for-byte. Cloudflare email
// obfuscation rewrites visible addresses into anchors and breaks hydration
// because the client bundle still expects the original text nodes.
export const PREVIEW_CACHE_CONTROL = 'no-store, no-cache, must-revalidate, no-transform, max-age=0';

export function getProxyTargetPath(req, basePath = '') {
  if (basePath) {
    const originalUrl = String(req.originalUrl || req.url || '/');
    const parsed = new URL(originalUrl, 'http://localhost');
    if (parsed.pathname === basePath || parsed.pathname.startsWith(`${basePath}/`)) {
      return `${parsed.pathname}${parsed.search}`;
    }
  }
  let rawPath = req.params?.filePath ?? req.params?.[0] ?? '';
  // Express can restore route params after an async preview lookup, leaving
  // the wildcard empty by the time proxyToServer runs. Recover the original
  // asset path so module imports such as /preview/:id/src/main.js do not get
  // proxied as the application's root document.
  if (!rawPath) {
    const originalPath = String(req.originalUrl || req.url || '').split('?')[0];
    const previewMatch = originalPath.match(/^\/preview\/[^/]+(?:\/(.*))?$/);
    if (previewMatch?.[1]) rawPath = previewMatch[1];
  }
  const cleanPath = Array.isArray(rawPath)
    ? rawPath.join('/')
    : String(rawPath).replace(/^\/+/, '');
  const query = req.url?.includes('?') ? req.url.slice(req.url.indexOf('?')) : '';
  return cleanPath ? `/${cleanPath}${query}` : `/${query}`;
}

export function hasProxyRequestBody(req) {
  if (req.method === 'GET' || req.method === 'HEAD') return false;
  if (!req.body) return false;
  if (typeof req.body !== 'object') return true;
  return Object.keys(req.body).length > 0;
}

export function shouldRestartPreviewAfterProxyError(error) {
  return error?.code === 'ECONNREFUSED' || error?.code === 'ENOENT';
}

export function projectIdFromPreviewReferer(referer) {
  if (!referer) return null;
  try {
    const url = new URL(referer, 'http://localhost');
    const match = url.pathname.match(/\/preview\/([^/]+)/);
    return match ? decodeURIComponent(match[1]) : null;
  } catch {
    return null;
  }
}

export const PREVIEW_PROJECT_COOKIE = 'codebase-preview-project';

const BACKEND_ROUTE_PREFIXES = [
  '/_next',
  '/admin',
  '/agent',
  '/api',
  '/app-api',
  '/auth',
  '/billing',
  '/chat',
  '/credentials',
  '/deploy',
  '/docs',
  '/domains',
  '/enhance',
  '/gallery',
  '/health',
  '/inference',
  '/oauth',
  '/project',
  '/projects',
  '/referrals',
  '/session',
  '/sessions',
  '/trpc',
  '/v1',
  '/workspace',
  '/ws',
];

export function projectIdFromPreviewCookie(cookieHeader) {
  if (!cookieHeader) return null;
  const cookie = String(cookieHeader)
    .split(';')
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${PREVIEW_PROJECT_COOKIE}=`));
  if (!cookie) return null;
  const value = cookie.slice(PREVIEW_PROJECT_COOKIE.length + 1);
  try {
    return decodeURIComponent(value) || null;
  } catch {
    return value || null;
  }
}

function isBackendRoute(pathname) {
  return BACKEND_ROUTE_PREFIXES.some((prefix) => (
    pathname === prefix || pathname.startsWith(`${prefix}/`)
  ));
}

export function previewAppRouteRedirectFromReferer(req) {
  const referer = typeof req?.get === 'function'
    ? req.get('referer')
    : req?.headers?.referer;
  const cookieHeader = typeof req?.get === 'function'
    ? req.get('cookie')
    : req?.headers?.cookie;
  const projectId = projectIdFromPreviewReferer(referer) || projectIdFromPreviewCookie(cookieHeader);
  if (!projectId) return null;

  const rawUrl = req?.originalUrl || req?.url || req?.path || '/';
  let pathname = '/';
  let search = '';
  try {
    const url = new URL(rawUrl, 'http://localhost');
    pathname = url.pathname || '/';
    search = url.search || '';
  } catch {
    pathname = String(req?.path || '/');
  }

  if (pathname === '/preview' || pathname.startsWith('/preview/')) return null;
  if (isBackendRoute(pathname)) return null;
  return `/preview/${encodeURIComponent(projectId)}${pathname}${search}`;
}

export function rewritePreviewLocationHeader(location, projectId, req) {
  if (!location || !projectId) return location;

  const previewPrefix = `/preview/${encodeURIComponent(projectId)}`;
  const requestHost = typeof req?.get === 'function'
    ? req.get('host')
    : req?.headers?.host;
  const protocol = req?.protocol || (req?.secure ? 'https' : 'http');
  const requestOrigin = requestHost ? `${protocol}://${requestHost}` : 'http://localhost';
  const requestPath = req?.originalUrl || req?.url || '/';

  let target;
  try {
    target = new URL(String(location), `${requestOrigin}${requestPath}`);
  } catch {
    return location;
  }

  const isLocalPreviewServer = ['localhost', '127.0.0.1', '::1'].includes(target.hostname);
  if (target.origin !== requestOrigin && !isLocalPreviewServer) return location;
  if (
    target.pathname === previewPrefix
    || target.pathname.startsWith(`${previewPrefix}/`)
    || target.pathname.startsWith('/preview/')
  ) {
    return location;
  }

  return `${previewPrefix}${target.pathname}${target.search}${target.hash}`;
}

export function rewriteNextActionRedirectHeader(value, projectId, req) {
  if (!value || !projectId) return value;
  const match = String(value).match(/^(.*);(push|replace)$/);
  if (!match) return rewritePreviewLocationHeader(value, projectId, req);
  return `${rewritePreviewLocationHeader(match[1], projectId, req)};${match[2]}`;
}

export function rewriteNextPreviewRedirectPayload(text, projectId) {
  if (!text || !projectId) return text;
  const previewPrefix = `/preview/${encodeURIComponent(projectId)}`;
  return String(text).replace(
    /NEXT_REDIRECT;(replace|push);\/(?!preview\/)([^;]*);(30[1278]);/g,
    (_match, mode, target, status) => (
      `NEXT_REDIRECT;${mode};${previewPrefix}/${target};${status};`
    ),
  );
}

export function rewritePreviewLinkHeader(link, projectId) {
  if (!link || !projectId) return link;
  const previewPrefix = `/preview/${encodeURIComponent(projectId)}`;
  const rewrite = (value) => String(value).replace(
    /<\/(_next|assets|static|images|fonts)\//gi,
    `<${previewPrefix}/$1/`,
  );
  return Array.isArray(link) ? link.map(rewrite) : rewrite(link);
}

const EXTERNAL_FONT_HOST_RE = /^(?:https?:)?\/\/fonts\.(?:googleapis|gstatic)\.com\b/i;
const EXTERNAL_FONT_ANYWHERE_RE = /(?:https?:)?\/\/fonts\.(?:googleapis|gstatic)\.com\b/i;
const ROOT_HREF_ASSET_RE = /\.(?:avif|bmp|cjs|css|eot|gif|ico|jpe?g|js|json|map|mjs|mp3|mp4|ogg|otf|pdf|png|svg|ttf|txt|wav|webm|webmanifest|webp|woff2?|xml)(?:[?#].*)?$/i;

export function stripExternalFontReferences(text) {
  if (!text) return text;
  return String(text)
    .replace(/<link\b(?=[^>]*\bhref=(["'])([^"']+)\1)[^>]*>/gi, (match, _quote, href) => (
      EXTERNAL_FONT_HOST_RE.test(href) ? '' : match
    ))
    .replace(/@import\s+(?:url\(\s*)?(["']?)([^"')\s;]+)\1\s*\)?[^;]*;?/gi, (match, _quote, href) => (
      EXTERNAL_FONT_HOST_RE.test(href) ? '' : match
    ))
    .replace(/@font-face\s*\{[^}]*\}/gi, (match) => (
      EXTERNAL_FONT_ANYWHERE_RE.test(match) ? '' : match
    ));
}

export function shouldInjectPreviewHtml(statusCode, headers = {}) {
  if (typeof statusCode !== 'number') return false;
  if (statusCode < 200 || statusCode >= 300) return false;
  if (headers['content-encoding']) return false;
  const contentType = String(headers['content-type'] || '').toLowerCase();
  return contentType.includes('text/html');
}

export function rewritePreviewHtmlAssetUrls(html, projectId) {
  if (!html || !projectId) return html;
  const previewPrefix = `/preview/${encodeURIComponent(projectId)}`;
  return stripExternalFontReferences(html)
    .replace(/(["'])\/(_next|@vite|@id|@fs|src|node_modules|assets|static|images|fonts)\//g, `$1${previewPrefix}/$2/`)
    .replace(/(["'])\/@react-refresh\b/g, `$1${previewPrefix}/@react-refresh`)
    // Production bundlers can emit other root-absolute document resources
    // such as /favicon.ico or /manifest.webmanifest. Prefix local src/href/
    // poster attributes while leaving platform API and already-prefixed URLs.
    .replace(
      /\b(src|href|poster)=(["'])\/(?!\/|preview\/|api\/|app-api\/)([^"']*)\2/gi,
      (match, attr, quote, value) => {
        // Next renders Link hrefs on the server. Prefixing those navigation
        // URLs in HTML makes the client render different attributes during
        // hydration. Root-relative hrefs are rewritten only when they clearly
        // name an asset; src/poster remain asset-bearing by definition.
        if (attr.toLowerCase() === 'href' && !ROOT_HREF_ASSET_RE.test(value)) return match;
        return `${attr}=${quote}${previewPrefix}/${value}${quote}`;
      },
    )
    // CSS can reference bundled files without quotes: url(/assets/font.woff2).
    .replace(
      /url\(\s*(["']?)\/(_next|node_modules|assets|static|images|fonts)\//gi,
      `url($1${previewPrefix}/$2/`,
    );
}

/**
 * Absolutize project-relative asset URLs in served preview HTML.
 *
 * Vanilla / Vite scaffolds reference assets with leading-slash-LESS relative
 * paths (`href="styles/x.css"`, `src="src/main.js"`, `href="assets/x.svg"`).
 * At `/preview/<id>` (no trailing slash) the browser resolves those against
 * `/preview/` — dropping the project id — so every asset 404s and is served
 * the SPA index (text/html) → MIME refusal → blank page. Rewriting them to
 * absolute `/preview/<id>/…` makes them resolve regardless of the trailing
 * slash, and (unlike a <base href>) leaves `#/`-hash router links untouched.
 *
 * Skips absolute `/paths`, full URLs, protocol-relative `//`, `#` fragments,
 * and data:/blob:/mailto:/tel:/javascript: values.
 */
export function absolutizeRelativeAssetUrls(html, projectId) {
  if (!html || !projectId) return html;
  const prefix = `/preview/${encodeURIComponent(projectId)}/`;
  return html.replace(
    /\b(href|src)=("|')(?!https?:|\/\/|\/|#|data:|blob:|mailto:|tel:|javascript:)([^"']*)\2/gi,
    (_m, attr, q, val) => `${attr}=${q}${prefix}${val.replace(/^\.?\//, '')}${q}`,
  );
}

export function rewritePreviewDocumentAssetUrls(html, projectId) {
  if (!html || !projectId) return html;
  const withoutExternalFonts = rewriteNextPreviewRedirectPayload(
    stripExternalFontReferences(html),
    projectId,
  );
  // Next serializes the same image/link props into its hydration payload.
  // Rewriting only the server-rendered attributes makes React see different
  // values on the client. Root assets and app routes are already recovered by
  // the preview referer/cookie routes, so preserve the Next document apart
  // from explicit NEXT_REDIRECT control records normalized above.
  if (/\bself\.__next_f\b|id=(["'])__NEXT_DATA__\1/.test(withoutExternalFonts)) {
    return withoutExternalFonts;
  }
  return absolutizeRelativeAssetUrls(
    rewritePreviewHtmlAssetUrls(withoutExternalFonts, projectId),
    projectId,
  );
}

export function shouldRewritePreviewTextAsset(statusCode, headers = {}) {
  if (typeof statusCode !== 'number') return false;
  if (statusCode < 200 || statusCode >= 300) return false;
  if (headers['content-encoding']) return false;
  const contentType = String(headers['content-type'] || '').toLowerCase();
  return (
    contentType.includes('javascript')
    || contentType.includes('text/css')
  );
}

export function buildPreviewErrorCaptureScript(appToken) {
  return `<script data-codebase-error-capture>(function(){var APP_TOKEN=${JSON.stringify(appToken || '')};function previewBase(){var m=location.pathname.match(/^\\/preview\\/[^/]+/);return m?m[0]:""}var NativeWebSocket=window.WebSocket;if(NativeWebSocket&&window.Proxy){window.WebSocket=new Proxy(NativeWebSocket,{construct:function(Target,args){try{var u=new URL(String(args[0]),location.href),b=previewBase();if(b&&(u.protocol==="ws:"||u.protocol==="wss:")&&u.hostname===location.hostname&&u.pathname==="/"&&u.searchParams.has("token")){u.pathname=b+"/";args[0]=u.href}}catch(e){}return Reflect.construct(Target,args)}})}function isAppApi(u){try{return new URL(u,location.href).pathname.indexOf("/app-api/")===0}catch(e){return false}}var MAX=20,errors=[],seen={};function add(e){var k=e.message+":"+(e.source||"")+":"+(e.line||0);if(seen[k]||errors.length>=MAX)return;seen[k]=true;errors.push(e);try{window.parent.postMessage({type:"codebase-preview-error",errors:errors.slice()},"*")}catch(x){}}window.onerror=function(msg,src,ln,col,err){add({type:"runtime",message:String(msg),source:src?src.split("/").pop():"",line:ln||0,col:col||0,stack:err&&err.stack?err.stack.split("\\n").slice(0,3).join(" | "):""})};window.addEventListener("unhandledrejection",function(ev){var r=ev.reason;add({type:"promise",message:r?(r.message||String(r)):"Unhandled promise rejection",source:"",line:0,col:0,stack:r&&r.stack?r.stack.split("\\n").slice(0,3).join(" | "):""})});window.addEventListener("error",function(ev){if(ev.target&&ev.target!==window&&ev.target.tagName){var tag=ev.target.tagName.toLowerCase();var url=ev.target.src||ev.target.href||"";add({type:"resource",message:"Failed to load "+tag+": "+(url?url.split("/").pop():"unknown"),source:url?url.split("/").pop():"",line:0,col:0,stack:""})}},true);function describe(a){if(a&&typeof a==="object"&&typeof a.message==="string"&&(a instanceof Error||typeof a.stack==="string")){var frames=String(a.stack||"").split("\\n").slice(1).join("\\n");var m=frames.match(/([^\\/\\s()@]+\\.[cm]?js):(\\d+)/);return (a.name||"Error")+": "+a.message+(m?" ("+m[1]+":"+m[2]+")":"")}if(a&&typeof a==="object"){try{return JSON.stringify(a).slice(0,200)}catch(e){return String(a)}}return String(a)}var origErr=console.error;console.error=function(){var args=Array.prototype.slice.call(arguments);var msg=args.map(describe).join(" ");add({type:"console",message:msg.slice(0,500),source:"",line:0,col:0,stack:""});origErr.apply(console,arguments)};function base(){return previewBase()}function rewrite(u){var b=base();if(!b||!u)return u;try{var n=new URL(u,location.href);if(n.origin!==location.origin)return u;if(n.pathname===b||n.pathname.indexOf(b+"/")===0||n.pathname.indexOf("/preview/")===0||n.pathname.indexOf("/_next/")===0||n.pathname.indexOf("/app-api/")===0||n.pathname.indexOf("/cdn-cgi/")===0)return u;n.pathname=b+(n.pathname==="/"?"/":n.pathname);return n.href}catch(e){return u}}document.addEventListener("click",function(ev){var a=ev.target&&ev.target.closest?ev.target.closest("a[href]"):null;if(!a||a.target||ev.metaKey||ev.ctrlKey||ev.shiftKey||ev.altKey)return;var next=rewrite(a.getAttribute("href"));if(next&&next!==a.href)a.href=next},true);var ps=history.pushState;history.pushState=function(s,t,u){return ps.call(this,s,t,u?rewrite(u):u)};var rs=history.replaceState;history.replaceState=function(s,t,u){return rs.call(this,s,t,u?rewrite(u):u)};if(window.fetch){var of=window.fetch;window.fetch=function(input,init){try{var u;if(typeof input==="string"||input instanceof URL){input=rewrite(String(input));u=String(input)}else if(input&&input.url){var nu=rewrite(input.url);if(nu!==input.url)input=new Request(nu,input);u=(input&&input.url)||""}if(APP_TOKEN&&u&&isAppApi(u)){init=init||{};var h=new Headers((init&&init.headers)||(input&&input.headers)||{});h.set("X-App-Token",APP_TOKEN);init.headers=h}}catch(e){}return of.call(this,input,init)}}var xo=XMLHttpRequest.prototype.open;XMLHttpRequest.prototype.open=function(m,u){arguments[1]=rewrite(u);var _u=arguments[1];var r=xo.apply(this,arguments);try{if(APP_TOKEN&&isAppApi(_u))this.setRequestHeader("X-App-Token",APP_TOKEN)}catch(e){}return r}})()</script>`;
}

export function buildPreviewStorageScopeScript(projectId) {
  const prefix = `__codebase_preview__:${projectId || 'unknown'}:`;
  return `<script data-codebase-storage-scope>(function(){var PREFIX=${JSON.stringify(prefix)};function scoped(nativeStorage,label){if(!nativeStorage||!window.Proxy)return nativeStorage;var scope=PREFIX+label+":";var proto=window.Storage&&window.Storage.prototype;function keys(){var out=[];for(var i=0;i<nativeStorage.length;i++){var key=nativeStorage.key(i);if(typeof key==="string"&&key.indexOf(scope)===0)out.push(key.slice(scope.length))}return out}var api={getItem:function(key){return nativeStorage.getItem(scope+String(key))},setItem:function(key,value){nativeStorage.setItem(scope+String(key),String(value))},removeItem:function(key){nativeStorage.removeItem(scope+String(key))},clear:function(){var current=keys();for(var i=0;i<current.length;i++)nativeStorage.removeItem(scope+current[i])},key:function(index){var current=keys();return index>=0&&index<current.length?current[index]:null}};return new Proxy(nativeStorage,{get:function(target,prop){if(prop==="length")return keys().length;if(Object.prototype.hasOwnProperty.call(api,prop))return api[prop];if(typeof prop==="string"&&(!proto||!(prop in proto)))return api.getItem(prop);var value=Reflect.get(target,prop,target);return typeof value==="function"?value.bind(target):value},set:function(target,prop,value){if(typeof prop==="string"&&(!proto||!(prop in proto))){api.setItem(prop,value);return true}return Reflect.set(target,prop,value,target)},deleteProperty:function(target,prop){if(typeof prop==="string"&&(!proto||!(prop in proto))){api.removeItem(prop);return true}return Reflect.deleteProperty(target,prop)},has:function(target,prop){if(typeof prop==="string"&&(!proto||!(prop in proto)))return api.getItem(prop)!==null;return prop in target},ownKeys:function(){return keys()},getOwnPropertyDescriptor:function(target,prop){if(typeof prop==="string"&&api.getItem(prop)!==null)return{configurable:true,enumerable:true,writable:true,value:api.getItem(prop)};return Reflect.getOwnPropertyDescriptor(target,prop)}})}function install(name,label){try{var nativeStorage=window[name];if(!nativeStorage)return;Object.defineProperty(window,name,{configurable:true,value:scoped(nativeStorage,label)})}catch(e){}}install("localStorage","local");install("sessionStorage","session")})()</script>`;
}

export function injectPreviewErrorCapture(html, appToken, projectId) {
  let scripts = '';
  if (!html.includes('data-codebase-storage-scope')) {
    scripts += buildPreviewStorageScopeScript(projectId);
  }
  if (!html.includes('data-codebase-error-capture')) {
    scripts += buildPreviewErrorCaptureScript(appToken);
  }
  if (!scripts) return html;
  const headMatch = html.match(/<head(\s[^>]*)?>/i);
  if (!headMatch || headMatch.index === undefined) return `${scripts}${html}`;
  const insertPos = headMatch.index + headMatch[0].length;
  return html.slice(0, insertPos) + scripts + html.slice(insertPos);
}

export function buildPlaceholderScript(projectId) {
  return `<script data-codebase-image-placeholder>(function(){
  var projectId=${JSON.stringify(projectId)};
  function ext(s){return String(s||'').replace(/[<>&"]/g,function(c){return{'<':'&lt;','>':'&gt;','&':'&amp;','"':'&quot;'}[c]})}
  function short(s,n){var v=String(s||'').replace(/\\s+/g,' ').trim();return v.length>n?v.slice(0,n-3)+'...':v}
  function slug(s){return String(s||'image').toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'').slice(0,38)||'image'}
  function localPath(img,i){
    var explicit=img.getAttribute('data-codebase-placeholder-path')||'';
    var src=img.getAttribute('src')||'';
    var value=explicit||(!/^(data:|blob:|https?:|\\/\\/)/i.test(src)?src:'');
    value=String(value||'').replace(/^\\.?\\//,'');
    return value||('assets/'+slug(img.getAttribute('alt')||img.getAttribute('data-codebase-placeholder-prompt')||'placeholder')+'-'+(i+1)+'.webp');
  }
  function sourcePath(path){
    var value=String(path||'').replace(/^\\.?\\//,'');
    return value.indexOf('public/')===0?'/'+value.slice(7):value;
  }
  function defaultSrc(prompt,w,h,label){
    var title=short(label||'Image placeholder',36);
    var body=short(prompt||'Add an image to complete this section',58);
    var svg='<svg xmlns="http://www.w3.org/2000/svg" width="'+w+'" height="'+h+'" viewBox="0 0 '+w+' '+h+'">'+
      '<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#eef2ff"/><stop offset="55%" stop-color="#dbeafe"/><stop offset="100%" stop-color="#ecfeff"/></linearGradient></defs>'+
      '<rect width="100%" height="100%" rx="24" fill="url(#g)"/>'+
      '<circle cx="'+Math.round(w*0.82)+'" cy="'+Math.round(h*0.22)+'" r="'+Math.round(Math.min(w,h)*0.16)+'" fill="#60a5fa" opacity=".22"/>'+
      '<circle cx="'+Math.round(w*0.18)+'" cy="'+Math.round(h*0.78)+'" r="'+Math.round(Math.min(w,h)*0.20)+'" fill="#8b5cf6" opacity=".14"/>'+
      '<rect x="'+Math.round(w*0.08)+'" y="'+Math.round(h*0.12)+'" width="'+Math.round(w*0.84)+'" height="'+Math.round(h*0.76)+'" rx="18" fill="rgba(255,255,255,.52)" stroke="rgba(79,70,229,.20)"/>'+
      '<text x="50%" y="45%" text-anchor="middle" font-family="Inter,ui-sans-serif,system-ui,sans-serif" font-size="'+Math.max(18,Math.round(w/28))+'" font-weight="700" fill="#1e293b">'+ext(title)+'</text>'+
      '<text x="50%" y="56%" text-anchor="middle" font-family="Inter,ui-sans-serif,system-ui,sans-serif" font-size="'+Math.max(12,Math.round(w/48))+'" fill="#475569">'+ext(body)+'</text>'+
      '</svg>';
    return 'data:image/svg+xml;charset=utf-8,'+encodeURIComponent(svg);
  }
  // A slot whose image was generated earlier shows it on reload; the markup
  // may still point at the neutral placeholder or carry no src at all.
  function showGenerated(img,path){
    var real=sourcePath(path);var cur=img.getAttribute('src')||'';
    if(!real||cur.split('?')[0]===real)return;
    if(cur&&!/^(data:|blob:)/i.test(cur)&&!/placeholder\\.svg(\\?|$)/i.test(cur))return;
    var probe=new Image();
    probe.onload=function(){img.setAttribute('src',real)};
    probe.src=real;
  }
  function enhance(img,i){
    if(img.getAttribute('data-codebase-placeholder-enhanced')==='1')return;
    var prompt=img.getAttribute('data-codebase-placeholder-prompt')||'Describe what you want to see here';
    var w=parseInt(img.getAttribute('data-codebase-placeholder-width')||'1216',10)||1216;
    var h=parseInt(img.getAttribute('data-codebase-placeholder-height')||'832',10)||832;
    var path=localPath(img,i);
    var label=img.getAttribute('alt')||'Image placeholder';
    img.setAttribute('data-codebase-placeholder-enhanced','1');
    img.setAttribute('data-codebase-placeholder-path',path);
    if(!img.getAttribute('alt'))img.setAttribute('alt',label);
    if(!img.getAttribute('src')||/^(data:|blob:)/i.test(img.getAttribute('src')||'')){
      img.setAttribute('src',defaultSrc(prompt,w,h,label));
    }else{
      img.addEventListener('error',function(){img.setAttribute('src',defaultSrc(prompt,w,h,label))},{once:true});
    }
    showGenerated(img,path);
  }
  function enhanceBroken(img,i){
    if(img.getAttribute('data-codebase-placeholder-enhanced')==='1')return;
    if(img.getAttribute('data-codebase-placeholder-prompt'))return;
    var src=img.getAttribute('src')||'';
    if(!src||/^data:/i.test(src))return;
    var alt=img.getAttribute('alt')||'';
    var promptText=alt||src.split('/').pop().replace(/\\.[^.]+$/,'').replace(/[-_]+/g,' ')||'Describe this image';
    var w=1216;var h=832;
    if(!img.style.maxWidth)img.style.maxWidth='100%';
    if(!img.style.height)img.style.height='auto';
    var path=src.replace(/^\\.?\\//,'');
    if(!path||/^(https?:|blob:|\\/\\/)/i.test(path)){
      path='assets/generated-'+(i+1)+'.webp';
    }
    img.setAttribute('data-codebase-placeholder-prompt',promptText);
    img.setAttribute('data-codebase-placeholder-width',String(w));
    img.setAttribute('data-codebase-placeholder-height',String(h));
    img.setAttribute('data-codebase-placeholder-path',path);
    img.setAttribute('src',defaultSrc(promptText,w,h,alt||'Broken image'));
    enhance(img,i);
  }
  function scan(){
    var imgs=document.querySelectorAll('img[data-codebase-placeholder-prompt]');
    for(var i=0;i<imgs.length;i++){
      enhance(imgs[i],i);
    }
    var allImgs=document.querySelectorAll('img:not([data-codebase-placeholder-enhanced])');
    for(var j=0;j<allImgs.length;j++){
      (function(img,idx){
        if(img.getAttribute('data-codebase-placeholder-prompt'))return;
        if(img.complete&&img.naturalWidth===0){enhanceBroken(img,idx);return;}
        img.addEventListener('error',function(){enhanceBroken(img,idx)},{once:true});
      })(allImgs[j],j);
    }
  }
  function start(){
    // The script is injected before framework bundles. Give React/Next a turn
    // to hydrate before changing image attributes or hydration will compare
    // the server src with our generated placeholder data URI.
    setTimeout(function(){
      scan();
      if(window.MutationObserver){
        var mo=new MutationObserver(function(muts){for(var i=0;i<muts.length;i++){if(muts[i].addedNodes.length)scan();}});
        mo.observe(document.documentElement,{childList:true,subtree:true});
      }
    },250);
  }
  if(document.readyState==='complete'){start()}else{window.addEventListener('load',start,{once:true})}
})()</script>`;
}

export function injectPlaceholderScript(html, projectId) {
  if (!html || !projectId) return html;
  if (html.includes('data-codebase-image-placeholder')) return html;
  const script = buildPlaceholderScript(projectId);
  const headMatch = html.match(/<head(\s[^>]*)?>/i);
  if (!headMatch || headMatch.index === undefined) return `${script}${html}`;
  const insertPos = headMatch.index + headMatch[0].length;
  return html.slice(0, insertPos) + script + html.slice(insertPos);
}

/**
 * Request headers that must never reach the untrusted preview container
 * (launch T0.1). The proxy used to spread the viewer's entire header set —
 * including `cookie` (the platform session), `authorization`, and admin/API
 * keys — into a request served by model-generated code, which could log them
 * server-side. That defeated httpOnly entirely and leaked the raw session
 * token to anyone whose preview a victim merely viewed.
 */
const PREVIEW_REQUEST_HEADER_DENYLIST = new Set([
  'cookie',
  'authorization',
  'proxy-authorization',
  'x-api-key',
  'x-admin-token',
  'x-codebase-session',
  'x-share-token',
  'x-forwarded-for',
  'x-forwarded-host',
  'x-forwarded-proto',
  'x-real-ip',
  'forwarded',
  'accept-encoding', // the proxy rewrites bodies; upstream compression breaks that
]);

export function sanitizePreviewRequestHeaders(headers = {}, port) {
  const out = {};
  for (const [name, value] of Object.entries(headers)) {
    const key = String(name).toLowerCase();
    if (PREVIEW_REQUEST_HEADER_DENYLIST.has(key)) continue;
    out[key] = value;
  }
  out.host = `127.0.0.1:${port}`;
  return out;
}

/**
 * Response headers an untrusted preview must not be allowed to set on the
 * platform origin (launch T0.1): cookie-tossing against the registrable
 * domain, overriding the platform's CSP/HSTS, or loosening framing.
 */
const PREVIEW_RESPONSE_HEADER_DENYLIST = new Set([
  'set-cookie',
  'set-cookie2',
  'content-security-policy',
  'content-security-policy-report-only',
  'strict-transport-security',
  'x-frame-options',
  'public-key-pins',
  'clear-site-data',
]);

export function sanitizePreviewResponseHeaders(headers = {}) {
  const out = {};
  for (const [name, value] of Object.entries(headers)) {
    if (PREVIEW_RESPONSE_HEADER_DENYLIST.has(String(name).toLowerCase())) continue;
    out[name] = value;
  }
  return out;
}
