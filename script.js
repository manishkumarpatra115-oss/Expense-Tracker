"use strict";

/* ========== Settings ========== */
const STORAGE_KEY = "expense-tracker-v1";
const THEME_KEY = "lumen-theme-v1";
const PALETTES = ["indigo", "sage", "terracotta", "rose", "ocean"];

const CATEGORIES = {
  expense: ["Food", "Transport", "Rent", "Bills", "Shopping", "Health", "Education", "Entertainment", "Other"],
  income: ["Salary", "Allowance", "Freelance", "Scholarship", "Gift", "Other"]
};

/* ========== State ========== */
// Amounts are stored in paise (whole numbers) so that sums never pick up
// floating point errors such as 0.1 + 0.2 = 0.30000000000000004.
let state = { transactions: [], isExample: false };
let themeState = { mode: null, palette: "indigo" };

let selectedMonth = todayISO().slice(0, 7); // "YYYY-MM"
let editingId = null;
let lastDeleted = null;
let toastTimer = null;

// Interactive graph column state
let chartMode = "grouped"; // "grouped" | "net"
let seriesVisible = { income: true, expense: true };
let showBarValues = false;

const $ = (id) => document.getElementById(id);

/* ========== Theme ========== */
function loadTheme() {
  try {
    const raw = localStorage.getItem(THEME_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed.mode === "light" || parsed.mode === "dark") themeState.mode = parsed.mode;
      if (PALETTES.includes(parsed.palette)) themeState.palette = parsed.palette;
    }
  } catch (error) {
    console.warn("Could not read saved theme:", error);
  }
}

function saveTheme() {
  try {
    localStorage.setItem(THEME_KEY, JSON.stringify(themeState));
  } catch (error) {
    // Theme persistence is non-critical if storage is blocked.
  }
}

function effectiveThemeMode() {
  if (themeState.mode) return themeState.mode;
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

function applyTheme() {
  const root = document.documentElement;
  root.dataset.palette = themeState.palette;
  if (themeState.mode) {
    root.dataset.theme = themeState.mode;
  } else {
    root.removeAttribute("data-theme");
  }

  const isDark = effectiveThemeMode() === "dark";
  const toggle = $("themeToggle");
  toggle.querySelector(".mode-icon").textContent = isDark ? "\u2600" : "\u263E";
  toggle.querySelector(".mode-label").textContent = isDark ? "Light" : "Dark";
  toggle.setAttribute("aria-label", isDark ? "Switch to light mode" : "Switch to dark mode");

  document.querySelectorAll(".swatch-btn").forEach((btn) => {
    btn.setAttribute("aria-pressed", String(btn.dataset.palette === themeState.palette));
  });
}

/* ========== Dates ========== */
function pad(n) {
  return String(n).padStart(2, "0");
}

// Uses local time. toISOString() would give the UTC date, which can be yesterday.
function todayISO() {
  const d = new Date();
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function shiftMonth(key, step) {
  const [year, month] = key.split("-").map(Number);
  const d = new Date(year, month - 1 + step, 1);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
}

function monthName(key, options = { month: "long", year: "numeric" }) {
  const [year, month] = key.split("-").map(Number);
  return new Date(year, month - 1, 1).toLocaleDateString("en-IN", options);
}

/* ========== Money ========== */
function formatMoney(paise) {
  const digits = paise % 100 === 0 ? 0 : 2;
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    minimumFractionDigits: digits,
    maximumFractionDigits: digits
  }).format(paise / 100);
}

// Short labels for the chart axis: ₹500, ₹20K, ₹1.5L, ₹2Cr (supports negative values)
function shortMoney(paise) {
  const sign = paise < 0 ? "\u2212" : "";
  const rupees = Math.abs(paise) / 100;
  const trim = (n) => Number(n.toFixed(2)).toString();
  if (rupees >= 1e7) return `${sign}\u20B9${trim(rupees / 1e7)}Cr`;
  if (rupees >= 1e5) return `${sign}\u20B9${trim(rupees / 1e5)}L`;
  if (rupees >= 1e3) return `${sign}\u20B9${trim(rupees / 1e3)}K`;
  return `${sign}\u20B9${trim(rupees)}`;
}

/* ========== Storage ========== */
function isValid(t) {
  return t && typeof t.id === "string" &&
    (t.type === "income" || t.type === "expense") &&
    Number.isInteger(t.amount) && t.amount > 0 &&
    CATEGORIES[t.type].includes(t.category) &&
    /^\d{4}-\d{2}-\d{2}$/.test(t.date) &&
    typeof t.note === "string";
}

function load() {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved !== null) {
      const data = JSON.parse(saved);
      state.transactions = data.transactions.filter(isValid);
      state.isExample = Boolean(data.isExample);
      return;
    }
  } catch (error) {
    console.warn("Could not read saved data:", error);
  }
  // First visit: show examples so the charts are not empty.
  state = { transactions: exampleData(), isExample: true };
}

function save() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    $("storageWarning").hidden = true;
  } catch (error) {
    $("storageWarning").hidden = false;
  }
}

function newId() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

function exampleData() {
  const current = todayISO().slice(0, 7);
  const today = Number(todayISO().slice(8));
  const list = [];

  // [day, type, category, rupees, note]
  const pattern = [
    [1, "income", "Salary", 32000, "Monthly salary"],
    [2, "expense", "Rent", 9000, "Room rent"],
    [3, "expense", "Food", 2400, "Groceries"],
    [4, "expense", "Transport", 900, "Metro card recharge"],
    [5, "expense", "Bills", 1150, "Electricity and internet"],
    [11, "expense", "Food", 780, "Dinner out"],
    [14, "expense", "Shopping", 2300, "Clothes"],
    [18, "income", "Freelance", 4500, "Website project"],
    [21, "expense", "Education", 1200, "Books"],
    [25, "expense", "Entertainment", 650, "Movie tickets"]
  ];
  const factors = [1, 0.92, 1.18, 0.85, 1.07, 0.96]; // small month-to-month changes

  for (let back = 0; back < 6; back++) {
    const month = shiftMonth(current, -back);
    pattern.forEach(([day, type, category, rupees, note]) => {
      // Nothing is dated in the future for the current month.
      const useDay = back === 0 ? Math.min(day, today) : day;
      if (back === 0 && day > 14) return;
      const fixed = category === "Salary" || category === "Rent";
      const amount = fixed ? rupees : Math.round((rupees * factors[back]) / 10) * 10;
      list.push({
        id: newId(),
        type,
        category,
        amount: amount * 100,
        date: `${month}-${pad(useDay)}`,
        note
      });
    });
  }
  return list;
}

/* ========== Calculations ========== */
function totals(list) {
  let income = 0;
  let expense = 0;
  for (const t of list) {
    if (t.type === "income") income += t.amount;
    else expense += t.amount;
  }
  return { income, expense, net: income - expense };
}

function inMonth(key) {
  return state.transactions.filter((t) => t.date.startsWith(key));
}

// Oldest first. Entries on the same date keep the order they were added in.
function byDate(list) {
  return [...list].sort((a, b) => a.date.localeCompare(b.date));
}

/* ========== Small DOM helper ========== */
// textContent (not innerHTML) keeps whatever the user types as plain text.
function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

/* ========== Tooltip ========== */
function showTooltip(target, title, rows) {
  const tip = $("tooltip");
  tip.replaceChildren(el("b", "", title));
  rows.forEach(([label, value]) => {
    const row = el("div");
    row.append(el("span", "", label), el("span", "", value));
    tip.append(row);
  });
  tip.hidden = false;

  const box = target.getBoundingClientRect();
  const left = box.left + box.width / 2 - tip.offsetWidth / 2;
  const maxLeft = document.documentElement.clientWidth - tip.offsetWidth - 8;
  let top = box.top - tip.offsetHeight - 6;
  if (top < 8) top = box.bottom + 6;
  tip.style.left = `${Math.max(8, Math.min(left, maxLeft))}px`;
  tip.style.top = `${top}px`;
}

function hideTooltip() {
  $("tooltip").hidden = true;
}

function addTooltip(node, title, rows) {
  const show = () => showTooltip(node, title, rows);
  node.addEventListener("mouseenter", show);
  node.addEventListener("focus", show);
  node.addEventListener("mouseleave", hideTooltip);
  node.addEventListener("blur", hideTooltip);
}

/* ========== Rendering ========== */
function render() {
  hideTooltip();
  const current = todayISO().slice(0, 7);

  $("monthName").textContent = monthName(selectedMonth);
  $("thisMonth").hidden = selectedMonth === current;
  $("exampleBanner").hidden = !state.isExample;

  renderSummary(current);
  renderCategoryChart();
  renderTrendChart(current);
  renderTransactions();
}

function renderSummary(current) {
  const all = totals(state.transactions);
  $("balance").textContent = formatMoney(all.net);
  $("balanceDetail").textContent =
    `${formatMoney(all.income)} in, ${formatMoney(all.expense)} out, all time`;

  const month = totals(inMonth(selectedMonth));
  const previousKey = shiftMonth(selectedMonth, -1);
  const previous = totals(inMonth(previousKey));
  const previousName = monthName(previousKey, { month: "long" });

  $("monthSpent").textContent = formatMoney(month.expense);
  $("monthIncome").textContent = formatMoney(month.income);
  $("monthNet").textContent = formatMoney(month.net);
  $("monthNet").className = month.net < 0 ? "negative" : "";
  document.querySelector(".month-caption").textContent = `in ${monthName(selectedMonth, { month: "long" })}`;
  $("netNote").textContent =
    month.net < 0 ? "Spent more than earned" :
    month.income > 0 ? `${Math.round((month.net / month.income) * 100)}% of income` : "No income yet";

  const compare = $("spentCompare");
  compare.className = "sub";
  if (previous.expense === 0) {
    compare.textContent = `No spending in ${previousName}`;
  } else if (selectedMonth === current) {
    // The month is not over, so a "more or less" verdict would mislead.
    compare.textContent = `So far. ${previousName}: ${formatMoney(previous.expense)}`;
  } else {
    const diff = month.expense - previous.expense;
    if (diff === 0) {
      compare.textContent = `Same as ${previousName}`;
    } else {
      compare.textContent =
        `${diff > 0 ? "\u25B2" : "\u25BC"} ${formatMoney(Math.abs(diff))} ${diff > 0 ? "more" : "less"} than ${previousName}`;
      compare.classList.add(diff > 0 ? "bad" : "good");
    }
  }
}

function renderCategoryChart() {
  const chart = $("categoryChart");
  const expenses = inMonth(selectedMonth).filter((t) => t.type === "expense");
  chart.replaceChildren();

  if (expenses.length === 0) {
    $("catHint").textContent = monthName(selectedMonth);
    chart.append(el("p", "empty", "No expenses in this month yet. Add one to see the chart."));
    return;
  }

  const sums = {};
  const counts = {};
  expenses.forEach((t) => {
    sums[t.category] = (sums[t.category] || 0) + t.amount;
    counts[t.category] = (counts[t.category] || 0) + 1;
  });

  const sorted = Object.entries(sums).sort((a, b) => b[1] - a[1]);
  const largest = sorted[0][1];
  const total = totals(expenses).expense;
  $("catHint").textContent = `${monthName(selectedMonth)}. Select a bar to list its transactions.`;

  sorted.forEach(([category, amount], idx) => {
    const pct = Math.round((amount / total) * 100);
    const row = el("button", "cat-row");
    row.type = "button";
    row.dataset.category = category;
    row.setAttribute("aria-pressed", String(
      $("filterType").value === "expense" && $("filterCategory").value === category
    ));

    const nameWrap = el("span", "cat-name");
    nameWrap.append(el("span", "", category), el("span", "cat-pct", `${pct}%`));

    const track = el("span", "cat-track");
    const bar = el("span", "cat-bar");
    bar.style.width = `${(amount / largest) * 100}%`;
    bar.style.animationDelay = `${idx * 35}ms`;
    track.append(bar);
    row.append(nameWrap, track, el("span", "cat-value", formatMoney(amount)));

    addTooltip(row, category, [
      ["Spent", formatMoney(amount)],
      ["Share", `${pct}%`],
      ["Entries", String(counts[category])]
    ]);
    row.addEventListener("click", () => toggleCategoryFilter(category));
    chart.append(row);
  });
}

function toggleCategoryFilter(category) {
  const active = $("filterType").value === "expense" && $("filterCategory").value === category;
  if (active) {
    resetFilters();
  } else {
    $("search").value = "";
    $("allTime").checked = false;
    $("filterType").value = "expense";
    fillFilterCategories();
    $("filterCategory").value = category;
  }
  render();
  const row = document.querySelector(`.cat-row[data-category="${category}"]`);
  if (row) row.focus({ preventScroll: true });
  hideTooltip();
  if (!active) $("listTitle").scrollIntoView({ behavior: "smooth", block: "nearest" });
}

// Round the top of the axis up to a tidy number split into four equal steps.
function axisMax(value) {
  if (value <= 0) return 100000; // ₹1,000
  const rough = value / 4;
  const power = Math.pow(10, Math.floor(Math.log10(rough)));
  const step = [1, 2, 2.5, 5, 10].find((m) => m * power >= rough) * power;
  return step * 4;
}

function makeBarSlot(typeClass, heightCss, labelText, valPosition, delayMs) {
  const slot = el("div", "bar-slot");
  const bar = el("span", `bar ${typeClass}`);
  bar.style.height = heightCss;
  bar.style.animationDelay = `${delayMs}ms`;

  if (labelText) {
    const val = el("span", `bar-val ${valPosition}`, labelText);
    bar.append(val);
  }
  slot.append(bar);
  return { slot, bar };
}

function renderTrendChart(current) {
  // Show the last six months, sliding only if the chosen month is outside them.
  let end = current;
  if (selectedMonth > current) end = selectedMonth;
  else if (selectedMonth < shiftMonth(current, -5)) end = shiftMonth(selectedMonth, 5);

  const months = [];
  for (let i = 5; i >= 0; i--) {
    const key = shiftMonth(end, -i);
    months.push({ key, ...totals(inMonth(key)) });
  }

  // Sync mode/legend controls
  document.querySelectorAll("[data-chart-mode]").forEach((btn) => {
    btn.setAttribute("aria-pressed", String(btn.dataset.chartMode === chartMode));
  });
  $("toggleValues").setAttribute("aria-pressed", String(showBarValues));
  $("trendLegend").hidden = chartMode !== "grouped";
  $("netLegend").hidden = chartMode !== "net";
  document.querySelectorAll(".legend-btn").forEach((btn) => {
    btn.setAttribute("aria-pressed", String(seriesVisible[btn.dataset.series]));
  });

  const trendEl = $("trendChart");
  trendEl.classList.toggle("show-values", showBarValues);

  const plot = el("div", "plot-area");
  const columns = el("div", "columns");
  const rows = [];

  if (chartMode === "grouped") {
    const showIn = seriesVisible.income;
    const showOut = seriesVisible.expense;
    const maxVal = Math.max(
      ...months.map((m) => Math.max(showIn ? m.income : 0, showOut ? m.expense : 0))
    );
    const max = axisMax(maxVal);

    for (let i = 0; i <= 4; i++) {
      const line = el("div", i === 0 ? "gridline baseline" : "gridline");
      line.style.bottom = `${i * 25}%`;
      line.append(el("span", "", shortMoney((max / 4) * i)));
      plot.append(line);
    }

    months.forEach((m, idx) => {
      const column = el("button", showIn && showOut ? "month-col" : "month-col is-single");
      column.type = "button";
      column.dataset.month = m.key;
      column.setAttribute("aria-pressed", String(m.key === selectedMonth));
      column.setAttribute("aria-label",
        `${monthName(m.key)}: income ${formatMoney(m.income)}, expenses ${formatMoney(m.expense)}`);

      if (showIn) {
        const pct = (m.income / max) * 100;
        const heightCss = m.income === 0 ? "0%" : `max(4px, ${pct}%)`;
        const { slot } = makeBarSlot("in", heightCss, m.income > 0 ? shortMoney(m.income) : "", "above", idx * 35);
        column.append(slot);
      }
      if (showOut) {
        const pct = (m.expense / max) * 100;
        const heightCss = m.expense === 0 ? "0%" : `max(4px, ${pct}%)`;
        const { slot } = makeBarSlot("out", heightCss, m.expense > 0 ? shortMoney(m.expense) : "", "above", idx * 35 + 25);
        column.append(slot);
      }

      column.append(el("span", "col-label", monthName(m.key, { month: "short" })));
      attachMonthEvents(column, m);
      columns.append(column);
    });
  } else {
    // Net Flow mode (supports positive surplus and diverging negative deficit columns)
    const maxPos = Math.max(0, ...months.map((m) => m.net));
    const minNeg = Math.min(0, ...months.map((m) => m.net));
    const hasNegative = minNeg < 0;

    if (!hasNegative) {
      const max = axisMax(maxPos);
      for (let i = 0; i <= 4; i++) {
        const line = el("div", i === 0 ? "gridline baseline" : "gridline");
        line.style.bottom = `${i * 25}%`;
        line.append(el("span", "", shortMoney((max / 4) * i)));
        plot.append(line);
      }

      months.forEach((m, idx) => {
        const column = el("button", "month-col is-single");
        column.type = "button";
        column.dataset.month = m.key;
        column.setAttribute("aria-pressed", String(m.key === selectedMonth));
        column.setAttribute("aria-label", `${monthName(m.key)}: left over ${formatMoney(m.net)}`);

        const pct = (m.net / max) * 100;
        const heightCss = m.net === 0 ? "0%" : `max(4px, ${pct}%)`;
        const { slot, bar } = makeBarSlot("net-pos", heightCss, m.net > 0 ? shortMoney(m.net) : "", "above", idx * 35);
        bar.style.bottom = "0";
        column.append(slot, el("span", "col-label", monthName(m.key, { month: "short" })));
        attachMonthEvents(column, m);
        columns.append(column);
      });
    } else {
      const halfMax = axisMax(Math.max(maxPos, Math.abs(minNeg)));
      const ticks = [-halfMax, -halfMax / 2, 0, halfMax / 2, halfMax];
      ticks.forEach((tick, i) => {
        const line = el("div", tick === 0 ? "gridline baseline" : "gridline");
        line.style.bottom = `${i * 25}%`;
        line.append(el("span", "", shortMoney(tick)));
        plot.append(line);
      });

      months.forEach((m, idx) => {
        const column = el("button", "month-col is-single");
        column.type = "button";
        column.dataset.month = m.key;
        column.setAttribute("aria-pressed", String(m.key === selectedMonth));
        column.setAttribute("aria-label", `${monthName(m.key)}: left over ${formatMoney(m.net)}`);

        const isNeg = m.net < 0;
        const pct = (Math.abs(m.net) / halfMax) * 50;
        const heightCss = m.net === 0 ? "0%" : `max(4px, ${pct}%)`;
        const { slot, bar } = makeBarSlot(
          isNeg ? "net-neg" : "net-pos",
          heightCss,
          m.net !== 0 ? shortMoney(m.net) : "",
          isNeg ? "below" : "above",
          idx * 35
        );
        if (isNeg) {
          bar.style.top = "50%";
        } else {
          bar.style.bottom = "50%";
        }
        column.append(slot, el("span", "col-label", monthName(m.key, { month: "short" })));
        attachMonthEvents(column, m);
        columns.append(column);
      });
    }
  }

  months.forEach((m) => {
    const row = el("tr");
    row.append(
      el("td", "", monthName(m.key, { month: "short", year: "numeric" })),
      el("td", "", formatMoney(m.income)),
      el("td", "", formatMoney(m.expense)),
      el("td", "", formatMoney(m.net))
    );
    rows.push(row);
  });

  plot.append(columns);
  trendEl.replaceChildren(plot);
  $("trendTable").replaceChildren(...rows);
}

function attachMonthEvents(column, m) {
  const tipRows = [
    ["Income", formatMoney(m.income)],
    ["Expenses", formatMoney(m.expense)],
    ["Left over", formatMoney(m.net)]
  ];
  if (m.income > 0) {
    tipRows.push(["Savings rate", `${Math.round((m.net / m.income) * 100)}%`]);
  }
  addTooltip(column, monthName(m.key), tipRows);
  column.addEventListener("click", () => {
    selectedMonth = m.key;
    render();
    document.querySelector(`.month-col[data-month="${m.key}"]`).focus({ preventScroll: true });
    hideTooltip();
  });
}

function fillFilterCategories() {
  const type = $("filterType").value;
  const select = $("filterCategory");
  const previous = select.value;
  const names = type === "all"
    ? [...new Set([...CATEGORIES.expense, ...CATEGORIES.income])]
    : CATEGORIES[type];

  select.replaceChildren(new Option("All categories", "all"), ...names.map((n) => new Option(n, n)));
  select.value = names.includes(previous) ? previous : "all";
}

function resetFilters() {
  $("search").value = "";
  $("filterType").value = "all";
  fillFilterCategories();
  $("filterCategory").value = "all";
}

function renderTransactions() {
  const search = $("search").value.trim().toLowerCase();
  const type = $("filterType").value;
  const category = $("filterCategory").value;
  const allTime = $("allTime").checked;
  const filtering = search !== "" || type !== "all" || category !== "all";

  // Balance after each transaction, like a bank passbook.
  const balanceAfter = {};
  let running = 0;
  byDate(state.transactions).forEach((t) => {
    running += t.type === "income" ? t.amount : -t.amount;
    balanceAfter[t.id] = running;
  });

  const source = allTime ? state.transactions : inMonth(selectedMonth);
  const shown = byDate(source)
    .reverse()
    .filter((t) =>
      (type === "all" || t.type === type) &&
      (category === "all" || t.category === category) &&
      (search === "" || `${t.note} ${t.category}`.toLowerCase().includes(search))
    );

  $("clearFilters").hidden = !filtering;
  const monthEntries = inMonth(selectedMonth);
  const deleteMonthBtn = $("deleteMonthBtn");
  deleteMonthBtn.hidden = monthEntries.length === 0;
  if (monthEntries.length > 0) {
    const shortLabel = monthName(selectedMonth, { month: "short" });
    deleteMonthBtn.textContent = `Delete all (${shortLabel})`;
    deleteMonthBtn.setAttribute("aria-label", `Delete all ${monthEntries.length} entries in ${monthName(selectedMonth)}`);
  }
  const sum = totals(shown);
  const scope = allTime ? "all months" : monthName(selectedMonth);
  $("listSummary").textContent =
    `${shown.length} ${shown.length === 1 ? "entry" : "entries"} in ${scope}. ` +
    `In ${formatMoney(sum.income)}, out ${formatMoney(sum.expense)}.`;

  $("txList").replaceChildren(...shown.map((t) => transactionRow(t, balanceAfter[t.id])));

  $("emptyList").hidden = shown.length > 0;
  $("emptyList").textContent = filtering
    ? "No transactions match these filters."
    : "No transactions yet. Use the form to add your first one.";
}

function transactionRow(t, balance) {
  const item = el("li", t.id === editingId ? "tx editing" : "tx");
  const [year, month, day] = t.date.split("-").map(Number);

  const date = el("div", "tx-date");
  const monthText = new Date(year, month - 1, day).toLocaleDateString("en-IN", { month: "short" });
  date.append(el("b", "", String(day)), document.createTextNode(
    $("allTime").checked ? `${monthText} \u2019${String(year).slice(2)}` : monthText
  ));

  const main = el("div", "tx-main");
  main.append(
    el("div", "tx-title", t.note || t.category),
    el("div", "tx-meta", `${t.category} \u00B7 ${t.type === "income" ? "Income" : "Expense"}`)
  );

  const amount = el("div", "tx-amount");
  amount.append(
    el("strong", t.type, `${t.type === "income" ? "+" : "\u2212"}${formatMoney(t.amount)}`),
    el("span", "", `Bal. ${formatMoney(balance)}`)
  );

  const actions = el("div", "tx-actions");
  const edit = el("button", "", "Edit");
  edit.type = "button";
  edit.setAttribute("aria-label", `Edit ${t.note || t.category}`);
  edit.addEventListener("click", () => startEdit(t.id));
  const remove = el("button", "delete", "Delete");
  remove.type = "button";
  remove.setAttribute("aria-label", `Delete ${t.note || t.category}`);
  remove.addEventListener("click", () => deleteTransaction(t.id));
  actions.append(edit, remove);

  item.append(date, main, amount, actions);
  return item;
}

/* ========== Form ========== */
function selectedType() {
  return $("typeIncome").checked ? "income" : "expense";
}

function fillFormCategories() {
  const select = $("category");
  const previous = select.value;
  const names = CATEGORIES[selectedType()];
  select.replaceChildren(...names.map((n) => new Option(n, n)));
  if (names.includes(previous)) select.value = previous;
}

function updateSubmitLabel() {
  $("submitBtn").textContent = editingId ? "Save changes" : `Add ${selectedType()}`;
}

function clearErrors() {
  ["amount", "date"].forEach((field) => {
    $(field).removeAttribute("aria-invalid");
    $(`${field}Error`).textContent = "";
  });
}

function showError(field, message) {
  $(field).setAttribute("aria-invalid", "true");
  $(`${field}Error`).textContent = message;
}

function resetForm() {
  editingId = null;
  $("amount").value = "";
  $("note").value = "";
  $("date").value = todayISO();
  $("formTitle").textContent = "Add transaction";
  $("cancelEdit").hidden = true;
  clearErrors();
  updateSubmitLabel();
}

function startEdit(id) {
  const t = state.transactions.find((item) => item.id === id);
  if (!t) return;
  editingId = id;
  $(t.type === "income" ? "typeIncome" : "typeExpense").checked = true;
  fillFormCategories();
  $("amount").value = t.amount / 100;
  $("category").value = t.category;
  $("date").value = t.date;
  $("note").value = t.note;
  $("formTitle").textContent = "Edit transaction";
  $("cancelEdit").hidden = false;
  clearErrors();
  updateSubmitLabel();
  renderTransactions();
  $("formTitle").scrollIntoView({ behavior: "smooth", block: "nearest" });
  $("amount").focus({ preventScroll: true });
}

function handleSubmit(event) {
  event.preventDefault();
  clearErrors();

  const rupees = Number($("amount").value);
  const amount = Math.round(rupees * 100);
  const date = $("date").value;
  let valid = true;

  if (!(amount > 0)) {
    showError("amount", "Enter an amount greater than 0.");
    valid = false;
  } else if (rupees > 1e10) {
    showError("amount", "That amount is too large.");
    valid = false;
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date < "2000-01-01") {
    showError("date", "Choose a date from 2000 onwards.");
    valid = false;
  }
  if (!valid) {
    document.querySelector('[aria-invalid="true"]').focus();
    return;
  }

  const type = selectedType();
  const entry = {
    id: editingId || newId(),
    type,
    amount,
    category: $("category").value,
    date,
    note: $("note").value.trim()
  };

  let message;
  if (editingId) {
    state.transactions = state.transactions.map((t) => (t.id === editingId ? entry : t));
    message = "Changes saved";
  } else {
    message = type === "income" ? "Income added" : "Expense added";
    if (state.isExample) {
      state = { transactions: [], isExample: false };
      lastDeleted = null;
      message += ". Example entries removed.";
    }
    state.transactions.push(entry);
  }

  selectedMonth = date.slice(0, 7);
  resetFilters();
  resetForm();
  save();
  render();
  showToast(message);
}

function deleteTransaction(id) {
  const index = state.transactions.findIndex((t) => t.id === id);
  if (index === -1) return;
  lastDeleted = {
    entries: [{ item: state.transactions[index], index }],
    wasExample: state.isExample,
    restoredText: "Transaction restored"
  };
  state.transactions.splice(index, 1);
  if (state.transactions.length === 0) state.isExample = false;
  if (editingId === id) resetForm();
  save();
  render();
  showToast("Transaction deleted", true);
}

function deleteMonthTransactions() {
  const removed = [];
  const kept = [];
  state.transactions.forEach((t, index) => {
    if (t.date.startsWith(selectedMonth)) {
      removed.push({ item: t, index });
    } else {
      kept.push(t);
    }
  });
  if (removed.length === 0) return;

  lastDeleted = {
    entries: removed,
    wasExample: state.isExample,
    restoredText: `${removed.length} ${removed.length === 1 ? "entry" : "entries"} restored`
  };
  const removedIds = new Set(removed.map((r) => r.item.id));
  if (editingId && removedIds.has(editingId)) resetForm();

  state.transactions = kept;
  if (state.transactions.length === 0) state.isExample = false;
  save();
  render();
  showToast(
    `Deleted ${removed.length} ${removed.length === 1 ? "entry" : "entries"} in ${monthName(selectedMonth)}`,
    true
  );
}

function undoDelete() {
  if (!lastDeleted) return;
  lastDeleted.entries
    .slice()
    .sort((a, b) => a.index - b.index)
    .forEach(({ item, index }) => {
      state.transactions.splice(index, 0, item);
    });
  state.isExample = lastDeleted.wasExample;
  const msg = lastDeleted.restoredText || "Restored";
  lastDeleted = null;
  save();
  render();
  showToast(msg);
}

function showToast(message, canUndo = false) {
  clearTimeout(toastTimer);
  $("toastText").textContent = message;
  $("toastAction").hidden = !canUndo;
  $("toast").hidden = false;
  toastTimer = setTimeout(() => { $("toast").hidden = true; }, canUndo ? 7000 : 3000);
}

/* ========== Events ========== */
function init() {
  loadTheme();
  applyTheme();
  load();
  fillFormCategories();
  fillFilterCategories();
  resetForm();

  // Theme controls
  $("themeToggle").addEventListener("click", () => {
    themeState.mode = effectiveThemeMode() === "dark" ? "light" : "dark";
    saveTheme();
    applyTheme();
  });

  document.querySelectorAll(".swatch-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      themeState.palette = btn.dataset.palette;
      saveTheme();
      applyTheme();
    });
  });

  window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => {
    if (!themeState.mode) applyTheme();
  });

  // Chart column controls
  document.querySelectorAll("[data-chart-mode]").forEach((btn) => {
    btn.addEventListener("click", () => {
      chartMode = btn.dataset.chartMode;
      renderTrendChart(todayISO().slice(0, 7));
    });
  });

  $("toggleValues").addEventListener("click", () => {
    showBarValues = !showBarValues;
    renderTrendChart(todayISO().slice(0, 7));
  });

  document.querySelectorAll(".legend-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const series = btn.dataset.series;
      const other = series === "income" ? "expense" : "income";
      if (seriesVisible[series] && !seriesVisible[other]) {
        // Clicking the sole active series restores both
        seriesVisible.income = true;
        seriesVisible.expense = true;
      } else {
        seriesVisible[series] = !seriesVisible[series];
      }
      renderTrendChart(todayISO().slice(0, 7));
    });
  });

  // Form & navigation
  $("txForm").addEventListener("submit", handleSubmit);
  $("cancelEdit").addEventListener("click", () => {
    resetForm();
    renderTransactions();
  });

  ["typeExpense", "typeIncome"].forEach((id) => {
    $(id).addEventListener("change", () => {
      fillFormCategories();
      updateSubmitLabel();
    });
  });

  $("prevMonth").addEventListener("click", () => {
    selectedMonth = shiftMonth(selectedMonth, -1);
    render();
  });
  $("nextMonth").addEventListener("click", () => {
    selectedMonth = shiftMonth(selectedMonth, 1);
    render();
  });
  $("thisMonth").addEventListener("click", () => {
    selectedMonth = todayISO().slice(0, 7);
    render();
  });

  $("search").addEventListener("input", renderTransactions);
  $("filterType").addEventListener("change", () => {
    fillFilterCategories();
    render();
  });
  $("filterCategory").addEventListener("change", render);
  $("allTime").addEventListener("change", renderTransactions);
  $("deleteMonthBtn").addEventListener("click", deleteMonthTransactions);
  $("clearFilters").addEventListener("click", () => {
    resetFilters();
    render();
  });

  $("clearExamples").addEventListener("click", () => {
    state = { transactions: [], isExample: false };
    lastDeleted = null;
    resetForm();
    resetFilters();
    selectedMonth = todayISO().slice(0, 7);
    save();
    render();
    showToast("Example entries removed");
  });

  $("toastAction").addEventListener("click", undoDelete);
  window.addEventListener("scroll", hideTooltip, { passive: true });

  render();
}

init();
