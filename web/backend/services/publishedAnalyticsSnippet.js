function publicBackendBase() {
  const explicit = process.env.PUBLIC_BACKEND_URL || process.env.NEXT_PUBLIC_BACKEND_URL;
  if (explicit) return explicit.replace(/\/$/, '');
  const host = process.env.PUBLIC_BACKEND_HOST || 'localhost';
  const isHttps = process.env.NODE_ENV === 'production' || host !== 'localhost';
  const protocol = isHttps ? 'https' : 'http';
  const port = process.env.PORT || 3001;
  return process.env.NODE_ENV === 'production'
    ? `${protocol}://${host}`
    : `${protocol}://${host}:${port}`;
}

export function analyticsCollectEndpoint({ absolute = false } = {}) {
  const path = '/api/published-analytics/pageview';
  return absolute ? `${publicBackendBase()}${path}` : path;
}

export function injectPublishedAnalytics(html, { projectId, endpoint = analyticsCollectEndpoint() }) {
  if (!projectId || typeof html !== 'string') return html;
  if (html.includes('data-codebase-analytics')) return html;

  const payload = JSON.stringify({ projectId, endpoint });
  const snippet = `<script data-codebase-analytics>(function(){try{var c=${payload};var w=window;var width=w.innerWidth||0;var device=width<768?'mobile':width<1024?'tablet':'desktop';var body=JSON.stringify({projectId:c.projectId,path:w.location.pathname+w.location.search,referrer:document.referrer||'',deviceType:device});fetch(c.endpoint,{method:'POST',body:body,headers:{'Content-Type':'text/plain'},credentials:'omit',keepalive:true,mode:'no-cors',cache:'no-store'});}catch(e){}})();</script>`;
  return html.match(/<\/body>/i)
    ? html.replace(/<\/body>/i, `${snippet}</body>`)
    : `${html}${snippet}`;
}
