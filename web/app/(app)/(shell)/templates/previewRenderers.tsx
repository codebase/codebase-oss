"use client";

import type { ReactElement } from "react";
import { useTranslations } from "next-intl";

// ─── Shared preview tokens ───────────────────────────────────────────────
const bg = "#0d1117";
const fg = "#e6edf3";
const mt = "#484f58";
const bd = "#21262d";
const pr = "#3b82f6";
const cd = "#161b22";

const wrap = {
  background: bg,
  color: fg,
  borderRadius: 8,
  height: 200,
  fontFamily: "'Inter', sans-serif",
  fontSize: 9,
  overflow: "hidden" as const,
};

// ─── P0 Previews ─────────────────────────────────────────────────────────

export function SaasStarterPreview() {
  return (
    <div style={{ ...wrap, display: "flex" }}>
      <div
        style={{
          width: 44,
          background: cd,
          borderRight: `1px solid ${bd}`,
          padding: "8px 4px",
          display: "flex",
          flexDirection: "column",
          gap: 4,
        }}
      >
        {["🏠 Home", "📊 Dash", "⚙ Settings", "💳 Billing"].map((n, i) => (
          <div
            key={n}
            style={{
              padding: "3px 4px",
              borderRadius: 3,
              fontSize: 7,
              color: i === 1 ? pr : mt,
              background: i === 1 ? `${pr}15` : "transparent",
            }}
          >
            {n}
          </div>
        ))}
      </div>
      <div
        style={{
          flex: 1,
          padding: 8,
          display: "flex",
          flexDirection: "column",
          gap: 6,
        }}
      >
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
          }}
        >
          <div style={{ fontWeight: 600, fontSize: 10 }}>Dashboard</div>
          <div
            style={{
              width: 18,
              height: 18,
              borderRadius: "50%",
              background: `${pr}22`,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              fontSize: 8,
            }}
          >
            👤
          </div>
        </div>
        <div style={{ display: "flex", gap: 4 }}>
          {[
            { l: "MRR", v: "$12.4k" },
            { l: "Users", v: "1,847" },
            { l: "Churn", v: "2.1%" },
          ].map((s) => (
            <div
              key={s.l}
              style={{
                flex: 1,
                background: cd,
                border: `1px solid ${bd}`,
                borderRadius: 4,
                padding: "4px 6px",
              }}
            >
              <div style={{ color: mt, fontSize: 7 }}>{s.l}</div>
              <div style={{ fontWeight: 700, fontSize: 10 }}>{s.v}</div>
            </div>
          ))}
        </div>
        <div
          style={{
            flex: 1,
            background: cd,
            border: `1px solid ${bd}`,
            borderRadius: 4,
            padding: 6,
          }}
        >
          <div style={{ fontSize: 8, fontWeight: 600, marginBottom: 4 }}>
            Revenue
          </div>
          <svg width="100%" height="36" viewBox="0 0 100 36">
            <polyline
              points="0,30 15,26 30,22 45,18 60,14 75,10 100,6"
              fill="none"
              stroke={pr}
              strokeWidth="1.5"
            />
            <polyline
              points="0,30 15,26 30,22 45,18 60,14 75,10 100,6"
              fill={`${pr}15`}
              stroke="none"
            />
            <polyline
              points="0,30 100,30 100,6 75,10 60,14 45,18 30,22 15,26"
              fill={`${pr}10`}
            />
          </svg>
        </div>
      </div>
    </div>
  );
}

export function TodoPreview() {
  const t = useTranslations("templates.preview.todo");
  const filters = t.raw("filters") as string[];
  const tasks = t.raw("tasks") as Array<{
    title: string;
    priority: string;
  }>;

  return (
    <div
      style={{
        ...wrap,
        padding: 10,
        display: "flex",
        flexDirection: "column",
        gap: 6,
      }}
    >
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
        }}
      >
        <div style={{ fontWeight: 700, fontSize: 11 }}>{t("title")}</div>
        <div
          style={{
            background: pr,
            color: "#fff",
            padding: "2px 8px",
            borderRadius: 4,
            fontSize: 7,
            fontWeight: 600,
          }}
        >
          {t("add")}
        </div>
      </div>
      <div style={{ display: "flex", gap: 4, fontSize: 7 }}>
        {filters.map((f, i) => (
          <div
            key={f}
            style={{
              padding: "2px 8px",
              borderRadius: 3,
              background: i === 0 ? `${pr}20` : "transparent",
              color: i === 0 ? pr : mt,
              border: `1px solid ${i === 0 ? pr : bd}`,
            }}
          >
            {f}
          </div>
        ))}
      </div>
      {tasks.map((task, index) => {
        const isDone = index === 2;
        return (
          <div
            key={task.title}
            style={{
              display: "flex",
              alignItems: "center",
              gap: 6,
              padding: "4px 6px",
              background: cd,
              border: `1px solid ${bd}`,
              borderRadius: 4,
            }}
          >
            <div
              style={{
                width: 10,
                height: 10,
                borderRadius: 2,
                border: `1px solid ${isDone ? "#22c55e" : bd}`,
                background: isDone ? "#22c55e" : "transparent",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                fontSize: 6,
                color: "#fff",
              }}
            >
              {isDone ? "✓" : ""}
            </div>
            <span
              style={{
                fontSize: 8,
                textDecoration: isDone ? "line-through" : "none",
                color: isDone ? mt : fg,
                flex: 1,
              }}
            >
              {task.title}
            </span>
            <span style={{ fontSize: 7 }}>{task.priority}</span>
          </div>
        );
      })}
    </div>
  );
}

export function RestApiPreview() {
  return (
    <div style={{ ...wrap, display: "flex" }}>
      <div
        style={{
          width: 56,
          background: cd,
          borderRight: `1px solid ${bd}`,
          padding: 6,
          display: "flex",
          flexDirection: "column",
          gap: 2,
        }}
      >
        <div
          style={{ fontSize: 7, fontWeight: 600, color: mt, marginBottom: 2 }}
        >
          Endpoints
        </div>
        {[
          { m: "GET", c: "#22c55e" },
          { m: "POST", c: "#3b82f6" },
          { m: "PUT", c: "#f59e0b" },
          { m: "DEL", c: "#ef4444" },
        ].map((e) => (
          <div
            key={e.m}
            style={{
              display: "flex",
              gap: 3,
              alignItems: "center",
              fontSize: 7,
              padding: "2px 3px",
              borderRadius: 2,
            }}
          >
            <span
              style={{
                color: e.c,
                fontWeight: 700,
                fontFamily: "monospace",
                fontSize: 6,
              }}
            >
              {e.m}
            </span>
            <span style={{ color: mt }}>/users</span>
          </div>
        ))}
      </div>
      <div
        style={{
          flex: 1,
          padding: 8,
          display: "flex",
          flexDirection: "column",
          gap: 4,
        }}
      >
        <div style={{ display: "flex", gap: 4, alignItems: "center" }}>
          <div
            style={{
              background: "#22c55e20",
              color: "#22c55e",
              padding: "1px 6px",
              borderRadius: 3,
              fontSize: 7,
              fontWeight: 700,
            }}
          >
            GET
          </div>
          <div style={{ fontSize: 8, fontFamily: "monospace", color: mt }}>
            /api/users
          </div>
        </div>
        <div
          style={{
            flex: 1,
            background: "#1a1e2e",
            borderRadius: 4,
            padding: 6,
            fontFamily: "monospace",
            fontSize: 7,
            color: "#a5b4fc",
          }}
        >
          {"{"}
          <br />
          {'  "status": 200,'}
          <br />
          {'  "data": [{ "id": 1 }]'}
          <br />
          {"}"}
        </div>
        <div style={{ display: "flex", gap: 4, fontSize: 7 }}>
          <span style={{ color: "#22c55e" }}>● 200 OK</span>
          <span style={{ color: mt }}>· 42ms</span>
        </div>
      </div>
    </div>
  );
}

export function ProductLaunchPreview() {
  return (
    <div
      style={{
        ...wrap,
        padding: 12,
        display: "flex",
        flexDirection: "column",
        gap: 8,
        alignItems: "center",
        textAlign: "center",
      }}
    >
      <div style={{ fontSize: 12, fontWeight: 700 }}>
        Something Big is Coming
      </div>
      <div style={{ color: mt, fontSize: 8 }}>
        Be the first to experience the future
      </div>
      <div style={{ display: "flex", gap: 6 }}>
        {[
          { v: "12", l: "Days" },
          { v: "08", l: "Hrs" },
          { v: "42", l: "Min" },
        ].map((t) => (
          <div
            key={t.l}
            style={{
              background: cd,
              border: `1px solid ${bd}`,
              borderRadius: 4,
              padding: "4px 8px",
              minWidth: 32,
            }}
          >
            <div style={{ fontSize: 14, fontWeight: 700, color: pr }}>
              {t.v}
            </div>
            <div style={{ fontSize: 6, color: mt }}>{t.l}</div>
          </div>
        ))}
      </div>
      <div style={{ display: "flex", gap: 4, width: "80%" }}>
        <div
          style={{
            flex: 1,
            height: 22,
            border: `1px solid ${bd}`,
            borderRadius: 4,
            padding: "0 6px",
            display: "flex",
            alignItems: "center",
            color: mt,
            fontSize: 7,
          }}
        >
          your@email.com
        </div>
        <div
          style={{
            background: pr,
            color: "#fff",
            padding: "4px 10px",
            borderRadius: 4,
            fontSize: 7,
            fontWeight: 600,
          }}
        >
          Join
        </div>
      </div>
      <div style={{ width: "70%", height: 4, background: cd, borderRadius: 2 }}>
        <div
          style={{
            width: "68%",
            height: "100%",
            background: `linear-gradient(90deg, ${pr}, #8b5cf6)`,
            borderRadius: 2,
          }}
        />
      </div>
      <div style={{ fontSize: 7, color: mt }}>2,847 / 5,000 spots claimed</div>
    </div>
  );
}

export function WeatherPreview() {
  return (
    <div
      style={{
        ...wrap,
        padding: 10,
        display: "flex",
        flexDirection: "column",
        gap: 6,
      }}
    >
      <div
        style={{
          height: 18,
          border: `1px solid ${bd}`,
          borderRadius: 4,
          padding: "0 8px",
          display: "flex",
          alignItems: "center",
          color: mt,
          fontSize: 7,
        }}
      >
        🔍 Search city...
      </div>
      <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
        <div style={{ fontSize: 28, lineHeight: 1 }}>☀️</div>
        <div>
          <div style={{ fontSize: 20, fontWeight: 700 }}>24°</div>
          <div style={{ fontSize: 7, color: mt }}>San Francisco</div>
        </div>
        <div
          style={{
            marginLeft: "auto",
            fontSize: 7,
            color: mt,
            textAlign: "right",
          }}
        >
          <div>💧 62%</div>
          <div>🌬 12 mph</div>
        </div>
      </div>
      <div style={{ display: "flex", gap: 3, flex: 1 }}>
        {[
          { d: "Mon", i: "☀️", h: "25°", l: "14°" },
          { d: "Tue", i: "⛅", h: "22°", l: "13°" },
          { d: "Wed", i: "🌧", h: "18°", l: "11°" },
          { d: "Thu", i: "⛅", h: "21°", l: "12°" },
          { d: "Fri", i: "☀️", h: "26°", l: "15°" },
        ].map((day) => (
          <div
            key={day.d}
            style={{
              flex: 1,
              background: cd,
              border: `1px solid ${bd}`,
              borderRadius: 4,
              padding: 4,
              textAlign: "center",
            }}
          >
            <div style={{ fontSize: 7, color: mt }}>{day.d}</div>
            <div style={{ fontSize: 12, margin: "2px 0" }}>{day.i}</div>
            <div style={{ fontSize: 7 }}>{day.h}</div>
            <div style={{ fontSize: 6, color: mt }}>{day.l}</div>
          </div>
        ))}
      </div>
    </div>
  );
}

// ─── P1 Previews ─────────────────────────────────────────────────────────

export function PhotographyPreview() {
  return (
    <div
      style={{
        ...wrap,
        padding: 8,
        display: "flex",
        flexDirection: "column",
        gap: 4,
      }}
    >
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
        }}
      >
        <div style={{ fontWeight: 600, fontSize: 10 }}>Gallery</div>
        <div style={{ display: "flex", gap: 4 }}>
          {["All", "Landscape", "Portrait"].map((f, i) => (
            <div
              key={f}
              style={{
                fontSize: 6,
                padding: "1px 5px",
                borderRadius: 3,
                background: i === 0 ? `${pr}20` : "transparent",
                color: i === 0 ? pr : mt,
              }}
            >
              {f}
            </div>
          ))}
        </div>
      </div>
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "1fr 1fr 1fr",
          gridTemplateRows: "1fr 1fr",
          gap: 3,
          flex: 1,
        }}
      >
        {["🏔️", "🌊", "🌅", "🏙️", "🌸", "🌲"].map((e, i) => (
          <div
            key={i}
            style={{
              background: cd,
              border: `1px solid ${bd}`,
              borderRadius: 3,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              fontSize: 16,
              gridRow: i === 0 ? "span 2" : undefined,
            }}
          >
            {e}
          </div>
        ))}
      </div>
    </div>
  );
}

export function MarkdownBlogPreview() {
  return (
    <div
      style={{
        ...wrap,
        padding: 10,
        display: "flex",
        flexDirection: "column",
        gap: 6,
      }}
    >
      <div style={{ fontSize: 10, fontWeight: 700 }}>Dev Blog</div>
      {[
        { t: "Building with WebSockets", d: "Apr 5", tag: "Tutorial" },
        { t: "CSS Container Queries", d: "Apr 2", tag: "CSS" },
        { t: "Rust for JS Devs", d: "Mar 28", tag: "Rust" },
      ].map((p) => (
        <div
          key={p.t}
          style={{
            background: cd,
            border: `1px solid ${bd}`,
            borderRadius: 4,
            padding: "6px 8px",
          }}
        >
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
            }}
          >
            <div style={{ fontWeight: 500, fontSize: 8 }}>{p.t}</div>
            <div
              style={{
                fontSize: 6,
                padding: "1px 4px",
                borderRadius: 2,
                background: `${pr}15`,
                color: pr,
              }}
            >
              {p.tag}
            </div>
          </div>
          <div style={{ color: mt, fontSize: 7, marginTop: 2 }}>
            {p.d} · 4 min read
          </div>
        </div>
      ))}
    </div>
  );
}

export function AiDocReaderPreview() {
  return (
    <div style={{ ...wrap, display: "flex" }}>
      <div
        style={{
          flex: 1,
          borderRight: `1px solid ${bd}`,
          padding: 8,
          display: "flex",
          flexDirection: "column",
          gap: 4,
        }}
      >
        <div style={{ fontSize: 8, fontWeight: 600 }}>Document</div>
        <div
          style={{
            flex: 1,
            background: cd,
            border: `1px solid ${bd}`,
            borderRadius: 4,
            padding: 6,
          }}
        >
          <div style={{ fontSize: 7, lineHeight: 1.6, color: mt }}>
            The quarterly report shows a{" "}
            <span
              style={{
                background: `${pr}30`,
                color: pr,
                padding: "0 2px",
                borderRadius: 2,
              }}
            >
              15% increase
            </span>{" "}
            in user engagement...
          </div>
        </div>
      </div>
      <div
        style={{
          flex: 1,
          padding: 8,
          display: "flex",
          flexDirection: "column",
          gap: 4,
        }}
      >
        <div style={{ fontSize: 8, fontWeight: 600 }}>Q&A</div>
        <div
          style={{
            background: cd,
            border: `1px solid ${bd}`,
            borderRadius: 4,
            padding: "4px 6px",
            fontSize: 7,
          }}
        >
          What was the growth?
        </div>
        <div
          style={{
            background: `${pr}15`,
            border: `1px solid ${pr}30`,
            borderRadius: 4,
            padding: "4px 6px",
            fontSize: 7,
            color: pr,
          }}
        >
          15% increase in engagement
        </div>
        <div
          style={{
            marginTop: "auto",
            height: 18,
            border: `1px solid ${bd}`,
            borderRadius: 4,
            padding: "0 6px",
            display: "flex",
            alignItems: "center",
            color: mt,
            fontSize: 7,
          }}
        >
          Ask a question...
        </div>
      </div>
    </div>
  );
}

export function ProductCatalogPreview() {
  return (
    <div
      style={{
        ...wrap,
        padding: 8,
        display: "flex",
        flexDirection: "column",
        gap: 4,
      }}
    >
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
        }}
      >
        <div style={{ fontWeight: 600, fontSize: 10 }}>Products</div>
        <div style={{ fontSize: 7, color: mt }}>24 items</div>
      </div>
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "1fr 1fr 1fr",
          gap: 4,
          flex: 1,
        }}
      >
        {[
          { n: "Camera", p: "$599", r: "★★★★★" },
          { n: "Laptop", p: "$1,299", r: "★★★★☆" },
          { n: "Watch", p: "$349", r: "★★★★★" },
        ].map((p) => (
          <div
            key={p.n}
            style={{
              background: cd,
              border: `1px solid ${bd}`,
              borderRadius: 4,
              padding: 6,
              display: "flex",
              flexDirection: "column",
            }}
          >
            <div
              style={{
                background: bg,
                borderRadius: 3,
                height: 36,
                marginBottom: 4,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                fontSize: 16,
              }}
            >
              📦
            </div>
            <div style={{ fontSize: 7, fontWeight: 500 }}>{p.n}</div>
            <div style={{ fontSize: 8, fontWeight: 700, color: pr }}>{p.p}</div>
            <div style={{ fontSize: 6, color: "#f59e0b" }}>{p.r}</div>
          </div>
        ))}
      </div>
    </div>
  );
}

export function CrmPreview() {
  return (
    <div style={{ ...wrap, display: "flex" }}>
      <div
        style={{
          width: 40,
          background: cd,
          borderRight: `1px solid ${bd}`,
          padding: "8px 4px",
          display: "flex",
          flexDirection: "column",
          gap: 4,
          alignItems: "center",
        }}
      >
        {["📊", "👥", "💰", "📅"].map((i) => (
          <div key={i} style={{ fontSize: 10, opacity: 0.6 }}>
            {i}
          </div>
        ))}
      </div>
      <div
        style={{
          flex: 1,
          padding: 8,
          display: "flex",
          flexDirection: "column",
          gap: 4,
        }}
      >
        <div style={{ fontWeight: 600, fontSize: 10 }}>Deal Pipeline</div>
        <div style={{ display: "flex", gap: 3, flex: 1 }}>
          {[
            { s: "Lead", v: "$24k", n: 3 },
            { s: "Proposal", v: "$67k", n: 2 },
            { s: "Closed", v: "$132k", n: 5 },
          ].map((col) => (
            <div
              key={col.s}
              style={{
                flex: 1,
                background: cd,
                border: `1px solid ${bd}`,
                borderRadius: 4,
                padding: 4,
                display: "flex",
                flexDirection: "column",
                gap: 3,
              }}
            >
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  fontSize: 7,
                }}
              >
                <span style={{ fontWeight: 600 }}>{col.s}</span>
                <span style={{ color: mt }}>{col.n}</span>
              </div>
              <div style={{ fontSize: 7, color: "#22c55e", fontWeight: 600 }}>
                {col.v}
              </div>
              {[1, 2].map((i) => (
                <div
                  key={i}
                  style={{
                    background: bg,
                    border: `1px solid ${bd}`,
                    borderRadius: 2,
                    padding: "2px 4px",
                    fontSize: 6,
                    color: mt,
                  }}
                >
                  Deal #{i}
                </div>
              ))}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

export function MultiTenantPreview() {
  return (
    <div style={{ ...wrap, display: "flex", flexDirection: "column" }}>
      <div
        style={{
          padding: "6px 10px",
          borderBottom: `1px solid ${bd}`,
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          background: cd,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
          <div
            style={{
              background: `${pr}20`,
              color: pr,
              padding: "1px 6px",
              borderRadius: 3,
              fontSize: 7,
              fontWeight: 600,
            }}
          >
            Acme Corp
          </div>
          <span style={{ fontSize: 7, color: mt }}>▼</span>
        </div>
        <div style={{ display: "flex", gap: 3 }}>
          {["👤", "🔔", "⚙"].map((i) => (
            <span key={i} style={{ fontSize: 8, opacity: 0.5 }}>
              {i}
            </span>
          ))}
        </div>
      </div>
      <div style={{ flex: 1, display: "flex" }}>
        <div
          style={{
            width: 50,
            borderRight: `1px solid ${bd}`,
            padding: 6,
            display: "flex",
            flexDirection: "column",
            gap: 3,
          }}
        >
          {["Dashboard", "Team", "Settings", "Billing"].map((n, i) => (
            <div
              key={n}
              style={{
                fontSize: 7,
                padding: "2px 4px",
                borderRadius: 2,
                color: i === 0 ? pr : mt,
                background: i === 0 ? `${pr}15` : "transparent",
              }}
            >
              {n}
            </div>
          ))}
        </div>
        <div style={{ flex: 1, padding: 8 }}>
          <div style={{ fontSize: 8, fontWeight: 600, marginBottom: 6 }}>
            Team Members
          </div>
          {[
            { n: "Alice", r: "Owner" },
            { n: "Bob", r: "Admin" },
            { n: "Carol", r: "Member" },
          ].map((m) => (
            <div
              key={m.n}
              style={{
                display: "flex",
                justifyContent: "space-between",
                padding: "3px 0",
                borderBottom: `1px solid ${bd}`,
                fontSize: 7,
              }}
            >
              <span>{m.n}</span>
              <span style={{ color: mt }}>{m.r}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

export function GraphqlPreview() {
  return (
    <div style={{ ...wrap, display: "flex" }}>
      <div
        style={{
          flex: 1,
          borderRight: `1px solid ${bd}`,
          padding: 8,
          display: "flex",
          flexDirection: "column",
          gap: 4,
        }}
      >
        <div style={{ fontSize: 8, fontWeight: 600, color: "#e879f9" }}>
          Query Editor
        </div>
        <div
          style={{
            flex: 1,
            background: "#1a1e2e",
            borderRadius: 4,
            padding: 6,
            fontFamily: "monospace",
            fontSize: 7,
            color: "#a5b4fc",
          }}
        >
          {"query {"}
          <br />
          {"  users {"}
          <br />
          {"    id"}
          <br />
          {"    name"}
          <br />
          {"  }"}
          <br />
          {"}"}
        </div>
        <div
          style={{
            background: "#e879f920",
            color: "#e879f9",
            padding: "3px 8px",
            borderRadius: 3,
            fontSize: 7,
            fontWeight: 600,
            textAlign: "center",
          }}
        >
          ▶ Execute
        </div>
      </div>
      <div
        style={{
          flex: 1,
          padding: 8,
          display: "flex",
          flexDirection: "column",
          gap: 4,
        }}
      >
        <div style={{ fontSize: 8, fontWeight: 600 }}>Response</div>
        <div
          style={{
            flex: 1,
            background: "#1a1e2e",
            borderRadius: 4,
            padding: 6,
            fontFamily: "monospace",
            fontSize: 7,
            color: "#4ade80",
          }}
        >
          {"{"}
          <br />
          {'  "data": {'}
          <br />
          {'    "users": [...]'}
          <br />
          {"  }"}
          <br />
          {"}"}
        </div>
        <div style={{ fontSize: 7, color: mt }}>✓ 200 · 28ms</div>
      </div>
    </div>
  );
}

// ─── P2 Previews ─────────────────────────────────────────────────────────

export function SocialFeedPreview() {
  return (
    <div style={{ ...wrap, padding: 8, display: "flex", gap: 6 }}>
      <div
        style={{ flex: 1, display: "flex", flexDirection: "column", gap: 4 }}
      >
        {[
          { u: "Sarah", t: "Just shipped a new feature! 🚀", likes: 42 },
          { u: "Mike", t: "Beautiful sunset from my hike today", likes: 128 },
        ].map((p) => (
          <div
            key={p.u}
            style={{
              background: cd,
              border: `1px solid ${bd}`,
              borderRadius: 6,
              padding: 6,
            }}
          >
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: 4,
                marginBottom: 4,
              }}
            >
              <div
                style={{
                  width: 14,
                  height: 14,
                  borderRadius: "50%",
                  background: `${pr}30`,
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  fontSize: 7,
                }}
              >
                {p.u[0]}
              </div>
              <span style={{ fontSize: 7, fontWeight: 600 }}>{p.u}</span>
              <span style={{ color: mt, fontSize: 6, marginLeft: "auto" }}>
                2h
              </span>
            </div>
            <div style={{ fontSize: 7, lineHeight: 1.4, marginBottom: 4 }}>
              {p.t}
            </div>
            <div style={{ display: "flex", gap: 8, fontSize: 7, color: mt }}>
              <span>❤️ {p.likes}</span>
              <span>💬 12</span>
              <span>🔄 5</span>
            </div>
          </div>
        ))}
      </div>
      <div
        style={{ width: 56, display: "flex", flexDirection: "column", gap: 3 }}
      >
        <div style={{ fontSize: 7, fontWeight: 600, color: mt }}>Trending</div>
        {["#webdev", "#react", "#design"].map((t) => (
          <div
            key={t}
            style={{
              fontSize: 6,
              color: pr,
              padding: "2px 4px",
              background: `${pr}10`,
              borderRadius: 2,
            }}
          >
            {t}
          </div>
        ))}
      </div>
    </div>
  );
}

export function CalendarPreview() {
  return (
    <div
      style={{
        ...wrap,
        padding: 8,
        display: "flex",
        flexDirection: "column",
        gap: 4,
      }}
    >
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
        }}
      >
        <div style={{ fontWeight: 600, fontSize: 10 }}>April 2026</div>
        <div style={{ display: "flex", gap: 4, fontSize: 7 }}>
          {["Month", "Week", "Day"].map((v, i) => (
            <div
              key={v}
              style={{
                padding: "1px 6px",
                borderRadius: 3,
                background: i === 0 ? `${pr}20` : "transparent",
                color: i === 0 ? pr : mt,
                fontSize: 7,
              }}
            >
              {v}
            </div>
          ))}
        </div>
      </div>
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(7, 1fr)",
          gap: 1,
          flex: 1,
        }}
      >
        {["S", "M", "T", "W", "T", "F", "S"].map((d, i) => (
          <div
            key={i}
            style={{ textAlign: "center", fontSize: 6, color: mt, padding: 1 }}
          >
            {d}
          </div>
        ))}
        {Array.from({ length: 14 }, (_, i) => i + 1).map((d) => (
          <div
            key={d}
            style={{
              textAlign: "center",
              fontSize: 7,
              padding: 2,
              borderRadius: 2,
              background: d === 7 ? pr : "transparent",
              color: d === 7 ? "#fff" : fg,
              position: "relative",
            }}
          >
            {d}
            {(d === 3 || d === 10 || d === 12) && (
              <div
                style={{
                  width: 3,
                  height: 3,
                  borderRadius: "50%",
                  background: d === 3 ? "#ef4444" : "#22c55e",
                  margin: "1px auto 0",
                }}
              />
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

export function MemoryGamePreview() {
  return (
    <div
      style={{
        ...wrap,
        padding: 10,
        display: "flex",
        flexDirection: "column",
        gap: 6,
        alignItems: "center",
      }}
    >
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          width: "100%",
          fontSize: 7,
        }}
      >
        <span>Moves: 12</span>
        <span>⭐⭐⭐</span>
        <span>⏱ 1:23</span>
      </div>
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(4, 1fr)",
          gap: 4,
          flex: 1,
          width: "100%",
        }}
      >
        {["🐱", "?", "🐶", "?", "?", "🦊", "?", "🐱", "🦊", "?", "?", "🐶"].map(
          (c, i) => (
            <div
              key={i}
              style={{
                background: c === "?" ? pr : cd,
                border: `1px solid ${c === "?" ? pr : bd}`,
                borderRadius: 4,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                fontSize: c === "?" ? 10 : 12,
                color: c === "?" ? "#fff" : fg,
              }}
            >
              {c === "?" ? "?" : c}
            </div>
          ),
        )}
      </div>
    </div>
  );
}

export function MarkdownEditorPreview() {
  return (
    <div style={{ ...wrap, display: "flex", flexDirection: "column" }}>
      <div
        style={{
          padding: "4px 8px",
          borderBottom: `1px solid ${bd}`,
          display: "flex",
          gap: 6,
          background: cd,
        }}
      >
        {["B", "I", "H", "🔗", "📷", "</>"].map((b) => (
          <div key={b} style={{ fontSize: 8, color: mt, cursor: "pointer" }}>
            {b}
          </div>
        ))}
      </div>
      <div style={{ flex: 1, display: "flex" }}>
        <div
          style={{
            flex: 1,
            borderRight: `1px solid ${bd}`,
            padding: 8,
            fontFamily: "monospace",
            fontSize: 7,
            color: mt,
          }}
        >
          # Hello World
          <br />
          <br />
          This is **bold** text
          <br />
          <br />
          ```js
          <br />
          const x = 42;
          <br />
          ```
        </div>
        <div style={{ flex: 1, padding: 8, fontSize: 7 }}>
          <div style={{ fontSize: 12, fontWeight: 700, marginBottom: 4 }}>
            Hello World
          </div>
          <div>
            This is <strong>bold</strong> text
          </div>
          <div
            style={{
              background: "#1a1e2e",
              borderRadius: 3,
              padding: 4,
              fontFamily: "monospace",
              fontSize: 7,
              color: "#a5b4fc",
              marginTop: 4,
            }}
          >
            const x = 42;
          </div>
        </div>
      </div>
    </div>
  );
}

export function ApiReferencePreview() {
  return (
    <div style={{ ...wrap, display: "flex" }}>
      <div
        style={{
          width: 50,
          background: cd,
          borderRight: `1px solid ${bd}`,
          padding: 6,
          display: "flex",
          flexDirection: "column",
          gap: 2,
        }}
      >
        <div style={{ fontSize: 7, fontWeight: 600, color: mt }}>API Ref</div>
        {["Auth", "Users", "Products", "Orders"].map((n, i) => (
          <div
            key={n}
            style={{
              fontSize: 7,
              padding: "2px 3px",
              borderRadius: 2,
              color: i === 1 ? pr : mt,
            }}
          >
            {n}
          </div>
        ))}
      </div>
      <div
        style={{
          flex: 1,
          padding: 8,
          display: "flex",
          flexDirection: "column",
          gap: 4,
        }}
      >
        <div style={{ fontWeight: 700, fontSize: 10 }}>Users</div>
        {[
          { m: "GET", p: "/users", c: "#22c55e" },
          { m: "POST", p: "/users", c: "#3b82f6" },
          { m: "DELETE", p: "/users/:id", c: "#ef4444" },
        ].map((e) => (
          <div
            key={e.m + e.p}
            style={{
              display: "flex",
              gap: 4,
              alignItems: "center",
              padding: "3px 6px",
              background: cd,
              borderRadius: 3,
              border: `1px solid ${bd}`,
            }}
          >
            <span
              style={{
                color: e.c,
                fontWeight: 700,
                fontSize: 6,
                fontFamily: "monospace",
              }}
            >
              {e.m}
            </span>
            <span style={{ fontSize: 7, fontFamily: "monospace", color: mt }}>
              {e.p}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

export function CheckoutPreview() {
  return (
    <div
      style={{
        ...wrap,
        padding: 10,
        display: "flex",
        flexDirection: "column",
        gap: 6,
      }}
    >
      <div
        style={{
          display: "flex",
          justifyContent: "center",
          gap: 12,
          marginBottom: 2,
        }}
      >
        {["Cart", "Shipping", "Payment"].map((s, i) => (
          <div
            key={s}
            style={{
              display: "flex",
              alignItems: "center",
              gap: 3,
              fontSize: 7,
            }}
          >
            <div
              style={{
                width: 14,
                height: 14,
                borderRadius: "50%",
                background: i <= 1 ? pr : bd,
                color: "#fff",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                fontSize: 7,
              }}
            >
              {i < 1 ? "✓" : i + 1}
            </div>
            <span style={{ color: i <= 1 ? fg : mt }}>{s}</span>
          </div>
        ))}
      </div>
      <div style={{ display: "flex", gap: 6, flex: 1 }}>
        <div
          style={{ flex: 1, display: "flex", flexDirection: "column", gap: 3 }}
        >
          {["Full Name", "Address", "City"].map((l) => (
            <div key={l}>
              <div style={{ fontSize: 6, marginBottom: 1, color: mt }}>{l}</div>
              <div
                style={{
                  height: 16,
                  border: `1px solid ${bd}`,
                  borderRadius: 3,
                  background: cd,
                }}
              />
            </div>
          ))}
        </div>
        <div
          style={{
            width: 70,
            background: cd,
            border: `1px solid ${bd}`,
            borderRadius: 4,
            padding: 6,
            display: "flex",
            flexDirection: "column",
            gap: 3,
          }}
        >
          <div style={{ fontSize: 7, fontWeight: 600 }}>Summary</div>
          <div
            style={{
              fontSize: 7,
              display: "flex",
              justifyContent: "space-between",
            }}
          >
            <span style={{ color: mt }}>Subtotal</span>
            <span>$247</span>
          </div>
          <div
            style={{
              fontSize: 7,
              display: "flex",
              justifyContent: "space-between",
            }}
          >
            <span style={{ color: mt }}>Shipping</span>
            <span>$9.99</span>
          </div>
          <div
            style={{
              borderTop: `1px solid ${bd}`,
              paddingTop: 3,
              fontSize: 8,
              display: "flex",
              justifyContent: "space-between",
              fontWeight: 600,
            }}
          >
            <span>Total</span>
            <span>$256.99</span>
          </div>
        </div>
      </div>
    </div>
  );
}

export function DevopsPreview() {
  return (
    <div
      style={{
        ...wrap,
        padding: 8,
        display: "flex",
        flexDirection: "column",
        gap: 4,
      }}
    >
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
        }}
      >
        <div style={{ fontWeight: 600, fontSize: 10 }}>Status</div>
        <div style={{ fontSize: 7, color: "#22c55e" }}>
          All Systems Operational
        </div>
      </div>
      <div style={{ display: "flex", gap: 3 }}>
        {[
          { s: "API", c: "#22c55e" },
          { s: "DB", c: "#22c55e" },
          { s: "CDN", c: "#f59e0b" },
          { s: "Queue", c: "#22c55e" },
        ].map((svc) => (
          <div
            key={svc.s}
            style={{
              flex: 1,
              background: cd,
              border: `1px solid ${bd}`,
              borderRadius: 4,
              padding: "4px 6px",
              textAlign: "center",
            }}
          >
            <div style={{ fontSize: 7, color: mt }}>{svc.s}</div>
            <div
              style={{
                width: 6,
                height: 6,
                borderRadius: "50%",
                background: svc.c,
                margin: "2px auto",
              }}
            />
            <div style={{ fontSize: 6, color: svc.c }}>99.9%</div>
          </div>
        ))}
      </div>
      <div
        style={{
          flex: 1,
          background: cd,
          border: `1px solid ${bd}`,
          borderRadius: 4,
          padding: 6,
        }}
      >
        <div style={{ fontSize: 7, fontWeight: 600, marginBottom: 3 }}>
          Incidents
        </div>
        {[
          { t: "CDN latency spike", s: "⚠️", time: "10m ago" },
          { t: "DB failover", s: "✅", time: "2h ago" },
        ].map((inc) => (
          <div
            key={inc.t}
            style={{
              display: "flex",
              justifyContent: "space-between",
              fontSize: 7,
              padding: "2px 0",
              borderBottom: `1px solid ${bd}`,
            }}
          >
            <span>
              {inc.s} {inc.t}
            </span>
            <span style={{ color: mt }}>{inc.time}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

export function PomodoroPreview() {
  return (
    <div
      style={{
        ...wrap,
        padding: 10,
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "center",
        gap: 8,
      }}
    >
      <div style={{ display: "flex", gap: 8, fontSize: 7 }}>
        {["Focus", "Short Break", "Long Break"].map((m, i) => (
          <div
            key={m}
            style={{
              padding: "2px 8px",
              borderRadius: 12,
              background: i === 0 ? `${pr}20` : "transparent",
              color: i === 0 ? pr : mt,
            }}
          >
            {m}
          </div>
        ))}
      </div>
      <div
        style={{
          width: 80,
          height: 80,
          borderRadius: "50%",
          border: `3px solid ${bd}`,
          position: "relative",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        <svg
          width="80"
          height="80"
          viewBox="0 0 80 80"
          style={{ position: "absolute", transform: "rotate(-90deg)" }}
        >
          <circle
            cx="40"
            cy="40"
            r="37"
            fill="none"
            stroke={pr}
            strokeWidth="3"
            strokeDasharray="232"
            strokeDashoffset="58"
            strokeLinecap="round"
          />
        </svg>
        <div style={{ textAlign: "center" }}>
          <div style={{ fontSize: 18, fontWeight: 700 }}>18:42</div>
          <div style={{ fontSize: 6, color: mt }}>FOCUS</div>
        </div>
      </div>
      <div style={{ display: "flex", gap: 8 }}>
        <div
          style={{
            background: pr,
            color: "#fff",
            padding: "3px 16px",
            borderRadius: 4,
            fontSize: 8,
            fontWeight: 600,
          }}
        >
          ⏸ Pause
        </div>
        <div
          style={{
            border: `1px solid ${bd}`,
            padding: "3px 10px",
            borderRadius: 4,
            fontSize: 8,
            color: mt,
          }}
        >
          ⏭ Skip
        </div>
      </div>
      <div style={{ fontSize: 7, color: mt }}>🔥 Streak: 5 sessions</div>
    </div>
  );
}

// ─── P3 Previews ─────────────────────────────────────────────────────────

export function NftGalleryPreview() {
  return (
    <div
      style={{
        ...wrap,
        padding: 8,
        display: "flex",
        flexDirection: "column",
        gap: 4,
      }}
    >
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
        }}
      >
        <div style={{ fontWeight: 600, fontSize: 10 }}>NFT Gallery</div>
        <div
          style={{
            background: "#f59e0b20",
            color: "#f59e0b",
            padding: "2px 8px",
            borderRadius: 4,
            fontSize: 7,
            fontWeight: 600,
          }}
        >
          🔗 Connect
        </div>
      </div>
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "1fr 1fr 1fr",
          gap: 4,
          flex: 1,
        }}
      >
        {[
          { n: "Ape #1234", p: "2.4 ETH" },
          { n: "Punk #567", p: "1.8 ETH" },
          { n: "Cat #890", p: "0.6 ETH" },
        ].map((nft, i) => (
          <div
            key={nft.n}
            style={{
              background: cd,
              border: `1px solid ${bd}`,
              borderRadius: 4,
              padding: 4,
            }}
          >
            <div
              style={{
                background: `hsl(${i * 60 + 200}, 50%, 20%)`,
                borderRadius: 3,
                height: 44,
                marginBottom: 3,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                fontSize: 16,
              }}
            >
              {["🙈", "👾", "🐱"][i]}
            </div>
            <div style={{ fontSize: 7, fontWeight: 500 }}>{nft.n}</div>
            <div style={{ fontSize: 7, color: "#f59e0b", fontWeight: 600 }}>
              {nft.p}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

export function DaoVotingPreview() {
  return (
    <div
      style={{
        ...wrap,
        padding: 8,
        display: "flex",
        flexDirection: "column",
        gap: 4,
      }}
    >
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
        }}
      >
        <div style={{ fontWeight: 600, fontSize: 10 }}>Governance</div>
        <div style={{ fontSize: 7, color: mt }}>⚡ 1,234 votes</div>
      </div>
      {[
        { t: "Treasury Allocation Q2", s: "Active", f: 67, a: 23 },
        { t: "Protocol Upgrade v3", s: "Passed", f: 89, a: 11 },
      ].map((p) => (
        <div
          key={p.t}
          style={{
            background: cd,
            border: `1px solid ${bd}`,
            borderRadius: 4,
            padding: 6,
          }}
        >
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              marginBottom: 3,
            }}
          >
            <span style={{ fontSize: 8, fontWeight: 500 }}>{p.t}</span>
            <span
              style={{
                fontSize: 6,
                padding: "1px 4px",
                borderRadius: 2,
                background: p.s === "Active" ? "#22c55e20" : `${pr}15`,
                color: p.s === "Active" ? "#22c55e" : pr,
              }}
            >
              {p.s}
            </span>
          </div>
          <div
            style={{
              display: "flex",
              gap: 2,
              height: 6,
              borderRadius: 3,
              overflow: "hidden",
            }}
          >
            <div
              style={{
                width: `${p.f}%`,
                background: "#22c55e",
                borderRadius: 3,
              }}
            />
            <div
              style={{
                width: `${p.a}%`,
                background: "#ef4444",
                borderRadius: 3,
              }}
            />
          </div>
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              fontSize: 6,
              color: mt,
              marginTop: 2,
            }}
          >
            <span>For: {p.f}%</span>
            <span>Against: {p.a}%</span>
          </div>
        </div>
      ))}
    </div>
  );
}

export function TokenDashboardPreview() {
  return (
    <div
      style={{
        ...wrap,
        padding: 8,
        display: "flex",
        flexDirection: "column",
        gap: 4,
      }}
    >
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
        }}
      >
        <div>
          <div style={{ fontWeight: 600, fontSize: 10 }}>$12,847.32</div>
          <div style={{ fontSize: 7, color: "#22c55e" }}>+3.2% (24h)</div>
        </div>
        <div style={{ fontSize: 7, color: mt }}>0x1a2b...3c4d</div>
      </div>
      <div
        style={{
          flex: 1,
          background: cd,
          border: `1px solid ${bd}`,
          borderRadius: 4,
          padding: 4,
        }}
      >
        <svg width="100%" height="36" viewBox="0 0 120 36">
          <polyline
            points="0,30 20,28 40,20 60,24 80,12 100,16 120,8"
            fill="none"
            stroke="#f59e0b"
            strokeWidth="1.5"
          />
          <polyline
            points="0,30 20,28 40,20 60,24 80,12 100,16 120,8 120,36 0,36"
            fill="#f59e0b10"
          />
        </svg>
      </div>
      {[
        { t: "ETH", v: "$4,231", c: "+2.1%" },
        { t: "BTC", v: "$7,892", c: "-0.8%" },
      ].map((tk) => (
        <div
          key={tk.t}
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            padding: "3px 6px",
            background: cd,
            border: `1px solid ${bd}`,
            borderRadius: 3,
            fontSize: 7,
          }}
        >
          <span style={{ fontWeight: 600 }}>{tk.t}</span>
          <span>{tk.v}</span>
          <span style={{ color: tk.c.startsWith("+") ? "#22c55e" : "#ef4444" }}>
            {tk.c}
          </span>
        </div>
      ))}
    </div>
  );
}

export function EventLandingPreview() {
  return (
    <div
      style={{
        ...wrap,
        padding: 10,
        display: "flex",
        flexDirection: "column",
        gap: 6,
        alignItems: "center",
        textAlign: "center",
      }}
    >
      <div style={{ fontSize: 12, fontWeight: 700 }}>DevConf 2026</div>
      <div style={{ color: mt, fontSize: 7 }}>June 15-17 · San Francisco</div>
      <div style={{ display: "flex", gap: 4 }}>
        {[
          { v: "04", l: "D" },
          { v: "12", l: "H" },
          { v: "37", l: "M" },
        ].map((t) => (
          <div
            key={t.l}
            style={{
              background: cd,
              border: `1px solid ${bd}`,
              borderRadius: 3,
              padding: "2px 6px",
            }}
          >
            <div style={{ fontSize: 11, fontWeight: 700 }}>{t.v}</div>
            <div style={{ fontSize: 5, color: mt }}>{t.l}</div>
          </div>
        ))}
      </div>
      <div style={{ fontSize: 7, fontWeight: 600, color: mt }}>Speakers</div>
      <div style={{ display: "flex", gap: 6 }}>
        {["👩‍💻", "👨‍🔬", "👩‍🎨"].map((s, i) => (
          <div key={i} style={{ textAlign: "center" }}>
            <div
              style={{
                width: 24,
                height: 24,
                borderRadius: "50%",
                background: cd,
                border: `1px solid ${bd}`,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                fontSize: 12,
              }}
            >
              {s}
            </div>
            <div style={{ fontSize: 6, color: mt, marginTop: 2 }}>
              Speaker {i + 1}
            </div>
          </div>
        ))}
      </div>
      <div
        style={{
          background: pr,
          color: "#fff",
          padding: "3px 16px",
          borderRadius: 4,
          fontSize: 7,
          fontWeight: 600,
        }}
      >
        Register Now
      </div>
    </div>
  );
}

export function AgencyPreview() {
  return (
    <div
      style={{
        ...wrap,
        padding: 10,
        display: "flex",
        flexDirection: "column",
        gap: 6,
      }}
    >
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
        }}
      >
        <div style={{ fontWeight: 700, fontSize: 11 }}>Studio X</div>
        <div style={{ display: "flex", gap: 6, fontSize: 7, color: mt }}>
          {["Work", "Team", "Services", "Contact"].map((n) => (
            <span key={n}>{n}</span>
          ))}
        </div>
      </div>
      <div style={{ fontSize: 7, fontWeight: 600, color: mt }}>
        Case Studies
      </div>
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "1fr 1fr",
          gap: 4,
          flex: 1,
        }}
      >
        {[
          { c: "Fintech App", r: "+120% users" },
          { c: "E-Commerce", r: "+85% revenue" },
          { c: "Health SaaS", r: "+200% growth" },
          { c: "Edu Platform", r: "+150% engagement" },
        ].map((cs) => (
          <div
            key={cs.c}
            style={{
              background: cd,
              border: `1px solid ${bd}`,
              borderRadius: 4,
              padding: 6,
              display: "flex",
              flexDirection: "column",
              justifyContent: "center",
            }}
          >
            <div style={{ fontSize: 7, fontWeight: 500 }}>{cs.c}</div>
            <div style={{ fontSize: 7, color: "#22c55e", fontWeight: 600 }}>
              {cs.r}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

// ─── Export map of all new previews ───────────────────────────────────────

export const NEW_PREVIEW_MAP: Record<string, () => ReactElement> = {
  // P0
  "saas-starter": SaasStarterPreview,
  "todo-app": TodoPreview,
  "rest-api-starter": RestApiPreview,
  "product-launch": ProductLaunchPreview,
  "weather-dashboard": WeatherPreview,
  // P1
  "photography-portfolio": PhotographyPreview,
  "markdown-blog": MarkdownBlogPreview,
  "ai-doc-reader": AiDocReaderPreview,
  "product-catalog": ProductCatalogPreview,
  "crm-dashboard": CrmPreview,
  "multi-tenant-app": MultiTenantPreview,
  "graphql-api-starter": GraphqlPreview,
  // P2
  "social-feed": SocialFeedPreview,
  "calendar-scheduler": CalendarPreview,
  "memory-card-game": MemoryGamePreview,
  "markdown-editor": MarkdownEditorPreview,
  "api-reference-docs": ApiReferencePreview,
  "checkout-flow": CheckoutPreview,
  "devops-monitor": DevopsPreview,
  "pomodoro-timer": PomodoroPreview,
  // P3
  "nft-gallery": NftGalleryPreview,
  "dao-voting": DaoVotingPreview,
  "token-dashboard": TokenDashboardPreview,
  "event-landing": EventLandingPreview,
  "agency-portfolio": AgencyPreview,
};
