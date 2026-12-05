'use client';

import { Drawer, type DrawerProps } from '@mantine/core';

/**
 * The one surface every admin create/edit/confirm form opens in.
 *
 * Operator forms are long (a reason field, a before/after summary, a dozen
 * inputs) and they sit next to the table the operator is reading. A centred
 * modal covers that table and clips its own body once the form outgrows the
 * viewport; a right-hand drawer slides in beside the data and scrolls on its
 * own. Every add/edit surface uses this so the interaction is the same
 * wherever an operator is working.
 *
 * Drop-in for Mantine `Modal`: same `opened` / `onClose` / `title` / `size`
 * contract, so a call site converts by swapping the tag. `centered` is the one
 * Modal prop with no meaning here — a drawer is anchored, not centred.
 */
type DrawerSlot = 'root' | 'inner' | 'content' | 'header' | 'title' | 'body' | 'close' | 'overlay';

/**
 * Object form only. Mantine also accepts a `styles` callback, but that form
 * replaces the defaults below wholesale — including the flex column the body
 * needs to scroll — so a caller could silently break the drawer layout.
 */
export type AdminDrawerProps = Omit<DrawerProps, 'position' | 'styles'> & {
  styles?: Partial<Record<DrawerSlot, React.CSSProperties>>;
};

const BASE: Partial<Record<DrawerSlot, React.CSSProperties>> = {
  content: {
    background: '#0a0a0f',
    color: 'rgba(255,255,255,0.9)',
    display: 'flex',
    flexDirection: 'column',
  },
  header: {
    background: '#0a0a0f',
    color: 'rgba(255,255,255,0.9)',
    borderBottom: '1px solid rgba(255,255,255,0.08)',
  },
  // Long forms scroll inside the drawer instead of clipping.
  body: { flex: 1, overflowY: 'auto' },
};

export function AdminDrawer({
  size = 'md',
  padding = 'lg',
  children,
  styles,
  ...rest
}: AdminDrawerProps) {
  // Merge per slot so an override tweaks a slot rather than replacing it.
  const merged: Partial<Record<DrawerSlot, React.CSSProperties>> = { ...BASE };
  for (const [slot, value] of Object.entries(styles ?? {}) as [DrawerSlot, React.CSSProperties][]) {
    merged[slot] = { ...merged[slot], ...value };
  }

  return (
    <Drawer
      position="right"
      size={size}
      padding={padding}
      overlayProps={{ backgroundOpacity: 0.55, blur: 2 }}
      styles={merged}
      {...rest}
    >
      {children}
    </Drawer>
  );
}
