// @ts-check
/**
 * Overview page -- KPI stat cards, mini bar chart, and recent activity feed.
 */

import { el, mount } from '../dom.js';

/** @type {import('../router.js').PageRender} */
export default function renderOverview(container) {
  const wrapper = el('div', { class: 'page-enter' });

  // Section header
  const header = el('div', { class: 'section-header' }, [
    el('div', null, [
      el('h1', { class: 'section-header__title' }, 'Overview'),
      el('p', { class: 'section-header__subtitle' }, 'Your dashboard at a glance'),
    ]),
  ]);

  // Stat cards
  const stats = el('div', { class: 'grid grid-4' }, [
    statCard('Total Revenue', '$48,290', '+12.5%', true),
    statCard('Active Users', '2,847', '+8.2%', true),
    statCard('Conversion Rate', '3.24%', '-0.4%', false),
    statCard('Avg. Session', '4m 32s', '+18.7%', true),
  ]);

  // Chart + Activity split
  const split = el('div', { class: 'grid grid-2' }, [
    chartCard(),
    activityCard(),
  ]);

  wrapper.append(header, stats, split);
  mount(container, wrapper);
}

/**
 * @param {string} label
 * @param {string} value
 * @param {string} change
 * @param {boolean} isUp
 * @returns {HTMLDivElement}
 */
function statCard(label, value, change, isUp) {
  return el('div', { class: 'stat-card' }, [
    el('div', { class: 'stat-card__label' }, label),
    el('div', { class: 'stat-card__value' }, value),
    el('span', {
      class: ['stat-card__change', isUp ? 'stat-card__change--up' : 'stat-card__change--down'],
    }, [
      el('span', null, isUp ? '\u2191' : '\u2193'),
      change,
    ]),
  ]);
}

/** @returns {HTMLDivElement} */
function chartCard() {
  const data = [35, 55, 42, 68, 48, 72, 60, 80, 58, 90, 75, 85];
  const labels = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const max = Math.max(...data);

  const bars = el('div', { class: 'chart-bar-container' });
  for (const val of data) {
    const pct = (val / max) * 100;
    const bar = el('div', {
      class: 'chart-bar',
      style: { height: pct + '%' },
      title: val.toString(),
    });
    bars.appendChild(bar);
  }

  const labelRow = el('div', { class: 'chart-labels' });
  for (const lbl of labels) {
    labelRow.appendChild(el('span', { class: 'chart-label' }, lbl));
  }

  return el('div', { class: 'card' }, [
    el('div', { class: 'card__header' }, [
      el('h3', { class: 'card__title' }, 'Monthly Revenue'),
      el('p', { style: { fontSize: 'var(--text-xs)', color: 'var(--fg-muted)', margin: 0 } }, 'Last 12 months'),
    ]),
    el('div', { class: 'card__body' }, [
      bars,
      labelRow,
    ]),
  ]);
}

/** @returns {HTMLDivElement} */
function activityCard() {
  const items = [
    { text: 'New user signup spike detected', time: '2 min ago', color: 'accent' },
    { text: 'Payment of $1,240 processed', time: '18 min ago', color: 'success' },
    { text: 'Server CPU usage above 80%', time: '1 hr ago', color: 'warning' },
    { text: 'Deployment v2.4.1 completed', time: '3 hrs ago', color: 'success' },
    { text: 'API rate limit warning', time: '5 hrs ago', color: 'danger' },
    { text: 'New feature flag enabled', time: '8 hrs ago', color: 'accent' },
  ];

  const list = el('div', null);
  for (const item of items) {
    list.appendChild(el('div', { class: 'activity-item' }, [
      el('div', { class: ['activity-item__dot', `activity-item__dot--${item.color}`] }),
      el('div', { class: 'activity-item__content' }, [
        el('p', { class: 'activity-item__text' }, item.text),
        el('p', { class: 'activity-item__time' }, item.time),
      ]),
    ]));
  }

  return el('div', { class: 'card' }, [
    el('div', { class: 'card__header' }, [
      el('h3', { class: 'card__title' }, 'Recent Activity'),
    ]),
    el('div', { class: 'card__body' }, list),
  ]);
}
