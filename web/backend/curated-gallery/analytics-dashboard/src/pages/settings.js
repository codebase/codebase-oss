// @ts-check
/**
 * Settings page -- profile info, notification preferences, and appearance.
 */

import { el, mount } from '../dom.js';
import { createStore } from '../store.js';
import { storage } from '../storage.js';
import { toast } from '../toast.js';

/**
 * @typedef {object} SettingsState
 * @property {string} name
 * @property {string} email
 * @property {boolean} emailNotifs
 * @property {boolean} pushNotifs
 * @property {boolean} weeklyReport
 * @property {string} timezone
 * @property {string} language
 */

/** @type {import('../router.js').PageRender} */
export default function renderSettings(container) {
  /** @type {SettingsState} */
  const defaults = {
    name: storage.get('settings.name', 'Alex Morgan'),
    email: storage.get('settings.email', 'alex@example.com'),
    emailNotifs: storage.get('settings.emailNotifs', true),
    pushNotifs: storage.get('settings.pushNotifs', false),
    weeklyReport: storage.get('settings.weeklyReport', true),
    timezone: storage.get('settings.timezone', 'America/New_York'),
    language: storage.get('settings.language', 'en'),
  };

  const store = createStore(defaults);

  /** @param {SettingsState} state */
  const render = (state) => {
    const wrapper = el('div', { class: 'page-enter' });

    const header = el('div', { class: 'section-header' }, [
      el('div', null, [
        el('h1', { class: 'section-header__title' }, 'Settings'),
        el('p', { class: 'section-header__subtitle' }, 'Manage your account preferences'),
      ]),
    ]);

    // Profile section
    const profile = el('div', { class: 'settings-section' }, [
      el('h2', { class: 'settings-section__title' }, 'Profile'),
      el('div', { class: 'card' }, [
        el('div', { class: 'row', style: { marginBottom: 'var(--space-4)' } }, [
          el('div', { class: 'avatar avatar--lg' }, state.name.split(' ').map(n => n[0]).join('')),
          el('div', null, [
            el('p', { style: { fontWeight: 600, margin: 0 } }, state.name),
            el('p', { style: { fontSize: 'var(--text-sm)', color: 'var(--fg-muted)', margin: 0 } }, state.email),
          ]),
        ]),
        el('div', { class: 'grid grid-2' }, [
          el('div', { class: 'field' }, [
            el('label', { class: 'label' }, 'Full Name'),
            el('input', {
              class: 'input',
              type: 'text',
              value: state.name,
              onInput: /** @type {any} */ ((/** @type {Event} */ e) => {
                const val = /** @type {HTMLInputElement} */ (e.target).value;
                store.set({ name: val });
              }),
            }),
          ]),
          el('div', { class: 'field' }, [
            el('label', { class: 'label' }, 'Email'),
            el('input', {
              class: 'input',
              type: 'email',
              value: state.email,
              onInput: /** @type {any} */ ((/** @type {Event} */ e) => {
                const val = /** @type {HTMLInputElement} */ (e.target).value;
                store.set({ email: val });
              }),
            }),
          ]),
        ]),
        el('div', { class: 'row' }, [
          el('button', {
            class: 'btn btn--sm',
            onClick: () => {
              persist(state);
              toast('Profile saved', { variant: 'success' });
            },
          }, 'Save Changes'),
        ]),
      ]),
    ]);

    // Notifications section
    const notifications = el('div', { class: 'settings-section' }, [
      el('h2', { class: 'settings-section__title' }, 'Notifications'),
      el('div', { class: 'card' }, [
        toggleRow(
          'Email Notifications',
          'Receive alerts and updates via email',
          state.emailNotifs,
          (checked) => store.set({ emailNotifs: checked })
        ),
        toggleRow(
          'Push Notifications',
          'Browser push notifications for real-time alerts',
          state.pushNotifs,
          (checked) => store.set({ pushNotifs: checked })
        ),
        toggleRow(
          'Weekly Report',
          'Summary email delivered every Monday',
          state.weeklyReport,
          (checked) => store.set({ weeklyReport: checked })
        ),
      ]),
    ]);

    // Preferences section
    const preferences = el('div', { class: 'settings-section' }, [
      el('h2', { class: 'settings-section__title' }, 'Preferences'),
      el('div', { class: 'card' }, [
        el('div', { class: 'grid grid-2' }, [
          el('div', { class: 'field' }, [
            el('label', { class: 'label' }, 'Timezone'),
            el('select', {
              class: 'select',
              value: state.timezone,
              onChange: /** @type {any} */ ((/** @type {Event} */ e) => {
                const val = /** @type {HTMLSelectElement} */ (e.target).value;
                store.set({ timezone: val });
              }),
            }, [
              option('America/New_York', 'Eastern Time'),
              option('America/Chicago', 'Central Time'),
              option('America/Denver', 'Mountain Time'),
              option('America/Los_Angeles', 'Pacific Time'),
              option('Europe/London', 'London'),
              option('Europe/Berlin', 'Berlin'),
              option('Asia/Tokyo', 'Tokyo'),
            ]),
          ]),
          el('div', { class: 'field' }, [
            el('label', { class: 'label' }, 'Language'),
            el('select', {
              class: 'select',
              value: state.language,
              onChange: /** @type {any} */ ((/** @type {Event} */ e) => {
                const val = /** @type {HTMLSelectElement} */ (e.target).value;
                store.set({ language: val });
              }),
            }, [
              option('en', 'English'),
              option('es', 'Spanish'),
              option('fr', 'French'),
              option('de', 'German'),
              option('ja', 'Japanese'),
            ]),
          ]),
        ]),
        el('div', { class: 'row' }, [
          el('button', {
            class: 'btn btn--sm',
            onClick: () => {
              persist(state);
              toast('Preferences saved', { variant: 'success' });
            },
          }, 'Save Preferences'),
        ]),
      ]),
    ]);

    wrapper.append(header, profile, notifications, preferences);
    mount(container, wrapper);
  };

  const unsubscribe = store.subscribe(render);
  return unsubscribe;

  /**
   * Persist settings to localStorage.
   * @param {SettingsState} state
   */
  function persist(state) {
    storage.set('settings.name', state.name);
    storage.set('settings.email', state.email);
    storage.set('settings.emailNotifs', state.emailNotifs);
    storage.set('settings.pushNotifs', state.pushNotifs);
    storage.set('settings.weeklyReport', state.weeklyReport);
    storage.set('settings.timezone', state.timezone);
    storage.set('settings.language', state.language);
  }
}

/**
 * @param {string} label
 * @param {string} desc
 * @param {boolean} checked
 * @param {(val: boolean) => void} onChange
 * @returns {HTMLDivElement}
 */
function toggleRow(label, desc, checked, onChange) {
  const id = 'toggle-' + Math.random().toString(36).slice(2, 8);
  return el('div', { class: 'settings-row' }, [
    el('div', { class: 'settings-row__info' }, [
      el('p', { class: 'settings-row__label' }, label),
      el('p', { class: 'settings-row__desc' }, desc),
    ]),
    el('label', { class: 'toggle' }, [
      el('input', { type: 'checkbox', id, checked, onChange: () => onChange(!checked) }),
      el('span', { class: 'toggle__track', 'for': id }),
    ]),
  ]);
}

/**
 * @param {string} value
 * @param {string} text
 * @returns {HTMLOptionElement}
 */
function option(value, text) {
  const opt = document.createElement('option');
  opt.value = value;
  opt.textContent = text;
  return opt;
}
