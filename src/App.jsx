import { useState, useRef } from "react";
import {
  AreaChart, Area, BarChart, Bar, PieChart, Pie, Cell,
  XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, ReferenceLine,
} from "recharts";

// ─── Design Tokens ────────────────────────────────────────────────────────────
const T = {
  bg0: "#0a0a0b", bg1: "#111113", bg2: "#18181c", bg3: "#1f1f25", bg4: "#27272f",
  border: "#2a2a34", borderHi: "#3a3a48",
  text0: "#f4f4f6", text1: "#b0b0c0", text2: "#6a6a7c",
  green: "#00d68f", greenDim: "#00d68f22",
  red: "#ff4d6d", amber: "#fbbf24", blue: "#3b82f6",
  purple: "#8b5cf6", teal: "#14b8a6", coral: "#f97316",
};
const PALETTE = [T.green, T.blue, T.purple, T.coral, T.amber, T.teal, T.red, "#e879f9", "#38bdf8", "#a3e635"];

// ─── CSV Parser ───────────────────────────────────────────────────────────────
function parseCSV(text) {
  const lines = text.trim().split("\n");
  const headers = lines[0].replace(/"/g, "").split(",").map(h => h.trim());
  return lines.slice(1).map(line => {
    const vals = [];
    let cur = "", inQ = false;
    for (const c of line) {
      if (c === '"') { inQ = !inQ; continue; }
      if (c === "," && !inQ) { vals.push(cur); cur = ""; continue; }
      cur += c;
    }
    vals.push(cur);
    const obj = {};
    headers.forEach((h, i) => obj[h] = (vals[i] || "").trim());
    return obj;
  }).filter(r => r.datetime);
}

// ─── Formatters ───────────────────────────────────────────────────────────────
const fmtEur = (n, d = 2) =>
  "€\u202f" + Math.abs(n).toLocaleString("de-DE", { minimumFractionDigits: d, maximumFractionDigits: d });
const fmtShort = n =>
  Math.abs(n) >= 1000 ? "€\u202f" + Math.round(Math.abs(n)).toLocaleString("de-DE") : fmtEur(n);
const monthKey = d => d?.slice(0, 7) || "";
const MONTHS = ["Jan","Feb","Mär","Apr","Mai","Jun","Jul","Aug","Sep","Okt","Nov","Dez"];
const monthLabel = k => { const [y, m] = k.split("-"); return MONTHS[+m - 1] + " '" + y.slice(2); };

const TYPE_LABELS = {
  CUSTOMER_INBOUND: "Einzahlung", BUY: "Kauf", SAVINGS_PLAN: "Sparplan", SELL: "Verkauf",
  DIVIDEND: "Dividende", INTEREST_PAYMENT: "Zinsen",
  CARD_TRANSACTION: "Kartenzahlung", TRANSFER_INBOUND: "Eingang",
  TRANSFER_OUTBOUND: "Ausgang", TRANSFER_INSTANT_OUTBOUND: "Sofortüberweis.",
  TRANSFER_DIRECT_DEBIT_INBOUND: "Lastschrift", CARD_TRANSACTION_INTERNATIONAL: "Karte (Int.)",
};

// ─── Data Processing ──────────────────────────────────────────────────────────
function processData(txs) {
  const get = (t, f) => parseFloat(t[f] || 0);

  const cashInTypes = ["CUSTOMER_INBOUND", "TRANSFER_INBOUND"];
  const cashOutTypes = ["CUSTOMER_OUTBOUND", "TRANSFER_OUTBOUND", "TRANSFER_INSTANT_OUTBOUND"];
  const cardTypes = ["CARD_TRANSACTION", "CARD_TRANSACTION_INTERNATIONAL"];

  const inflows = txs.filter(t => cashInTypes.includes(t.type) && get(t, "amount") > 0);
  const outflows = txs.filter(t => cashOutTypes.includes(t.type) || (cashInTypes.includes(t.type) && get(t, "amount") < 0));
  const allBuys = txs.filter(t => t.type === "BUY");
  const isSPA = t => (t.description || "").toLowerCase().includes("savings plan");
  const spabuys = allBuys.filter(isSPA);
  const buys = allBuys.filter(t => !isSPA(t));
  const sells = txs.filter(t => t.type === "SELL");
  const dividends = txs.filter(t => t.type === "DIVIDEND");
  const interest = txs.filter(t => t.type === "INTEREST_PAYMENT");
  const cards = txs.filter(t => cardTypes.includes(t.type));

  const totalIn = inflows.reduce((s, t) => s + get(t, "amount"), 0);
  const totalOut = outflows.reduce((s, t) => s + Math.abs(get(t, "amount")), 0);
  const netDeposited = totalIn - totalOut;
  const totalInvested = allBuys.reduce((s, t) => s + Math.abs(get(t, "amount")), 0);
  const totalFees = txs.reduce((s, t) => s + Math.abs(get(t, "fee")), 0);
  const totalTax = txs.reduce((s, t) => s + Math.abs(get(t, "tax")), 0);
  const totalDiv = dividends.reduce((s, t) => s + get(t, "amount"), 0);
  const totalInterest = interest.reduce((s, t) => s + get(t, "amount"), 0);
  const totalCard = cards.reduce((s, t) => s + Math.abs(get(t, "amount")), 0);

  // ── Build monthly maps ──
  // Net cash in/out (deposits minus withdrawals minus card spending minus fees/taxes)
  const cashNetMap = {};   // actual cash balance delta per month
  const invNetMap = {};    // net money put into investments per month (buys - sells)
  const divMap = {};       // dividends + interest per month
  const cardMap = {};      // card spending per month

  inflows.forEach(t => { const k = monthKey(t.date); cashNetMap[k] = (cashNetMap[k] || 0) + get(t, "amount"); });
  outflows.forEach(t => { const k = monthKey(t.date); cashNetMap[k] = (cashNetMap[k] || 0) - Math.abs(get(t, "amount")); });
  cards.forEach(t => { const k = monthKey(t.date); cashNetMap[k] = (cashNetMap[k] || 0) - Math.abs(get(t, "amount")); cardMap[k] = (cardMap[k] || 0) + Math.abs(get(t, "amount")); });
  // Fees/taxes from all transactions also reduce cash
  txs.forEach(t => {
    const fee = Math.abs(get(t, "fee"));
    const tax = Math.abs(get(t, "tax"));
    if (fee > 0 || tax > 0) {
      const k = monthKey(t.date);
      cashNetMap[k] = (cashNetMap[k] || 0) - fee - tax;
    }
  });

  allBuys.forEach(t => { const k = monthKey(t.date); invNetMap[k] = (invNetMap[k] || 0) - Math.abs(get(t, "amount")); cashNetMap[k] = (cashNetMap[k] || 0) - Math.abs(get(t, "amount")); });
  sells.forEach(t => { const k = monthKey(t.date); invNetMap[k] = (invNetMap[k] || 0) + Math.abs(get(t, "amount")); cashNetMap[k] = (cashNetMap[k] || 0) + Math.abs(get(t, "amount")); });
  [...dividends, ...interest].forEach(t => {
    const k = monthKey(t.date);
    divMap[k] = (divMap[k] || 0) + get(t, "amount");
    cashNetMap[k] = (cashNetMap[k] || 0) + get(t, "amount");
  });

  // Net investment capital: total buys - total sells (what's actually still deployed)
  const netInvMap = {};
  allBuys.forEach(t => { const k = monthKey(t.date); netInvMap[k] = (netInvMap[k] || 0) + Math.abs(get(t, "amount")); });
  sells.forEach(t => { const k = monthKey(t.date); netInvMap[k] = (netInvMap[k] || 0) - Math.abs(get(t, "amount")); });

  const allMonths = [...new Set([
    ...Object.keys(cashNetMap), ...Object.keys(netInvMap), ...Object.keys(divMap)
  ])].sort();

  // ── Cumulative 3-line chart data ──
  // Line 1: Gesamtvermögen = cash + investiertes Kapital (at cost) + dividenden/zinsen
  // Line 2: Investiertes Kapital (netto, buys - sells)
  // Line 3: Cash (netto nach allen Ausgaben, Käufen, Verkäufen, Dividenden)
  let cumCash = 0, cumInvCapital = 0, cumDiv = 0;
  const wealthData = allMonths.map(k => {
    cumCash += cashNetMap[k] || 0;
    cumInvCapital += netInvMap[k] || 0;
    cumDiv += divMap[k] || 0;
    const wealth = Math.round(cumCash + cumInvCapital); // cash + invested at cost
    return {
      month: k,
      label: monthLabel(k),
      vermoegen: Math.round(cumCash + cumInvCapital + cumDiv),
      investiert: Math.round(cumInvCapital),
      cash: Math.round(cumCash),
    };
  });

  // Monthly bar data (all months)
  const monthlyData = allMonths.map(k => ({
    month: k, label: monthLabel(k),
    einzahlung: Math.round((cashNetMap[k] || 0) + (netInvMap[k] || 0) + (divMap[k] || 0)), // net total
    investition: Math.round(netInvMap[k] || 0),
  }));

  // ── Current holdings ──
  const sharesMap = {};
  const holdInfoMap = {};
  allBuys.forEach(t => {
    const k = t.name || t.symbol || "Unbekannt";
    sharesMap[k] = (sharesMap[k] || 0) + Math.abs(get(t, "shares"));
    if (!holdInfoMap[k]) holdInfoMap[k] = { name: k, asset_class: t.asset_class, invested: 0, fees: 0, count: 0, spaCount: 0 };
    holdInfoMap[k].invested += Math.abs(get(t, "amount"));
    holdInfoMap[k].fees += Math.abs(get(t, "fee"));
    if (isSPA(t)) holdInfoMap[k].spaCount++;
    else holdInfoMap[k].count++;
  });
  sells.forEach(t => {
    const k = t.name || t.symbol || "Unbekannt";
    sharesMap[k] = (sharesMap[k] || 0) - Math.abs(get(t, "shares"));
  });
  const holdings = Object.entries(sharesMap)
    .filter(([, s]) => s > 0.00001)
    .map(([k]) => holdInfoMap[k]).filter(Boolean)
    .sort((a, b) => b.invested - a.invested);

  const assetMap = {};
  holdings.forEach(h => { const c = h.asset_class || "Sonstige"; assetMap[c] = (assetMap[c] || 0) + h.invested; });
  const assetPie = Object.entries(assetMap).map(([name, value]) => ({ name, value: Math.round(value) })).sort((a, b) => b.value - a.value);

  // ── Passive income with per-stock breakdown ──
  // incomeData: [{month, label, betrag, dividends:[{name, amount}], interest}]
  const incomeMonthMap = {};
  dividends.forEach(t => {
    const k = monthKey(t.date);
    if (!incomeMonthMap[k]) incomeMonthMap[k] = { dividends: {}, interest: 0 };
    const stockName = (t.name || t.symbol || "Unbekannt").slice(0, 30);
    incomeMonthMap[k].dividends[stockName] = (incomeMonthMap[k].dividends[stockName] || 0) + get(t, "amount");
  });
  interest.forEach(t => {
    const k = monthKey(t.date);
    if (!incomeMonthMap[k]) incomeMonthMap[k] = { dividends: {}, interest: 0 };
    incomeMonthMap[k].interest += get(t, "amount");
  });

  const incomeData = Object.entries(incomeMonthMap).sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => {
    const divTotal = Object.values(v.dividends).reduce((s, x) => s + x, 0);
    const betrag = parseFloat((divTotal + v.interest).toFixed(2));
    return {
      month: k, label: monthLabel(k), betrag,
      divBreakdown: Object.entries(v.dividends).sort((a, b) => b[1] - a[1]).map(([name, amount]) => ({ name, amount: parseFloat(amount.toFixed(4)) })),
      interest: parseFloat(v.interest.toFixed(4)),
    };
  });

  // ── Card transactions ──
  const cardTxs = cards.map(t => ({
    month: monthKey(t.date),
    name: (t.name || t.description || "Sonstige").slice(0, 28),
    value: Math.abs(get(t, "amount")),
  }));

  const dates = txs.map(t => t.date).filter(Boolean).sort();
  return {
    txs, dateRange: dates[0] + " – " + dates[dates.length - 1],
    allMonths,
    stats: { netDeposited, totalIn, totalOut, totalInvested, totalFees, totalTax, totalDiv, totalInterest, totalCard, count: txs.length },
    wealthData, monthlyData, holdings, assetPie, incomeData, cardTxs,
  };
}

function merchantsFromCards(cardTxs) {
  const map = {};
  cardTxs.forEach(({ name, value }) => { map[name] = (map[name] || 0) + value; });
  return Object.entries(map).sort((a, b) => b[1] - a[1]).slice(0, 10)
    .map(([name, value]) => ({ name, value: parseFloat(value.toFixed(2)) }));
}

// ─── Shared Components ────────────────────────────────────────────────────────
const css = {
  card: { background: T.bg2, border: `1px solid ${T.border}`, borderRadius: 12, padding: "1.25rem" },
  mono: { fontFamily: "'JetBrains Mono', 'Fira Mono', 'Courier New', monospace" },
  label: { fontSize: 11, color: T.text2, textTransform: "uppercase", letterSpacing: "0.08em", fontWeight: 500 },
  sectionTitle: { fontSize: 13, color: T.text1, fontWeight: 500, marginBottom: 16, letterSpacing: "0.04em" },
};

function MetricCard({ label, value, sub, accent = T.green }) {
  return (
    <div style={{ ...css.card, padding: "1rem 1.2rem", display: "flex", flexDirection: "column", gap: 6 }}>
      <span style={css.label}>{label}</span>
      <div style={{ ...css.mono, fontSize: 20, fontWeight: 700, color: accent, lineHeight: 1 }}>{value}</div>
      {sub && <div style={{ fontSize: 11, color: T.text2 }}>{sub}</div>}
    </div>
  );
}

function SectionCard({ title, children, style, badge, right }) {
  return (
    <div style={{ ...css.card, ...style }}>
      {title && (
        <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 16, flexWrap: "wrap" }}>
          <div style={{ ...css.sectionTitle, marginBottom: 0, flex: 1 }}>{title}</div>
          {badge && <div style={{ fontSize: 10, background: T.bg4, color: T.text2, padding: "2px 8px", borderRadius: 99, flexShrink: 0 }}>{badge}</div>}
          {right}
        </div>
      )}
      {children}
    </div>
  );
}

const CustomTooltip = ({ active, payload, label }) => {
  if (!active || !payload?.length) return null;
  return (
    <div style={{ background: T.bg3, border: `1px solid ${T.borderHi}`, borderRadius: 8, padding: "10px 14px", fontSize: 12, maxWidth: 260 }}>
      <div style={{ color: T.text1, marginBottom: 6, fontWeight: 500 }}>{label}</div>
      {payload.map((p, i) => (
        <div key={i} style={{ color: p.color || T.green, ...css.mono }}>
          {p.name}: €{(p.value || 0).toLocaleString("de-DE", { minimumFractionDigits: 0, maximumFractionDigits: 2 })}
        </div>
      ))}
    </div>
  );
};

// Tooltip that shows dividend breakdown per stock
const IncomeTooltip = ({ active, payload, label }) => {
  if (!active || !payload?.length) return null;
  const d = payload[0]?.payload;
  if (!d) return null;
  return (
    <div style={{ background: T.bg3, border: `1px solid ${T.borderHi}`, borderRadius: 8, padding: "10px 14px", fontSize: 12, maxWidth: 280 }}>
      <div style={{ color: T.text1, marginBottom: 8, fontWeight: 500 }}>{label}</div>
      {d.divBreakdown && d.divBreakdown.map((s, i) => (
        <div key={i} style={{ display: "flex", justifyContent: "space-between", gap: 16, color: T.purple, ...css.mono, marginBottom: 2 }}>
          <span style={{ color: T.text1, fontFamily: "inherit", fontSize: 11, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", maxWidth: 150 }}>{s.name}</span>
          <span>€{s.amount.toLocaleString("de-DE", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
        </div>
      ))}
      {d.interest > 0 && (
        <div style={{ display: "flex", justifyContent: "space-between", gap: 16, color: T.teal, ...css.mono, marginTop: 4, borderTop: `1px solid ${T.border}`, paddingTop: 4 }}>
          <span style={{ color: T.text2, fontFamily: "inherit", fontSize: 11 }}>Zinsen</span>
          <span>€{d.interest.toLocaleString("de-DE", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
        </div>
      )}
      <div style={{ display: "flex", justifyContent: "space-between", gap: 16, color: T.text0, ...css.mono, marginTop: 4, borderTop: `1px solid ${T.border}`, paddingTop: 4, fontWeight: 600 }}>
        <span style={{ fontFamily: "inherit", fontSize: 11 }}>Gesamt</span>
        <span>€{d.betrag.toLocaleString("de-DE", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
      </div>
    </div>
  );
};

const selStyle = { background: T.bg3, border: `1px solid ${T.border}`, color: T.text0, borderRadius: 8, padding: "5px 10px", fontSize: 12, outline: "none", cursor: "pointer" };

// ─── Tab: Overview ────────────────────────────────────────────────────────────
function TabOverview({ data }) {
  const { wealthData, monthlyData, assetPie, allMonths } = data;

  const [startMonth, setStartMonth] = useState(allMonths[0]);
  const [endMonth, setEndMonth] = useState(allMonths[allMonths.length - 1]);
  const [selectedMonth, setSelectedMonth] = useState(null);
  const [selectedAsset, setSelectedAsset] = useState(null);

  const totalPie = assetPie.reduce((s, d) => s + d.value, 0);

  // Date-range filtered wealth data
  const rangeWealth = wealthData.filter(d => d.month >= startMonth && d.month <= endMonth);
  // Derive monthly bar data filtered similarly
  const rangeMonthly = monthlyData.filter(d => d.month >= startMonth && d.month <= endMonth);
  const filteredMonthly = selectedMonth ? rangeMonthly.filter(d => d.month === selectedMonth) : rangeMonthly;
  const filteredPie = selectedAsset ? assetPie.filter(d => d.name === selectedAsset) : assetPie;

  const clearAll = () => { setSelectedMonth(null); setSelectedAsset(null); };

  // End-of-range snapshot for metrics
  const lastPoint = rangeWealth[rangeWealth.length - 1];

  return (
    <div style={{ display: "grid", gap: 16 }}>
      {/* Snapshot metric row */}
      {lastPoint && (
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 10 }}>
          <div style={{ ...css.card, padding: "0.9rem 1.1rem" }}>
            <div style={css.label}>Gesamtvermögen</div>
            <div style={{ ...css.mono, fontSize: 22, fontWeight: 700, color: T.green, marginTop: 4 }}>{fmtShort(lastPoint.vermoegen)}</div>
            <div style={{ fontSize: 11, color: T.text2, marginTop: 2 }}>Kapital + Cash + Erträge</div>
          </div>
          <div style={{ ...css.card, padding: "0.9rem 1.1rem" }}>
            <div style={css.label}>Investiertes Kapital</div>
            <div style={{ ...css.mono, fontSize: 22, fontWeight: 700, color: T.blue, marginTop: 4 }}>{fmtShort(lastPoint.investiert)}</div>
            <div style={{ fontSize: 11, color: T.text2, marginTop: 2 }}>Netto Käufe − Verkäufe</div>
          </div>
          <div style={{ ...css.card, padding: "0.9rem 1.1rem" }}>
            <div style={css.label}>Cash</div>
            <div style={{ ...css.mono, fontSize: 22, fontWeight: 700, color: lastPoint.cash >= 0 ? T.teal : T.red, marginTop: 4 }}>{fmtShort(lastPoint.cash)}</div>
            <div style={{ fontSize: 11, color: T.text2, marginTop: 2 }}>nach allen Ausgaben</div>
          </div>
        </div>
      )}

      {/* 3-line area chart with date range controls */}
      <SectionCard
        title="Vermögensentwicklung"
        right={
          <div style={{ display: "flex", alignItems: "center", gap: 6, flexShrink: 0 }}>
            <select value={startMonth} onChange={e => { setStartMonth(e.target.value); setSelectedMonth(null); }} style={selStyle}>
              {allMonths.map(m => <option key={m} value={m}>{monthLabel(m)}</option>)}
            </select>
            <span style={{ fontSize: 11, color: T.text2 }}>bis</span>
            <select value={endMonth} onChange={e => { setEndMonth(e.target.value); setSelectedMonth(null); }} style={selStyle}>
              {allMonths.map(m => <option key={m} value={m}>{monthLabel(m)}</option>)}
            </select>
          </div>
        }>
        <div style={{ display: "flex", gap: 16, marginBottom: 12, flexWrap: "wrap" }}>
          {[
            { color: T.green, label: "Gesamtvermögen" },
            { color: T.blue, label: "Investiertes Kapital (netto)" },
            { color: T.teal, label: "Cash" },
          ].map(l => (
            <span key={l.label} style={{ display: "flex", alignItems: "center", gap: 5, fontSize: 12, color: T.text2 }}>
              <span style={{ width: 10, height: 10, borderRadius: 2, background: l.color, display: "inline-block" }} />
              {l.label}
            </span>
          ))}
        </div>
        <ResponsiveContainer width="100%" height={240}>
          <AreaChart data={rangeWealth} margin={{ top: 4, right: 0, left: -16, bottom: 0 }}>
            <defs>
              <linearGradient id="gV" x1="0" y1="0" x2="0" y2="1">
                <stop offset="5%" stopColor={T.green} stopOpacity={0.25} />
                <stop offset="95%" stopColor={T.green} stopOpacity={0} />
              </linearGradient>
              <linearGradient id="gI" x1="0" y1="0" x2="0" y2="1">
                <stop offset="5%" stopColor={T.blue} stopOpacity={0.2} />
                <stop offset="95%" stopColor={T.blue} stopOpacity={0} />
              </linearGradient>
              <linearGradient id="gC" x1="0" y1="0" x2="0" y2="1">
                <stop offset="5%" stopColor={T.teal} stopOpacity={0.15} />
                <stop offset="95%" stopColor={T.teal} stopOpacity={0} />
              </linearGradient>
            </defs>
            <CartesianGrid stroke={T.border} strokeDasharray="3 3" vertical={false} />
            <XAxis dataKey="label" tick={{ fill: T.text2, fontSize: 10 }} axisLine={false} tickLine={false} interval="preserveStartEnd" />
            <YAxis tick={{ fill: T.text2, fontSize: 10 }} axisLine={false} tickLine={false}
              tickFormatter={v => "€" + (Math.abs(v) >= 1000 ? Math.round(v / 1000) + "k" : v)} />
            <ReferenceLine y={0} stroke={T.border} strokeWidth={1} />
            <Tooltip content={<CustomTooltip />} />
            <Area type="monotone" dataKey="vermoegen" name="Gesamtvermögen" stroke={T.green} strokeWidth={2} fill="url(#gV)" />
            <Area type="monotone" dataKey="investiert" name="Investiert (netto)" stroke={T.blue} strokeWidth={1.5} fill="url(#gI)" strokeDasharray="4 2" />
            <Area type="monotone" dataKey="cash" name="Cash" stroke={T.teal} strokeWidth={1.5} fill="url(#gC)" strokeDasharray="2 3" />
          </AreaChart>
        </ResponsiveContainer>
      </SectionCard>

      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 16 }}>
        {/* Monthly bars filtered by date range */}
        <SectionCard title={selectedMonth ? `Aktivität — ${monthLabel(selectedMonth)}` : "Monatliche Aktivität"}>
          <ResponsiveContainer width="100%" height={200}>
            <BarChart data={filteredMonthly} onClick={d => {
              if (!d?.activeLabel) return;
              const found = rangeMonthly.find(m => m.label === d.activeLabel);
              if (!found) return;
              setSelectedMonth(prev => prev === found.month ? null : found.month);
              setSelectedAsset(null);
            }} style={{ cursor: "pointer" }} margin={{ top: 16, right: 0, left: -24, bottom: 0 }} barGap={2}>
              <CartesianGrid stroke={T.border} strokeDasharray="3 3" vertical={false} />
              <XAxis dataKey="label" tick={{ fill: T.text2, fontSize: 9 }} axisLine={false} tickLine={false} interval={selectedMonth ? 0 : "preserveStartEnd"} />
              <YAxis tick={{ fill: T.text2, fontSize: 10 }} axisLine={false} tickLine={false} tickFormatter={v => Math.abs(v) >= 1000 ? Math.round(v / 1000) + "k" : v} />
              <Tooltip content={<CustomTooltip />} />
              <Bar dataKey="einzahlung" name="Einzahlung (netto)" fill={T.blue} radius={[3, 3, 0, 0]} opacity={0.8}
                label={selectedMonth ? { position: "top", fill: T.blue, fontSize: 11, formatter: v => fmtShort(v) } : false} />
              <Bar dataKey="investition" name="Investment (netto)" fill={T.green} radius={[3, 3, 0, 0]} opacity={0.9}
                label={selectedMonth ? { position: "top", fill: T.green, fontSize: 11, formatter: v => fmtShort(v) } : false} />
            </BarChart>
          </ResponsiveContainer>
        </SectionCard>

        {/* Asset pie */}
        <SectionCard title={selectedAsset ? `Asset-Klasse: ${selectedAsset}` : "Verteilung nach Asset-Klasse"} badge="aktive Positionen">
          <div style={{ display: "flex", alignItems: "center", gap: 16 }}>
            <ResponsiveContainer width={160} height={160}>
              <PieChart>
                <Pie data={assetPie} cx="50%" cy="50%" innerRadius={42} outerRadius={68}
                  dataKey="value" strokeWidth={0} paddingAngle={2}
                  onClick={d => { setSelectedAsset(prev => prev === d.name ? null : d.name); setSelectedMonth(null); }}
                  style={{ cursor: "pointer" }}>
                  {assetPie.map((d, i) => (
                    <Cell key={d.name} fill={PALETTE[i % PALETTE.length]}
                      opacity={selectedAsset && selectedAsset !== d.name ? 0.25 : 1}
                      stroke={selectedAsset === d.name ? T.text0 : "transparent"}
                      strokeWidth={selectedAsset === d.name ? 2 : 0} />
                  ))}
                </Pie>
              </PieChart>
            </ResponsiveContainer>
            <div style={{ display: "flex", flexDirection: "column", gap: 8, flex: 1 }}>
              {assetPie.map((d, i) => {
                const isSelected = selectedAsset === d.name;
                const dimmed = selectedAsset && !isSelected;
                return (
                  <div key={d.name} onClick={() => { setSelectedAsset(p => p === d.name ? null : d.name); setSelectedMonth(null); }}
                    style={{ display: "flex", alignItems: "center", gap: 8, cursor: "pointer", opacity: dimmed ? 0.35 : 1, transition: "opacity 0.15s" }}>
                    <div style={{ width: 8, height: 8, borderRadius: 2, background: PALETTE[i % PALETTE.length], flexShrink: 0 }} />
                    <div style={{ flex: 1, fontSize: 12, color: isSelected ? T.text0 : T.text1, fontWeight: isSelected ? 500 : 400 }}>{d.name}</div>
                    <div style={{ ...css.mono, fontSize: 11, color: T.text2 }}>{Math.round(d.value / totalPie * 100)}%</div>
                  </div>
                );
              })}
            </div>
          </div>
        </SectionCard>
      </div>
    </div>
  );
}

// ─── Tab: Portfolio ───────────────────────────────────────────────────────────
function TabPortfolio({ data }) {
  const { holdings } = data;
  const maxInv = holdings[0]?.invested || 1;
  const totalInv = holdings.reduce((s, h) => s + h.invested, 0);
  const classBadge = {
    FUND: { bg: "#1e3a5f", color: "#60a5fa" },
    STOCK: { bg: "#1a3a2a", color: "#4ade80" },
    ETF: { bg: "#2d1f4e", color: "#a78bfa" },
  };
  return (
    <SectionCard title={`${holdings.length} aktive Holdings`} badge="vollständig verkaufte Positionen ausgeblendet">
      <div style={{ overflowX: "auto" }}>
        <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
          <thead>
            <tr style={{ borderBottom: `1px solid ${T.border}` }}>
              {["#", "Name", "Klasse", "Kaufwert gesamt", "Käufe / SPA", "Gebühren", "Portfolioanteil"].map(h => (
                <th key={h} style={{ padding: "8px 12px", textAlign: h === "#" || h === "Käufe / SPA" ? "center" : "left", ...css.label, color: T.text2, whiteSpace: "nowrap" }}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {holdings.map((h, i) => {
              const bs = classBadge[h.asset_class] || { bg: T.bg4, color: T.text1 };
              const barPct = Math.round(h.invested / maxInv * 100);
              const portPct = (h.invested / totalInv * 100).toFixed(1);
              return (
                <tr key={h.name} style={{ borderBottom: `1px solid ${T.border}`, transition: "background 0.1s" }}
                  onMouseEnter={e => e.currentTarget.style.background = T.bg3}
                  onMouseLeave={e => e.currentTarget.style.background = "transparent"}>
                  <td style={{ padding: "10px 12px", color: T.text2, textAlign: "center", ...css.mono, fontSize: 11 }}>{i + 1}</td>
                  <td style={{ padding: "10px 12px", color: T.text0, fontWeight: 500 }}>{h.name}</td>
                  <td style={{ padding: "10px 12px" }}>
                    <span style={{ background: bs.bg, color: bs.color, fontSize: 11, padding: "3px 8px", borderRadius: 6, fontWeight: 500 }}>{h.asset_class || "–"}</span>
                  </td>
                  <td style={{ padding: "10px 12px", ...css.mono, color: T.green }}>{fmtEur(h.invested)}</td>
                  <td style={{ padding: "10px 12px", textAlign: "center", color: T.text1, ...css.mono, whiteSpace: "nowrap", minWidth: 90 }}>{h.count ?? 0} / {h.spaCount ?? 0}</td>
                  <td style={{ padding: "10px 12px", color: h.fees > 0 ? T.amber : T.text2, ...css.mono }}>{h.fees > 0 ? fmtEur(h.fees) : "—"}</td>
                  <td style={{ padding: "10px 12px", minWidth: 130 }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                      <div style={{ flex: 1, height: 4, background: T.bg4, borderRadius: 2 }}>
                        <div style={{ width: barPct + "%", height: "100%", background: T.green, borderRadius: 2, opacity: 0.8 }} />
                      </div>
                      <span style={{ ...css.mono, fontSize: 10, color: T.text2, minWidth: 36, textAlign: "right" }}>{portPct}%</span>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </SectionCard>
  );
}

// ─── Tab: Cashflow ────────────────────────────────────────────────────────────
function TabCashflow({ data }) {
  const { incomeData, cardTxs } = data;

  // Month selector outside chart — dropdown list of income months
  const [selectedMonth, setSelectedMonth] = useState(null);
  const [selectedMerchant, setSelectedMerchant] = useState(null);

  const filteredCardTxs = selectedMonth
    ? cardTxs.filter(t => t.month === selectedMonth)
    : selectedMerchant
    ? cardTxs.filter(t => t.name === selectedMerchant)
    : cardTxs;
  const merchants = merchantsFromCards(filteredCardTxs);
  const maxMerchant = merchants[0]?.value || 1;

  const merchantMonths = selectedMerchant
    ? new Set(cardTxs.filter(t => t.name === selectedMerchant).map(t => t.month))
    : null;
  const filteredIncome = merchantMonths ? incomeData.filter(d => merchantMonths.has(d.month)) : incomeData;

  // Selected month detail: dividend breakdown
  const selectedIncomePoint = selectedMonth ? incomeData.find(d => d.month === selectedMonth) : null;

  const clearAll = () => { setSelectedMonth(null); setSelectedMerchant(null); };

  return (
    <div style={{ display: "grid", gap: 16 }}>

      {/* Income section with external month selector */}
      <SectionCard
        title={selectedMerchant ? `Einnahmen — Monate mit Zahlungen bei ${selectedMerchant.slice(0, 28)}` : "Dividenden & Zinsen"}
        right={
          <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
            <select value={selectedMonth || ""} onChange={e => { setSelectedMonth(e.target.value || null); setSelectedMerchant(null); }} style={selStyle}>
              <option value="">Alle Monate</option>
              {incomeData.map(d => <option key={d.month} value={d.month}>{d.label}</option>)}
            </select>
            {(selectedMonth || selectedMerchant) && (
              <button onClick={clearAll} style={{ ...selStyle, color: T.text2, padding: "5px 8px" }}>×</button>
            )}
          </div>
        }>

        <ResponsiveContainer width="100%" height={200}>
          <BarChart data={filteredIncome} margin={{ top: 0, right: 0, left: -24, bottom: 0 }}>
            <CartesianGrid stroke={T.border} strokeDasharray="3 3" vertical={false} />
            <XAxis dataKey="label" tick={{ fill: T.text2, fontSize: 10 }} axisLine={false} tickLine={false} />
            <YAxis tick={{ fill: T.text2, fontSize: 10 }} axisLine={false} tickLine={false} />
            <Tooltip content={<IncomeTooltip />} />
            <Bar dataKey="betrag" name="Betrag" radius={[3, 3, 0, 0]}>
              {filteredIncome.map((d, i) => (
                <Cell key={i} fill={T.purple}
                  opacity={selectedMonth ? (d.month === selectedMonth ? 1 : 0.3) : 0.9} />
              ))}
            </Bar>
          </BarChart>
        </ResponsiveContainer>

        {/* Dividend breakdown for selected month */}
        {selectedIncomePoint && (
          <div style={{ marginTop: 16, padding: "12px 14px", background: T.bg3, borderRadius: 10, border: `1px solid ${T.borderHi}` }}>
            <div style={{ ...css.label, marginBottom: 10 }}>Aufschlüsselung {selectedIncomePoint.label}</div>
            <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              {selectedIncomePoint.divBreakdown.map((s, i) => {
                const pct = Math.round(s.amount / selectedIncomePoint.betrag * 100);
                return (
                  <div key={s.name} style={{ display: "flex", alignItems: "center", gap: 10 }}>
                    <div style={{ fontSize: 12, color: T.text1, flex: "0 0 160px", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{s.name}</div>
                    <div style={{ flex: 1, height: 5, background: T.bg4, borderRadius: 2 }}>
                      <div style={{ width: pct + "%", height: "100%", background: PALETTE[i % PALETTE.length], borderRadius: 2 }} />
                    </div>
                    <div style={{ ...css.mono, fontSize: 11, color: T.purple, minWidth: 65, textAlign: "right" }}>{fmtEur(s.amount)}</div>
                    <div style={{ ...css.mono, fontSize: 10, color: T.text2, minWidth: 28, textAlign: "right" }}>{pct}%</div>
                  </div>
                );
              })}
              {selectedIncomePoint.interest > 0 && (
                <div style={{ display: "flex", alignItems: "center", gap: 10, paddingTop: 4, borderTop: `1px solid ${T.border}` }}>
                  <div style={{ fontSize: 12, color: T.text2, flex: "0 0 160px" }}>Zinsen</div>
                  <div style={{ flex: 1 }} />
                  <div style={{ ...css.mono, fontSize: 11, color: T.teal, minWidth: 65, textAlign: "right" }}>{fmtEur(selectedIncomePoint.interest)}</div>
                </div>
              )}
              <div style={{ display: "flex", justifyContent: "space-between", paddingTop: 6, borderTop: `1px solid ${T.border}`, marginTop: 2 }}>
                <span style={{ fontSize: 12, color: T.text1, fontWeight: 500 }}>Gesamt</span>
                <span style={{ ...css.mono, fontSize: 13, color: T.text0, fontWeight: 600 }}>{fmtEur(selectedIncomePoint.betrag)}</span>
              </div>
            </div>
          </div>
        )}
      </SectionCard>

      {/* Merchant list */}
      <SectionCard title={selectedMonth ? `Kartenzahlungen im ${monthLabel(selectedMonth)}` : "Top 10 Händler nach Kartenzahlungen"}>
        {merchants.length === 0 ? (
          <div style={{ color: T.text2, fontSize: 13, padding: "0.5rem 0" }}>Keine Kartenzahlungen in diesem Zeitraum.</div>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: 7 }}>
            {merchants.map((m, i) => {
              const pct = Math.round(m.value / maxMerchant * 100);
              const isSelected = selectedMerchant === m.name;
              const dimmed = selectedMerchant && !isSelected;
              return (
                <div key={m.name} onClick={() => { setSelectedMerchant(p => p === m.name ? null : m.name); setSelectedMonth(null); }}
                  style={{
                    display: "flex", alignItems: "center", gap: 12, cursor: "pointer",
                    opacity: dimmed ? 0.35 : 1, transition: "opacity 0.15s",
                    padding: "5px 8px", borderRadius: 7,
                    background: isSelected ? T.bg3 : "transparent",
                    border: `1px solid ${isSelected ? T.borderHi : "transparent"}`,
                  }}>
                  <div style={{ ...css.mono, fontSize: 11, color: T.text2, width: 18, textAlign: "right" }}>{i + 1}</div>
                  <div style={{ flex: "0 0 170px", fontSize: 13, color: isSelected ? T.text0 : T.text1, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", fontWeight: isSelected ? 500 : 400 }}>
                    {m.name}
                  </div>
                  <div style={{ flex: 1, height: 6, background: T.bg4, borderRadius: 3 }}>
                    <div style={{ width: pct + "%", height: "100%", background: isSelected ? T.amber : T.coral, borderRadius: 3, opacity: 0.85, transition: "background 0.15s" }} />
                  </div>
                  <div style={{ ...css.mono, fontSize: 12, color: isSelected ? T.amber : T.coral, minWidth: 75, textAlign: "right" }}>
                    {fmtEur(m.value)}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </SectionCard>
    </div>
  );
}

// ─── Tab: Transactions ────────────────────────────────────────────────────────
function TabTransactions({ data }) {
  const { txs } = data;
  const [typeFilter, setTypeFilter] = useState("");
  const [yearFilter, setYearFilter] = useState("");
  const [search, setSearch] = useState("");

  const types = [...new Set(txs.map(t => t.type))].sort();
  const years = [...new Set(txs.map(t => t.date?.slice(0, 4)))].sort().reverse();

  const filtered = txs.filter(t => {
    if (typeFilter && t.type !== typeFilter) return false;
    if (yearFilter && !t.date?.startsWith(yearFilter)) return false;
    if (search) {
      const q = search.toLowerCase();
      if (!(t.name || "").toLowerCase().includes(q) && !(t.description || "").toLowerCase().includes(q)) return false;
    }
    return true;
  }).slice().reverse().slice(0, 300);

  const inputStyle = { background: T.bg3, border: `1px solid ${T.border}`, color: T.text0, borderRadius: 8, padding: "6px 12px", fontSize: 13, outline: "none" };
  const typeColor = type => {
    if (type === "BUY") return T.green;
    if (type === "SELL") return T.red;
    if (["DIVIDEND", "INTEREST_PAYMENT"].includes(type)) return T.purple;
    if (["CUSTOMER_INBOUND", "TRANSFER_INBOUND"].includes(type)) return T.blue;
    return T.text1;
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        <select value={typeFilter} onChange={e => setTypeFilter(e.target.value)} style={inputStyle}>
          <option value="">Alle Typen</option>
          {types.map(t => <option key={t} value={t}>{TYPE_LABELS[t] || t}</option>)}
        </select>
        <select value={yearFilter} onChange={e => setYearFilter(e.target.value)} style={inputStyle}>
          <option value="">Alle Jahre</option>
          {years.map(y => <option key={y} value={y}>{y}</option>)}
        </select>
        <input value={search} onChange={e => setSearch(e.target.value)} placeholder="Name / Beschreibung suchen…"
          style={{ ...inputStyle, flex: 1, minWidth: 180 }} />
      </div>
      <div style={{ ...css.card, overflow: "hidden", padding: 0 }}>
        <div style={{ overflowX: "auto" }}>
          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
            <thead>
              <tr style={{ borderBottom: `1px solid ${T.border}` }}>
                {["Datum", "Typ", "Name / Beschreibung", "Betrag", "Gebühr"].map(h => (
                  <th key={h} style={{ padding: "10px 14px", textAlign: "left", ...css.label, color: T.text2, whiteSpace: "nowrap" }}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {filtered.map((t, i) => {
                const amt = parseFloat(t.amount || 0);
                const fee = parseFloat(t.fee || 0);
                return (
                  <tr key={t.transaction_id || i} style={{ borderBottom: `1px solid ${T.border}` }}
                    onMouseEnter={e => e.currentTarget.style.background = T.bg3}
                    onMouseLeave={e => e.currentTarget.style.background = "transparent"}>
                    <td style={{ padding: "9px 14px", ...css.mono, fontSize: 11, color: T.text2, whiteSpace: "nowrap" }}>{t.date}</td>
                    <td style={{ padding: "9px 14px" }}>
                      <span style={{ fontSize: 11, color: typeColor(t.type), fontWeight: 500 }}>{TYPE_LABELS[t.type] || t.type}</span>
                    </td>
                    <td style={{ padding: "9px 14px", color: T.text0, maxWidth: 240, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                      {t.name || t.description || "—"}
                    </td>
                    <td style={{ padding: "9px 14px", ...css.mono, color: amt >= 0 ? T.green : T.red, whiteSpace: "nowrap" }}>
                      {amt >= 0 ? "+" : "−"} {fmtEur(Math.abs(amt))}
                    </td>
                    <td style={{ padding: "9px 14px", ...css.mono, fontSize: 11, color: Math.abs(fee) > 0 ? T.amber : T.text2 }}>
                      {Math.abs(fee) > 0 ? "−" + fmtEur(Math.abs(fee)) : "—"}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
      <div style={{ fontSize: 11, color: T.text2, textAlign: "right" }}>{filtered.length} von {txs.length} Transaktionen</div>
    </div>
  );
}

// ─── Upload Screen ────────────────────────────────────────────────────────────
function UploadScreen({ onLoad }) {
  const [drag, setDrag] = useState(false);
  const inputRef = useRef();
  const handleFile = f => {
    if (!f) return;
    const r = new FileReader();
    r.onload = e => {
      try {
        const txs = parseCSV(e.target.result);
        if (!txs.length) throw new Error("Keine Zeilen gefunden");
        onLoad(processData(txs), f.name);
      } catch (err) { alert("Fehler: " + err.message); }
    };
    r.readAsText(f, "utf-8");
  };
  return (
    <div style={{ minHeight: "100vh", display: "flex", alignItems: "center", justifyContent: "center", background: T.bg0, padding: "2rem" }}>
      <div style={{ width: "100%", maxWidth: 480, textAlign: "center" }}>
        <div style={{ marginBottom: "2.5rem" }}>
          <div style={{ fontSize: 11, ...css.label, color: T.text2, marginBottom: 12 }}>Trade Republic</div>
          <h1 style={{ fontSize: 36, fontWeight: 700, color: T.text0, lineHeight: 1.1, marginBottom: 12 }}>
            Portfolio<br /><span style={{ color: T.green }}>Dashboard</span>
          </h1>
          <p style={{ fontSize: 14, color: T.text2, lineHeight: 1.6 }}>
            Lade deinen Transaktionsexport hoch und erhalte sofort eine vollständige Analyse.
          </p>
        </div>
        <div onClick={() => inputRef.current.click()}
          onDragOver={e => { e.preventDefault(); setDrag(true); }}
          onDragLeave={() => setDrag(false)}
          onDrop={e => { e.preventDefault(); setDrag(false); handleFile(e.dataTransfer.files[0]); }}
          style={{ border: `2px dashed ${drag ? T.green : T.border}`, borderRadius: 16, padding: "3rem 2rem", cursor: "pointer", background: drag ? T.greenDim : T.bg2, transition: "all 0.15s" }}>
          <div style={{ fontSize: 40, marginBottom: 16 }}>📂</div>
          <div style={{ color: T.text0, fontWeight: 500, marginBottom: 6 }}>CSV-Datei hier ablegen</div>
          <div style={{ color: T.text2, fontSize: 13 }}>oder klicken zum Auswählen</div>
          <div style={{ marginTop: 16, fontSize: 11, color: T.text2, background: T.bg3, display: "inline-block", padding: "4px 12px", borderRadius: 20 }}>Transaktionsexport.csv</div>
          <input ref={inputRef} type="file" accept=".csv" style={{ display: "none" }} onChange={e => handleFile(e.target.files[0])} />
        </div>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 12, marginTop: 24 }}>
          {[["📊", "Portfolio-Analyse"], ["💸", "Cashflow-Tracking"], ["🔒", "100% lokal"]].map(([ico, txt]) => (
            <div key={txt} style={{ background: T.bg2, border: `1px solid ${T.border}`, borderRadius: 10, padding: "12px 8px", fontSize: 12, color: T.text2 }}>
              <div style={{ fontSize: 20, marginBottom: 6 }}>{ico}</div>{txt}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

// ─── Main App ─────────────────────────────────────────────────────────────────
const TABS = [
  { id: "overview", label: "Übersicht" },
  { id: "portfolio", label: "Portfolio" },
  { id: "cashflow", label: "Cashflow" },
  { id: "transactions", label: "Transaktionen" },
];

export default function App() {
  const [data, setData] = useState(null);
  const [filename, setFilename] = useState("");
  const [tab, setTab] = useState("overview");

  if (!data) return <UploadScreen onLoad={(d, name) => { setData(d); setFilename(name); }} />;

  const { stats } = data;
  const metricCards = [
    { label: "Netto eingezahlt", value: fmtShort(stats.netDeposited), sub: `+${fmtShort(stats.totalIn)} / −${fmtShort(stats.totalOut)}`, accent: T.blue },
    { label: "Investiert (brutto)", value: fmtShort(stats.totalInvested), sub: "Gesamtkaufwert", accent: T.green },
    { label: "Dividenden", value: fmtEur(stats.totalDiv), sub: "Brutto gesamt", accent: T.purple },
    { label: "Zinsen", value: fmtEur(stats.totalInterest), sub: "Zinserträge", accent: T.teal },
    { label: "Gebühren", value: fmtEur(stats.totalFees), sub: "Handelsgebühren", accent: T.amber },
    { label: "Steuern", value: fmtEur(stats.totalTax), sub: "Abgeführt", accent: T.red },
    { label: "Karte", value: fmtShort(stats.totalCard), sub: "Kartenzahlungen", accent: T.coral },
    { label: "Einträge", value: stats.count.toLocaleString("de-DE"), sub: "Transaktionen gesamt", accent: T.text1 },
  ];

  return (
    <div style={{ minHeight: "100vh", background: T.bg0, color: T.text0, fontFamily: "'DM Sans', 'Segoe UI', sans-serif" }}>
      <div style={{ borderBottom: `1px solid ${T.border}`, background: T.bg1, position: "sticky", top: 0, zIndex: 10 }}>
        <div style={{ maxWidth: 1200, margin: "0 auto", padding: "0 1.5rem", display: "flex", alignItems: "center", justifyContent: "space-between", height: 56 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
            <div style={{ width: 28, height: 28, borderRadius: 8, background: T.green, display: "flex", alignItems: "center", justifyContent: "center", fontSize: 14 }}>◈</div>
            <span style={{ fontWeight: 600, fontSize: 15 }}>TR Dashboard</span>
            <span style={{ fontSize: 11, color: T.text2, background: T.bg3, padding: "2px 8px", borderRadius: 20 }}>{filename}</span>
          </div>
          <div style={{ fontSize: 11, color: T.text2 }}>{data.dateRange}</div>
          <button onClick={() => setData(null)}
            style={{ background: "transparent", border: `1px solid ${T.border}`, color: T.text1, borderRadius: 8, padding: "5px 12px", cursor: "pointer", fontSize: 12 }}>
            ↑ Neue Datei
          </button>
        </div>
      </div>

      <div style={{ maxWidth: 1200, margin: "0 auto", padding: "1.5rem" }}>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(130px, 1fr))", gap: 10, marginBottom: 20 }}>
          {metricCards.map(m => <MetricCard key={m.label} {...m} />)}
        </div>
        <div style={{ display: "flex", gap: 4, marginBottom: 16, borderBottom: `1px solid ${T.border}` }}>
          {TABS.map(t => (
            <button key={t.id} onClick={() => setTab(t.id)}
              style={{ background: "transparent", border: "none", cursor: "pointer", padding: "8px 16px", fontSize: 13,
                fontWeight: tab === t.id ? 600 : 400, color: tab === t.id ? T.text0 : T.text2,
                borderBottom: `2px solid ${tab === t.id ? T.green : "transparent"}`, marginBottom: -1, transition: "all 0.15s" }}>
              {t.label}
            </button>
          ))}
        </div>

        {tab === "overview" && <TabOverview data={data} />}
        {tab === "portfolio" && <TabPortfolio data={data} />}
        {tab === "cashflow" && <TabCashflow data={data} />}
        {tab === "transactions" && <TabTransactions data={data} />}
      </div>
    </div>
  );
}
