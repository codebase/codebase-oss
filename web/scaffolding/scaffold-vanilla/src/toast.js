// @ts-check
/**
 * Toast / notification helper. Append into #toasts container and auto-remove.
 *
 *   toast('Saved');
 *   toast('Build failed', { variant: 'danger', duration: 5000 });
 */

import { el } from './dom.js';

const DEFAULT_DURATION = 3000;

/**
 * @typedef {'default' | 'success' | 'danger' | 'warning'} ToastVariant
 *
 * @typedef {object} ToastOptions
 * @property {ToastVariant} [variant]
 * @property {number} [duration]  ms; 0 to disable auto-dismiss.
 */

/**
 * @param {string} message
 * @param {ToastOptions} [options]
 * @returns {() => void} disposer — dismiss the toast early
 */
export function toast(message, { variant = 'default', duration = DEFAULT_DURATION } = {}) {
  const stack = document.getElementById('toasts');
  if (!stack) {
    console.warn('Toast stack #toasts not found, message was:', message);
    return () => {};
  }

  const node = el('div', {
    class: ['toast', variant !== 'default' ? `toast--${variant}` : null],
    role: 'status',
  }, message);

  stack.appendChild(node);

  if (duration > 0) {
    setTimeout(() => {
      node.style.opacity = '0';
      node.style.transition = 'opacity 180ms';
      setTimeout(() => node.remove(), 200);
    }, duration);
  }

  return () => node.remove();
}
