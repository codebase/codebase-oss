/**
 * Q-55 Multiplayer Presence E2E Tests
 *
 * Validates the WebSocket presence protocol in a real browser:
 * - WS upgrade succeeds on /ws
 * - presence-sync message received on connect
 * - user-joined broadcast to existing clients
 * - user-left broadcast on disconnect
 * - typing relay between clients
 * - cursor-move relay between clients
 * - peer-chat broadcast
 *
 * These tests use the raw WebSocket API (not Cypress intercept) because
 * Cypress doesn't natively support WS. Each test opens one or two WS
 * connections and asserts on the messages received.
 */

const WS_URL = Cypress.env('WS_URL') || 'ws://localhost:3001/ws';
const realStackDescribe = Cypress.env('realStack') ? describe : describe.skip;

function connectWs(sessionId: string, userId: string): Cypress.Chainable<WebSocket> {
  return cy.window().then((win) => {
    return new Cypress.Promise<WebSocket>((resolve, reject) => {
      const ws = new win.WebSocket(`${WS_URL}?session=${sessionId}&userId=${userId}`);
      const timeout = setTimeout(() => reject(new Error('WS connect timeout')), 10000);
      ws.onopen = () => { clearTimeout(timeout); resolve(ws); };
      ws.onerror = (e) => { clearTimeout(timeout); reject(e); };
    });
  });
}

function collectMessages(ws: WebSocket, count: number, timeoutMs = 5000): Cypress.Chainable<any[]> {
  return cy.wrap(
    new Cypress.Promise<any[]>((resolve) => {
      const messages: any[] = [];
      const timeout = setTimeout(() => resolve(messages), timeoutMs);
      ws.onmessage = (evt) => {
        try { messages.push(JSON.parse(evt.data)); } catch { /* skip */ }
        if (messages.length >= count) {
          clearTimeout(timeout);
          resolve(messages);
        }
      };
    }),
    { timeout: timeoutMs + 1000 },
  );
}

realStackDescribe('Multiplayer Presence (Q-55)', () => {
  // Use a unique session ID per test run to avoid cross-run interference
  const testSessionId = `e2e-presence-${Date.now()}`;

  it('WS connects and receives presence-sync', () => {
    cy.visit('/');
    connectWs(testSessionId, 'e2e-user-1').then((ws) => {
      collectMessages(ws, 2).then((msgs) => {
        // Should receive at least a ready or presence-sync message
        const types = msgs.map((m) => m.type);
        // presence-sync may come among the first messages
        expect(types).to.include('presence-sync');
        const sync = msgs.find((m) => m.type === 'presence-sync');
        expect(sync.users).to.be.an('array');
        ws.close();
      });
    });
  });

  it('second client receives user-joined for first client', () => {
    cy.visit('/');
    connectWs(testSessionId + '-join', 'e2e-user-1').then((ws1) => {
      // Wait for ws1 to be established
      collectMessages(ws1, 1, 3000).then(() => {
        // Now connect second client and listen on ws1 for user-joined
        const joinPromise = new Cypress.Promise<any>((resolve) => {
          const timeout = setTimeout(() => resolve(null), 5000);
          ws1.onmessage = (evt) => {
            const msg = JSON.parse(evt.data);
            if (msg.type === 'user-joined') {
              clearTimeout(timeout);
              resolve(msg);
            }
          };
        });

        connectWs(testSessionId + '-join', 'e2e-user-2').then((ws2) => {
          cy.wrap(joinPromise, { timeout: 6000 }).then((joined: any) => {
            expect(joined).to.not.be.null;
            expect(joined.userId).to.equal('e2e-user-2');
            expect(joined.displayName).to.be.a('string').and.not.be.empty;
            expect(joined.avatarColor).to.match(/^#[0-9a-fA-F]{6}$/);
            ws1.close();
            ws2.close();
          });
        });
      });
    });
  });

  it('typing indicator relays between clients', () => {
    cy.visit('/');
    connectWs(testSessionId + '-typing', 'e2e-typist').then((ws1) => {
      collectMessages(ws1, 1, 3000).then(() => {
        connectWs(testSessionId + '-typing', 'e2e-watcher').then((ws2) => {
          collectMessages(ws2, 1, 3000).then(() => {
            // ws2 listens for typing-start from ws1
            const typingPromise = new Cypress.Promise<any>((resolve) => {
              const timeout = setTimeout(() => resolve(null), 5000);
              ws2.onmessage = (evt) => {
                const msg = JSON.parse(evt.data);
                if (msg.type === 'typing-start') {
                  clearTimeout(timeout);
                  resolve(msg);
                }
              };
            });

            // ws1 sends typing active
            ws1.send(JSON.stringify({ type: 'typing', active: true }));

            cy.wrap(typingPromise, { timeout: 6000 }).then((typing: any) => {
              expect(typing).to.not.be.null;
              expect(typing.userId).to.equal('e2e-typist');
              expect(typing.displayName).to.be.a('string');
              ws1.close();
              ws2.close();
            });
          });
        });
      });
    });
  });

  it('cursor-move relays to other clients', () => {
    cy.visit('/');
    connectWs(testSessionId + '-cursor', 'e2e-mover').then((ws1) => {
      collectMessages(ws1, 1, 3000).then(() => {
        connectWs(testSessionId + '-cursor', 'e2e-observer').then((ws2) => {
          collectMessages(ws2, 1, 3000).then(() => {
            const cursorPromise = new Cypress.Promise<any>((resolve) => {
              const timeout = setTimeout(() => resolve(null), 5000);
              ws2.onmessage = (evt) => {
                const msg = JSON.parse(evt.data);
                if (msg.type === 'cursor-update') {
                  clearTimeout(timeout);
                  resolve(msg);
                }
              };
            });

            ws1.send(JSON.stringify({ type: 'cursor-move', x: 42, y: 88, view: 'preview' }));

            cy.wrap(cursorPromise, { timeout: 6000 }).then((cursor: any) => {
              expect(cursor).to.not.be.null;
              expect(cursor.userId).to.equal('e2e-mover');
              expect(cursor.x).to.equal(42);
              expect(cursor.y).to.equal(88);
              expect(cursor.view).to.equal('preview');
              ws1.close();
              ws2.close();
            });
          });
        });
      });
    });
  });

  it('peer-chat broadcasts to all clients', () => {
    cy.visit('/');
    connectWs(testSessionId + '-chat', 'e2e-chatter').then((ws1) => {
      collectMessages(ws1, 1, 3000).then(() => {
        connectWs(testSessionId + '-chat', 'e2e-listener').then((ws2) => {
          collectMessages(ws2, 1, 3000).then(() => {
            const chatPromise = new Cypress.Promise<any>((resolve) => {
              const timeout = setTimeout(() => resolve(null), 5000);
              ws2.onmessage = (evt) => {
                const msg = JSON.parse(evt.data);
                if (msg.type === 'peer-message') {
                  clearTimeout(timeout);
                  resolve(msg);
                }
              };
            });

            ws1.send(JSON.stringify({ type: 'peer-chat', content: 'Hello from E2E' }));

            cy.wrap(chatPromise, { timeout: 6000 }).then((chat: any) => {
              expect(chat).to.not.be.null;
              expect(chat.userId).to.equal('e2e-chatter');
              expect(chat.content).to.equal('Hello from E2E');
              expect(chat.timestamp).to.be.a('number');
              ws1.close();
              ws2.close();
            });
          });
        });
      });
    });
  });

  it('user-left broadcast on disconnect', () => {
    cy.visit('/');
    connectWs(testSessionId + '-leave', 'e2e-stayer').then((ws1) => {
      collectMessages(ws1, 1, 3000).then(() => {
        connectWs(testSessionId + '-leave', 'e2e-leaver').then((ws2) => {
          collectMessages(ws1, 1, 3000).then(() => {
            // Now listen for user-left on ws1 when ws2 disconnects
            const leftPromise = new Cypress.Promise<any>((resolve) => {
              const timeout = setTimeout(() => resolve(null), 5000);
              ws1.onmessage = (evt) => {
                const msg = JSON.parse(evt.data);
                if (msg.type === 'user-left') {
                  clearTimeout(timeout);
                  resolve(msg);
                }
              };
            });

            ws2.close();

            cy.wrap(leftPromise, { timeout: 6000 }).then((left: any) => {
              expect(left).to.not.be.null;
              expect(left.userId).to.equal('e2e-leaver');
              ws1.close();
            });
          });
        });
      });
    });
  });
});
