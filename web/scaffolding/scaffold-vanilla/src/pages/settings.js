// @ts-check
/**
 * Settings — a form built from the shared controls (.input, .select,
 * .textarea, .checkbox) that saves through storage and confirms with a
 * toast. Reuse the shape for any preferences or edit screen.
 */

import { el, mount } from '../dom.js';
import { storage } from '../storage.js';
import { toast } from '../toast.js';

/**
 * @typedef {object} Settings
 * @property {string} workspace
 * @property {'week' | 'month' | 'quarter'} range
 * @property {string} notes
 * @property {boolean} digest
 */

/** @type {Settings} */
const DEFAULTS = { workspace: '', range: 'week', notes: '', digest: true };

/** @type {import('../router.js').PageRender} */
export default function renderSettings(container) {
  const saved = /** @type {Settings} */ ({ ...DEFAULTS, ...storage.get('starter.settings', DEFAULTS) });

  const form = el('form', {
    class: 'card stack',
    onSubmit: (/** @type {Event} */ event) => {
      event.preventDefault();
      const data = new FormData(/** @type {HTMLFormElement} */ (event.currentTarget));
      /** @type {Settings} */
      const next = {
        workspace: String(data.get('workspace') || '').trim(),
        range: /** @type {Settings['range']} */ (data.get('range') || 'week'),
        notes: String(data.get('notes') || ''),
        digest: data.get('digest') === 'on',
      };
      storage.set('starter.settings', next);
      toast('Settings saved', { variant: 'success' });
    },
  }, [
    el('div', { class: 'field' }, [
      el('label', { class: 'label', htmlFor: 'workspace' }, 'Workspace name'),
      el('input', { class: 'input', id: 'workspace', name: 'workspace', value: saved.workspace, autocomplete: 'organization' }),
      el('p', { class: 'hint' }, 'Shown in the header and the browser tab.'),
    ]),
    el('div', { class: 'field' }, [
      el('label', { class: 'label', htmlFor: 'range' }, 'Default date range'),
      el('select', { class: 'select', id: 'range', name: 'range', value: saved.range }, [
        el('option', { value: 'week' }, 'This week'),
        el('option', { value: 'month' }, 'This month'),
        el('option', { value: 'quarter' }, 'This quarter'),
      ]),
    ]),
    el('div', { class: 'field' }, [
      el('label', { class: 'label', htmlFor: 'notes' }, 'Notes'),
      el('textarea', { class: 'textarea', id: 'notes', name: 'notes', value: saved.notes, rows: 4 }),
    ]),
    el('label', { class: 'checkbox' }, [
      el('input', { type: 'checkbox', name: 'digest', checked: saved.digest }),
      'Send a weekly digest',
    ]),
    el('div', { class: 'row' }, [
      el('button', { class: 'btn', type: 'submit' }, 'Save changes'),
      el('button', {
        class: 'btn btn--ghost',
        type: 'button',
        onClick: () => {
          storage.remove('starter.settings');
          toast('Settings reset');
          renderSettings(container, { path: '/settings', query: new URLSearchParams(), params: {} });
        },
      }, 'Reset'),
    ]),
  ]);

  mount(container, el('div', { class: 'stack' }, [
    el('header', { class: 'page-header' }, el('div', null, [
      el('h1', null, 'Settings'),
      el('p', { class: 'page-header__meta' }, 'Preferences are stored in this browser.'),
    ])),
    form,
  ]));
}
