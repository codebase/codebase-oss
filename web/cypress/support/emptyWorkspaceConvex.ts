/** Read-only, empty-account Convex fixture for UI tests without a live database. */
export function installEmptyWorkspaceConvex(win: Cypress.AUTWindow) {
  const NativeWebSocket = win.WebSocket;

  class EmptyConvexSocket {
    readyState = NativeWebSocket.CONNECTING;
    onopen: ((event: Event) => void) | null = null;
    onmessage: ((event: MessageEvent) => void) | null = null;
    onclose: ((event: CloseEvent) => void) | null = null;
    private version = { querySet: 0, ts: 'AAAAAAAAAAA=', identity: 0 };

    constructor(readonly url: string) {
      setTimeout(() => {
        this.readyState = NativeWebSocket.OPEN;
        this.onopen?.(new win.Event('open'));
      }, 0);
    }

    send(raw: string) {
      const message = JSON.parse(raw);
      if (message.type === 'Connect' || message.type === 'Event') return;
      if (message.type !== 'ModifyQuerySet' && message.type !== 'Authenticate') {
        throw new Error(`Empty workspace fixture cannot handle ${message.type}`);
      }
      const startVersion = this.version;
      this.version = message.type === 'Authenticate'
        ? { ...this.version, identity: message.baseVersion + 1 }
        : { ...this.version, querySet: message.newVersion };
      const modifications = (message.modifications ?? []).map((query: { type: string; queryId: number; udfPath?: string }) => (
        query.type === 'Remove'
          ? { type: 'QueryRemoved', queryId: query.queryId }
          : {
            type: 'QueryUpdated', queryId: query.queryId, logLines: [], journal: null,
            value: /:(list|favorites|recent)/i.test(query.udfPath ?? '') ? [] : null,
          }
      ));
      const transition = { type: 'Transition', startVersion, endVersion: this.version, modifications };
      setTimeout(() => this.onmessage?.({ data: JSON.stringify(transition) } as MessageEvent), 0);
    }

    close(code = 1000, reason = 'test close') {
      this.readyState = NativeWebSocket.CLOSED;
      this.onclose?.({ code, reason, wasClean: true } as CloseEvent);
    }
  }

  const RoutedWebSocket = function (url: string | URL, protocols?: string | string[]) {
    const href = String(url);
    if (new URL(href).pathname.endsWith('/sync')) return new EmptyConvexSocket(href);
    return protocols === undefined ? new NativeWebSocket(url) : new NativeWebSocket(url, protocols);
  } as unknown as typeof WebSocket;
  Object.assign(RoutedWebSocket, {
    CONNECTING: NativeWebSocket.CONNECTING, OPEN: NativeWebSocket.OPEN,
    CLOSING: NativeWebSocket.CLOSING, CLOSED: NativeWebSocket.CLOSED,
  });
  RoutedWebSocket.prototype = NativeWebSocket.prototype;
  win.WebSocket = RoutedWebSocket;
}
