// @ts-check
/**
 * Analytics page -- traffic sources, performance metrics, and conversion funnel.
 */

import { el, mount } from '../dom.js';

/** @type {import('../router.js').PageRender} */
export default function renderAnalytics(container) {
  const wrapper = el('div', { class: 'page-enter' });

  const header = el('div', { class: 'section-header' }, [
    el('div', null, [
      el('h1', { class: 'section-header__title' }, 'Analytics'),
      el('p', { class: 'section-header__subtitle' }, 'Traffic and performance breakdown'),
    ]),
  ]);

  // Top metrics row
  const metrics = el('div', { class: 'grid grid-3' }, [
    metricCard('Page Views', '142,384', '45,291 this week', 72),
    metricCard('Bounce Rate', '34.2%', 'Down 2.1% from last month', 34),
    metricCard('Avg. Duration', '3m 18s', 'Up 12s from last month', 55),
  ]);

  // Traffic sources
  const sources = el('div', { class: 'card' }, [
    el('div', { class: 'card__header' }, [
      el('h3', { class: 'card__title' }, 'Traffic Sources'),
    ]),
    el('div', { class: 'card__body' }, [
      sourceRow('Direct', '42,104', '29.6%'),
      sourceRow('Organic Search', '38,721', '27.2%'),
      sourceRow('Social Media', '24,893', '17.5%'),
      sourceRow('Referral', '18,450', '13.0%'),
      sourceRow('Email', '10,816', '7.6%'),
      sourceRow('Paid Ads', '7,400', '5.2%'),
    ]),
  ]);

  // Conversion funnel
  const funnel = el('div', { class: 'card' }, [
    el('div', { class: 'card__header' }, [
      el('h3', { class: 'card__title' }, 'Conversion Funnel'),
    ]),
    el('div', { class: 'card__body' }, [
      funnelStep('Visitors', '142,384', 100),
      funnelStep('Sign-ups', '28,476', 20),
      funnelStep('Activated', '14,238', 10),
      funnelStep('Paying', '4,271', 3),
    ]),
  ]);

  const bottom = el('div', { class: 'grid grid-2' }, [sources, funnel]);
  wrapper.append(header, metrics, bottom);
  mount(container, wrapper);
}

/**
 * @param {string} title
 * @param {string} value
 * @param {string} desc
 * @param {number} progress
 * @returns {HTMLDivElement}
 */
function metricCard(title, value, desc, progress) {
  return el('div', { class: 'card' }, [
    el('div', { class: 'card__header' }, [
      el('h3', { class: 'card__title' }, title),
    ]),
    el('div', { class: 'card__body' }, [
      el('div', { style: { fontSize: 'var(--text-3xl)', fontWeight: 700, fontFamily: 'var(--font-mono)', letterSpacing: '-0.02em', lineHeight: 1.1 } }, value),
      el('p', { style: { fontSize: 'var(--text-xs)', color: 'var(--fg-muted)', margin: 'var(--space-2) 0 0' } }, desc),
      el('div', { class: 'progress-bar' }, [
        el('div', { class: 'progress-bar__fill', style: { width: progress + '%' } }),
      ]),
    ]),
  ]);
}

/**
 * @param {string} source
 * @param {string} count
 * @param {string} pct
 * @returns {HTMLDivElement}
 */
function sourceRow(source, count, pct) {
  return el('div', { class: 'metric-row' }, [
    el('span', { class: 'metric-row__label' }, source),
    el('span', { class: 'metric-row__value' }, count),
    el('span', { class: 'badge badge--primary' }, pct),
  ]);
}

/**
 * @param {string} label
 * @param {string} count
 * @param {number} pct
 * @returns {HTMLDivElement}
 */
function funnelStep(label, count, pct) {
  return el('div', { class: 'metric-row' }, [
    el('span', { class: 'metric-row__label' }, label),
    el('span', { class: 'metric-row__value' }, count),
    el('div', { style: { width: '120px' } }, [
      el('div', { class: 'progress-bar' }, [
        el('div', { class: 'progress-bar__fill', style: { width: pct + '%' } }),
      ]),
    ]),
  ]);
}
