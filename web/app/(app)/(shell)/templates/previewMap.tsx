'use client';

import type { ReactElement } from 'react';
import { NEW_PREVIEW_MAP } from './previewRenderers';

// ─── Mini Preview Renderers ───────────────────────────────────────────────

const previewBg = '#0d1117';
const previewFg = '#e6edf3';
const previewMuted = '#484f58';
const previewBorder = '#21262d';
const previewPrimary = '#3b82f6';
const previewCard = '#161b22';

function LandingPreview() {
  return (
    <div style={{ background: previewBg, color: previewFg, padding: 12, borderRadius: 8, height: 200, display: 'flex', flexDirection: 'column', gap: 6, fontFamily: "'Inter', sans-serif", fontSize: 9, overflow: 'hidden' }}>
      <div style={{ textAlign: 'center', padding: '12px 0 6px' }}>
        <div style={{ fontSize: 14, fontWeight: 700, letterSpacing: '-0.02em' }}>Ship Faster</div>
        <div style={{ color: previewMuted, fontSize: 8, marginTop: 2 }}>The modern platform for building apps</div>
        <div style={{ display: 'flex', gap: 4, justifyContent: 'center', marginTop: 8 }}>
          <div style={{ background: previewPrimary, color: '#fff', padding: '3px 10px', borderRadius: 4, fontSize: 8, fontWeight: 600 }}>Get Started</div>
          <div style={{ border: `1px solid ${previewBorder}`, padding: '3px 10px', borderRadius: 4, fontSize: 8 }}>Learn More</div>
        </div>
      </div>
      <div style={{ display: 'flex', gap: 4, marginTop: 'auto' }}>
        {['⚡ Fast', '🔒 Secure', '📊 Analytics'].map((f) => (
          <div key={f} style={{ flex: 1, background: previewCard, border: `1px solid ${previewBorder}`, borderRadius: 4, padding: '6px 4px', textAlign: 'center', fontSize: 8 }}>{f}</div>
        ))}
      </div>
    </div>
  );
}

function DashboardPreview() {
  return (
    <div style={{ background: previewBg, color: previewFg, borderRadius: 8, height: 200, display: 'flex', overflow: 'hidden', fontFamily: "'Inter', sans-serif", fontSize: 9 }}>
      <div style={{ width: 36, background: previewCard, borderRight: `1px solid ${previewBorder}`, padding: '8px 4px', display: 'flex', flexDirection: 'column', gap: 6, alignItems: 'center' }}>
        {['☰', '📊', '👤', '⚙'].map((i) => <div key={i} style={{ fontSize: 10, opacity: 0.6 }}>{i}</div>)}
      </div>
      <div style={{ flex: 1, padding: 8, display: 'flex', flexDirection: 'column', gap: 6 }}>
        <div style={{ display: 'flex', gap: 4 }}>
          {[{ l: 'Revenue', v: '$15,231' }, { l: 'Users', v: '+2,350' }].map((s) => (
            <div key={s.l} style={{ flex: 1, background: previewCard, border: `1px solid ${previewBorder}`, borderRadius: 4, padding: '6px 8px' }}>
              <div style={{ color: previewMuted, fontSize: 7 }}>{s.l}</div>
              <div style={{ fontWeight: 700, fontSize: 12 }}>{s.v}</div>
              <svg width="100%" height="16" viewBox="0 0 80 16"><polyline points="0,14 15,10 30,12 45,6 60,8 80,2" fill="none" stroke={previewPrimary} strokeWidth="1.5" strokeLinecap="round" /></svg>
            </div>
          ))}
        </div>
        <div style={{ flex: 1, background: previewCard, border: `1px solid ${previewBorder}`, borderRadius: 4, padding: 6 }}>
          <div style={{ fontSize: 8, fontWeight: 600, marginBottom: 4 }}>Payments</div>
          {['ken99@ex...  $316', 'abe45@ex...  $242', 'mons@ex...  $837'].map((r, i) => (
            <div key={i} style={{ display: 'flex', justifyContent: 'space-between', fontSize: 7, padding: '2px 0', borderBottom: `1px solid ${previewBorder}`, color: previewMuted }}>
              <span style={{ display: 'flex', alignItems: 'center', gap: 3 }}><span style={{ width: 4, height: 4, borderRadius: '50%', background: i < 2 ? '#22c55e' : '#f59e0b' }} />{r.split('  ')[0]}</span>
              <span style={{ color: previewFg }}>{r.split('  ')[1]}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

function KanbanPreview() {
  return (
    <div style={{ background: previewBg, color: previewFg, borderRadius: 8, height: 200, padding: 8, display: 'flex', gap: 4, fontFamily: "'Inter', sans-serif", fontSize: 8, overflow: 'hidden' }}>
      {[{ title: 'To Do', count: 3, cards: ['Design mockups', 'Write tests'] }, { title: 'In Progress', count: 2, cards: ['API endpoints', 'Auth flow'] }, { title: 'Done', count: 4, cards: ['Setup project', 'Database schema'] }].map((col) => (
        <div key={col.title} style={{ flex: 1, background: previewCard, border: `1px solid ${previewBorder}`, borderRadius: 4, padding: 6, display: 'flex', flexDirection: 'column', gap: 4 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span style={{ fontWeight: 600, fontSize: 8 }}>{col.title}</span>
            <span style={{ fontSize: 7, color: previewMuted, background: previewBg, padding: '1px 4px', borderRadius: 3 }}>{col.count}</span>
          </div>
          {col.cards.map((c) => (
            <div key={c} style={{ background: previewBg, border: `1px solid ${previewBorder}`, borderRadius: 3, padding: '4px 6px', fontSize: 7 }}>{c}</div>
          ))}
        </div>
      ))}
    </div>
  );
}

function ECommercePreview() {
  return (
    <div style={{ background: previewBg, color: previewFg, borderRadius: 8, height: 200, padding: 8, fontFamily: "'Inter', sans-serif", fontSize: 8, overflow: 'hidden', display: 'flex', flexDirection: 'column', gap: 6 }}>
      <div style={{ height: 20, border: `1px solid ${previewBorder}`, borderRadius: 4, padding: '0 8px', display: 'flex', alignItems: 'center', color: previewMuted, fontSize: 8 }}>🔍 Search products...</div>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 4, flex: 1 }}>
        {[{ name: 'Headphones', price: '$129' }, { name: 'Keyboard', price: '$89' }, { name: 'Monitor', price: '$449' }, { name: 'Mouse', price: '$59' }].map((p) => (
          <div key={p.name} style={{ background: previewCard, border: `1px solid ${previewBorder}`, borderRadius: 4, padding: 6, display: 'flex', flexDirection: 'column' }}>
            <div style={{ background: previewBg, borderRadius: 3, height: 28, marginBottom: 4, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 14 }}>🖼</div>
            <div style={{ fontSize: 8, fontWeight: 500 }}>{p.name}</div>
            <div style={{ fontSize: 9, fontWeight: 700, color: previewPrimary }}>{p.price}</div>
          </div>
        ))}
      </div>
    </div>
  );
}

function PortfolioPreview() {
  return (
    <div style={{ background: previewBg, color: previewFg, borderRadius: 8, height: 200, padding: 12, fontFamily: "'Inter', sans-serif", fontSize: 9, overflow: 'hidden', display: 'flex', flexDirection: 'column', gap: 8 }}>
      <div>
        <div style={{ fontSize: 12, fontWeight: 700 }}>Jane Developer</div>
        <div style={{ color: previewMuted, fontSize: 8 }}>Full-Stack Engineer · San Francisco</div>
      </div>
      <div style={{ display: 'flex', gap: 4 }}>
        {['React', 'TypeScript', 'Node.js'].map((s) => (
          <div key={s} style={{ background: `${previewPrimary}22`, color: previewPrimary, padding: '2px 6px', borderRadius: 3, fontSize: 7, fontWeight: 500 }}>{s}</div>
        ))}
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 4, flex: 1 }}>
        {[1, 2, 3].map((i) => (
          <div key={i} style={{ background: previewCard, border: `1px solid ${previewBorder}`, borderRadius: 4, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 14 }}>📁</div>
        ))}
      </div>
    </div>
  );
}

function ChatPreview() {
  return (
    <div style={{ background: previewBg, color: previewFg, borderRadius: 8, height: 200, padding: 10, fontFamily: "'Inter', sans-serif", fontSize: 9, overflow: 'hidden', display: 'flex', flexDirection: 'column', gap: 6 }}>
      <div style={{ fontSize: 10, fontWeight: 600, paddingBottom: 4, borderBottom: `1px solid ${previewBorder}` }}>Chat</div>
      <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 6, justifyContent: 'flex-end' }}>
        <div style={{ display: 'flex', gap: 4, alignItems: 'flex-end' }}>
          <div style={{ width: 16, height: 16, borderRadius: '50%', background: '#6366f1', flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 7, color: '#fff' }}>S</div>
          <div style={{ background: previewCard, border: `1px solid ${previewBorder}`, borderRadius: 6, padding: '4px 8px', fontSize: 8, maxWidth: '75%' }}>Hi! How can I help you?</div>
        </div>
        <div style={{ display: 'flex', gap: 4, alignItems: 'flex-end', flexDirection: 'row-reverse' }}>
          <div style={{ background: previewPrimary, color: '#fff', borderRadius: 6, padding: '4px 8px', fontSize: 8, maxWidth: '75%' }}>I need help with my project</div>
        </div>
      </div>
      <div style={{ height: 22, border: `1px solid ${previewBorder}`, borderRadius: 4, padding: '0 8px', display: 'flex', alignItems: 'center', color: previewMuted, fontSize: 8 }}>Type a message...</div>
    </div>
  );
}

function AdminPreview() {
  return (
    <div style={{ background: previewBg, color: previewFg, borderRadius: 8, height: 200, display: 'flex', overflow: 'hidden', fontFamily: "'Inter', sans-serif", fontSize: 8 }}>
      <div style={{ width: 44, background: previewCard, borderRight: `1px solid ${previewBorder}`, padding: '8px 4px', display: 'flex', flexDirection: 'column', gap: 4 }}>
        {['Dashboard', 'Users', 'Roles', 'Settings'].map((n) => (
          <div key={n} style={{ padding: '3px 4px', borderRadius: 3, fontSize: 7, color: n === 'Users' ? previewPrimary : previewMuted, background: n === 'Users' ? `${previewPrimary}15` : 'transparent' }}>{n}</div>
        ))}
      </div>
      <div style={{ flex: 1, padding: 8, display: 'flex', flexDirection: 'column', gap: 4 }}>
        <div style={{ fontWeight: 600, fontSize: 10 }}>User Management</div>
        <div style={{ flex: 1, border: `1px solid ${previewBorder}`, borderRadius: 4, overflow: 'hidden' }}>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 60px', padding: '4px 6px', background: previewCard, fontSize: 7, fontWeight: 500, color: previewMuted, borderBottom: `1px solid ${previewBorder}` }}><span>Name</span><span>Role</span><span>Status</span></div>
          {[{ n: 'Alice', r: 'Admin', s: '🟢' }, { n: 'Bob', r: 'Editor', s: '🟢' }, { n: 'Carol', r: 'Viewer', s: '🔴' }].map((u) => (
            <div key={u.n} style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 60px', padding: '3px 6px', fontSize: 7, borderBottom: `1px solid ${previewBorder}` }}><span>{u.n}</span><span style={{ color: previewMuted }}>{u.r}</span><span>{u.s}</span></div>
          ))}
        </div>
      </div>
    </div>
  );
}

function BlogPreview() {
  return (
    <div style={{ background: previewBg, color: previewFg, borderRadius: 8, height: 200, padding: 10, fontFamily: "'Inter', sans-serif", fontSize: 8, overflow: 'hidden', display: 'flex', flexDirection: 'column', gap: 6 }}>
      <div style={{ background: previewCard, border: `1px solid ${previewBorder}`, borderRadius: 6, padding: 8 }}>
        <div style={{ fontSize: 10, fontWeight: 700 }}>Getting Started with React</div>
        <div style={{ color: previewMuted, fontSize: 7, marginTop: 2 }}>A comprehensive guide to modern React development patterns...</div>
        <div style={{ display: 'flex', gap: 6, marginTop: 4, color: previewMuted, fontSize: 7 }}><span>📅 Apr 2</span><span>⏱ 5 min read</span></div>
      </div>
      {['TypeScript Best Practices', 'CSS Grid Mastery'].map((t) => (
        <div key={t} style={{ background: previewCard, border: `1px solid ${previewBorder}`, borderRadius: 4, padding: '6px 8px', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <div><div style={{ fontWeight: 500, fontSize: 8 }}>{t}</div><div style={{ color: previewMuted, fontSize: 7 }}>3 min read</div></div>
          <span style={{ color: previewMuted }}>→</span>
        </div>
      ))}
    </div>
  );
}

function QuizPreview() {
  return (
    <div style={{ background: previewBg, color: previewFg, borderRadius: 8, height: 200, padding: 10, fontFamily: "'Inter', sans-serif", fontSize: 9, overflow: 'hidden', display: 'flex', flexDirection: 'column', gap: 6 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 8 }}><span style={{ color: previewMuted }}>Question 3 of 10</span><span style={{ color: '#f59e0b' }}>⏱ 0:23</span></div>
      <div style={{ height: 3, background: previewCard, borderRadius: 2 }}><div style={{ width: '30%', height: '100%', background: previewPrimary, borderRadius: 2 }} /></div>
      <div style={{ fontWeight: 600, fontSize: 11, margin: '4px 0' }}>What does CSS stand for?</div>
      {['Cascading Style Sheets', 'Computer Style System', 'Creative Style Syntax', 'Coded Sheet Style'].map((o, i) => (
        <div key={o} style={{ background: i === 0 ? `${previewPrimary}15` : previewCard, border: `1px solid ${i === 0 ? previewPrimary : previewBorder}`, borderRadius: 4, padding: '4px 8px', fontSize: 8, cursor: 'pointer' }}>{o}</div>
      ))}
    </div>
  );
}

function FormBuilderPreview() {
  return (
    <div style={{ background: previewBg, color: previewFg, borderRadius: 8, height: 200, display: 'flex', overflow: 'hidden', fontFamily: "'Inter', sans-serif", fontSize: 8 }}>
      <div style={{ width: 50, background: previewCard, borderRight: `1px solid ${previewBorder}`, padding: 6, display: 'flex', flexDirection: 'column', gap: 3 }}>
        <div style={{ fontSize: 7, color: previewMuted, fontWeight: 600, marginBottom: 2 }}>Fields</div>
        {['Aa Text', '# Number', '@ Email', '☐ Check', '◉ Radio'].map((f) => (
          <div key={f} style={{ background: previewBg, border: `1px solid ${previewBorder}`, borderRadius: 3, padding: '2px 4px', fontSize: 7, textAlign: 'center' }}>{f}</div>
        ))}
      </div>
      <div style={{ flex: 1, padding: 8, display: 'flex', flexDirection: 'column', gap: 4 }}>
        <div style={{ fontWeight: 600, fontSize: 9 }}>Form Preview</div>
        {['Full Name', 'Email Address'].map((l) => (
          <div key={l}><div style={{ fontSize: 7, marginBottom: 2, fontWeight: 500 }}>{l}</div><div style={{ height: 18, border: `1px solid ${previewBorder}`, borderRadius: 3, background: previewCard }} /></div>
        ))}
        <div style={{ display: 'flex', gap: 4, fontSize: 7, alignItems: 'center' }}>
          <div style={{ width: 10, height: 10, border: `1px solid ${previewBorder}`, borderRadius: 2 }} />
          <span>I agree to the terms</span>
        </div>
        <div style={{ background: previewPrimary, color: '#fff', padding: '3px 8px', borderRadius: 3, fontSize: 8, fontWeight: 600, textAlign: 'center', marginTop: 'auto' }}>Submit</div>
      </div>
    </div>
  );
}

function RealtimePreview() {
  return (
    <div style={{ background: previewBg, color: previewFg, borderRadius: 8, height: 200, padding: 8, fontFamily: "'Inter', sans-serif", fontSize: 8, overflow: 'hidden', display: 'flex', flexDirection: 'column', gap: 6 }}>
      <div style={{ display: 'flex', gap: 4 }}>
        {[{ l: 'CPU', v: '67%', c: '#22c55e' }, { l: 'Memory', v: '4.2GB', c: '#f59e0b' }, { l: 'Disk', v: '82%', c: '#ef4444' }].map((g) => (
          <div key={g.l} style={{ flex: 1, background: previewCard, border: `1px solid ${previewBorder}`, borderRadius: 4, padding: 6, textAlign: 'center' }}>
            <div style={{ color: previewMuted, fontSize: 7 }}>{g.l}</div>
            <div style={{ fontWeight: 700, fontSize: 11, color: g.c }}>{g.v}</div>
          </div>
        ))}
      </div>
      <div style={{ flex: 1, background: previewCard, border: `1px solid ${previewBorder}`, borderRadius: 4, padding: 6 }}>
        <div style={{ fontSize: 8, fontWeight: 600, marginBottom: 4 }}>Network I/O</div>
        <svg width="100%" height="40" viewBox="0 0 120 40"><polyline points="0,30 10,28 20,25 30,20 40,22 50,15 60,18 70,10 80,12 90,8 100,14 110,6 120,10" fill="none" stroke="#22c55e" strokeWidth="1.5" /><polyline points="0,35 10,32 20,30 30,28 40,26 50,30 60,24 70,28 80,22 90,25 100,20 110,22 120,18" fill="none" stroke={previewPrimary} strokeWidth="1.5" /></svg>
      </div>
      <div style={{ display: 'flex', gap: 4 }}>
        {['● API: Healthy', '● DB: Healthy', '● Cache: Warning'].map((s) => (
          <div key={s} style={{ flex: 1, fontSize: 7, color: s.includes('Warning') ? '#f59e0b' : '#22c55e', textAlign: 'center' }}>{s}</div>
        ))}
      </div>
    </div>
  );
}

function DocsPreview() {
  return (
    <div style={{ background: previewBg, color: previewFg, borderRadius: 8, height: 200, display: 'flex', overflow: 'hidden', fontFamily: "'Inter', sans-serif", fontSize: 8 }}>
      <div style={{ width: 56, background: previewCard, borderRight: `1px solid ${previewBorder}`, padding: 6, display: 'flex', flexDirection: 'column', gap: 2 }}>
        <div style={{ fontSize: 7, fontWeight: 600, color: previewMuted, marginBottom: 2 }}>Docs</div>
        {['Introduction', 'Quick Start', 'Installation', 'API Reference', 'Examples'].map((n, i) => (
          <div key={n} style={{ fontSize: 7, padding: '2px 4px', borderRadius: 2, color: i === 1 ? previewPrimary : previewMuted, background: i === 1 ? `${previewPrimary}15` : 'transparent' }}>{n}</div>
        ))}
      </div>
      <div style={{ flex: 1, padding: 10, display: 'flex', flexDirection: 'column', gap: 4 }}>
        <div style={{ fontWeight: 700, fontSize: 12 }}>Quick Start</div>
        <div style={{ color: previewMuted, fontSize: 8 }}>Get up and running in minutes.</div>
        <div style={{ background: '#1a1e2e', borderRadius: 4, padding: 6, fontFamily: 'monospace', fontSize: 7, color: '#a5b4fc' }}>
          {`$ npm install`}<br />{`$ npm run dev`}
        </div>
        <div style={{ fontSize: 8, lineHeight: 1.5, color: previewMuted }}>Open your browser and navigate to <span style={{ color: previewPrimary }}>localhost:3000</span></div>
      </div>
    </div>
  );
}

export const PREVIEW_MAP: Record<string, () => ReactElement> = {
  'saas-landing': LandingPreview,
  'analytics-dashboard': DashboardPreview,
  'kanban-board': KanbanPreview,
  'ecommerce-storefront': ECommercePreview,
  'developer-portfolio': PortfolioPreview,
  'chat-interface': ChatPreview,
  'admin-panel': AdminPreview,
  'blog-cms': BlogPreview,
  'quiz-game': QuizPreview,
  'form-builder': FormBuilderPreview,
  'realtime-monitor': RealtimePreview,
  'docs-site': DocsPreview,
  ...NEW_PREVIEW_MAP,
};
