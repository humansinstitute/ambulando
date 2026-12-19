import { renderChartCard, escapeHtml, getLocalDateString, formatDuration } from "./charts.js";
// Results panel for Daily Tracker

import { elements as el, show, hide } from "./dom.js";
import { decryptEntry } from "./entryCrypto.js";
import { state } from "./state.js";
import { getCurrentTab } from "./tabs.js";

let measures = [];
let historyData = [];
let chartData = []; // Data for charts (30 days)
let isLoading = false;
let hasMore = true;
let currentView = "charts"; // "history" or "charts"
const PAGE_SIZE = 50;
const CHART_DAYS = 30;

export async function initResults() {
  if (!state.session) return;

  // Wire up load more button
  el.loadMoreResultsBtn?.addEventListener("click", loadMoreResults);

  // Wire up view toggle
  el.resultsViewToggle?.addEventListener("click", handleViewToggle);

  // Listen for tab switches
  window.addEventListener("tab-switched", (e) => {
    if (e.detail.tab === "results") {
      if (currentView === "charts") {
        void loadChartData();
      } else {
        void loadResults();
      }
    }
  });

  // Listen for measures changes
  window.addEventListener("measures-changed", () => {
    void loadMeasures();
  });

  await loadMeasures();

  // If already on results tab, load data now (event already fired before listener was set up)
  if (getCurrentTab() === "results") {
    if (currentView === "charts") {
      void loadChartData();
    } else {
      void loadResults();
    }
  }
}

function handleViewToggle(e) {
  const btn = e.target.closest("[data-results-view]");
  if (!btn) return;

  const view = btn.dataset.resultsView;
  if (view === currentView) return;

  currentView = view;

  // Update button states
  el.resultsViewToggle?.querySelectorAll(".results-view-btn").forEach((b) => {
    b.classList.toggle("active", b.dataset.resultsView === view);
  });

  // Toggle views
  if (view === "history") {
    show(el.resultsHistoryView);
    hide(el.resultsChartsView);
    void loadResults();
  } else {
    hide(el.resultsHistoryView);
    show(el.resultsChartsView);
    void loadChartData();
  }
}

async function loadMeasures() {
  if (!state.session) return;

  try {
    const response = await fetch("/api/measures");
    if (!response.ok) throw new Error("Failed to fetch measures");

    const data = await response.json();
    const rawMeasures = data.measures || [];

    // Decrypt measure names and configs
    measures = await decryptMeasures(rawMeasures);
  } catch (err) {
    console.error("Failed to load measures:", err);
    measures = [];
  }
}

// Decrypt measure names and config fields
async function decryptMeasures(rawMeasures) {
  const decrypted = [];

  for (const m of rawMeasures) {
    try {
      // Try to decrypt name
      let name = m.name;
      try {
        const decryptedName = await decryptEntry(m.name);
        if (decryptedName && typeof decryptedName === "string") {
          name = decryptedName;
        }
      } catch (_err) {
        // If decryption fails, keep original (plaintext) name
      }

      // Try to decrypt config if present
      let config = m.config;
      if (m.config) {
        try {
          const decryptedConfig = await decryptEntry(m.config);
          if (decryptedConfig && typeof decryptedConfig === "string") {
            config = decryptedConfig;
          }
        } catch (_err) {
          // If decryption fails, keep as-is
        }
      }

      decrypted.push({ ...m, name, config });
    } catch (err) {
      console.error(`Failed to process measure ${m.id}:`, err);
      decrypted.push({ ...m, name: "[Unable to decrypt]" });
    }
  }

  return decrypted;
}

async function loadResults(reset = true) {
  if (!state.session || isLoading) return;

  if (reset) {
    historyData = [];
    hasMore = true;
    hide(el.resultsLoadMore);
    if (el.resultsList) {
      el.resultsList.innerHTML = '<p class="results-loading">Loading...</p>';
    }
  }

  isLoading = true;

  try {
    const response = await fetch(`/tracking?limit=${PAGE_SIZE}`);
    if (!response.ok) throw new Error("Failed to fetch tracking data");

    const data = await response.json();
    const records = data.data || [];

    // Decrypt values where needed
    for (const record of records) {
      const measure = measures.find((m) => m.id === record.measure_id);
      if (!measure) continue;

      let value = record.value;
      if (measure.encrypted && value) {
        try {
          value = await decryptEntry(value);
        } catch (err) {
          console.error("Failed to decrypt:", err);
          value = "[Unable to decrypt]";
        }
      }

      // Parse JSON value if applicable
      try {
        value = JSON.parse(value);
      } catch (_err) {
        // Keep as string if not JSON
      }

      historyData.push({
        ...record,
        decryptedValue: value,
        measureName: measure.name,
        measureType: measure.type,
      });
    }

    hasMore = records.length >= PAGE_SIZE;
    renderResults();

    if (hasMore) {
      show(el.resultsLoadMore);
    } else {
      hide(el.resultsLoadMore);
    }
  } catch (err) {
    console.error("Failed to load results:", err);
    if (el.resultsList && historyData.length === 0) {
      el.resultsList.innerHTML = '<p class="results-empty">Failed to load history.</p>';
    }
  } finally {
    isLoading = false;
  }
}

async function loadMoreResults() {
  await loadResults(false);
}

function renderResults() {
  if (!el.resultsList) return;

  if (historyData.length === 0) {
    el.resultsList.innerHTML = '<p class="results-empty">No tracking data yet. Start tracking on the Track tab.</p>';
    return;
  }

  // Group by date
  const byDate = new Map();
  for (const record of historyData) {
    const date = record.recorded_at.slice(0, 10); // YYYY-MM-DD
    if (!byDate.has(date)) {
      byDate.set(date, []);
    }
    byDate.get(date).push(record);
  }

  // Sort dates descending
  const sortedDates = Array.from(byDate.keys()).sort((a, b) => b.localeCompare(a));

  // Render each date group
  const html = sortedDates
    .map((date) => {
      const records = byDate.get(date);
      const dateLabel = formatHistoryDate(date);

      const entriesHtml = records
        .map((record) => {
          const valueDisplay = formatValue(record.decryptedValue, record.measureType);
          return `
            <div class="results-entry">
              <span class="results-entry-name">${escapeHtml(record.measureName)}</span>
              <span class="results-entry-value ${valueDisplay.className}">${valueDisplay.text}</span>
            </div>
          `;
        })
        .join("");

      return `
        <div class="results-day">
          <h3 class="results-date">${dateLabel}</h3>
          <div class="results-entries">
            ${entriesHtml}
          </div>
        </div>
      `;
    })
    .join("");

  el.resultsList.innerHTML = html || '<p class="results-empty">No tracking data yet.</p>';
}

function formatValue(value, type) {
  if (value === null || value === undefined || value === "") {
    return { text: "-", className: "" };
  }

  switch (type) {
    case "number":
      return { text: String(value), className: "" };

    case "text":
      const text = String(value).slice(0, 50);
      return { text: text + (String(value).length > 50 ? "..." : ""), className: "" };

    case "goodbad":
      if (value === "good" || value === 1 || value === "1") {
        return { text: "+", className: "good" };
      }
      if (value === "bad" || value === -1 || value === "-1") {
        return { text: "-", className: "bad" };
      }
      return { text: "-", className: "" };

    case "goodfine":
      if (value === "good" || value === 1 || value === "1") {
        return { text: "+", className: "good" };
      }
      if (value === "fine" || value === 0 || value === "0") {
        return { text: "~", className: "fine" };
      }
      if (value === "bad" || value === -1 || value === "-1") {
        return { text: "-", className: "bad" };
      }
      return { text: "-", className: "" };

    case "time":
      if (typeof value === "object") {
        if (value.duration) {
          return { text: formatDuration(value.duration), className: "duration" };
        }
        if (value.start && !value.end) {
          return { text: "Running...", className: "duration" };
        }
      }
      return { text: "-", className: "" };

    case "options":
      return { text: escapeHtml(String(value)), className: "option-value" };

    case "rating":
      const rating = parseInt(value, 10);
      if (rating >= 1 && rating <= 10) {
        return { text: `${rating}/10`, className: "rating-value" };
      }
      return { text: "-", className: "" };

    default:
      return { text: String(value), className: "" };
  }
}

function formatHistoryDate(dateStr) {
  const [year, month, day] = dateStr.split("-").map(Number);
  const date = new Date(year, month - 1, day);

  const today = new Date();
  const todayStr = getLocalDateString(today);

  const yesterday = new Date(today);
  yesterday.setDate(yesterday.getDate() - 1);
  const yesterdayStr = getLocalDateString(yesterday);

  if (dateStr === todayStr) {
    return "Today";
  }
  if (dateStr === yesterdayStr) {
    return "Yesterday";
  }

  const options = { weekday: "long", month: "long", day: "numeric" };
  return date.toLocaleDateString("en-US", options);
}

// ============================================================
// Charts View
// ============================================================

async function loadChartData() {
  if (!state.session || isLoading) return;

  isLoading = true;

  if (el.chartsList) {
    el.chartsList.innerHTML = '<p class="charts-loading">Loading charts...</p>';
  }

  try {
    // Calculate date range for last 30 days
    const endDate = new Date();
    const startDate = new Date();
    startDate.setDate(startDate.getDate() - CHART_DAYS);

    const startStr = getLocalDateString(startDate);
    const endStr = getLocalDateString(new Date(endDate.getTime() + 86400000)); // +1 day for inclusive

    const response = await fetch(`/tracking?start=${startStr}&end=${endStr}`);
    if (!response.ok) throw new Error("Failed to fetch chart data");

    const data = await response.json();
    const records = data.data || [];

    chartData = [];

    // Decrypt and process
    for (const record of records) {
      const measure = measures.find((m) => m.id === record.measure_id);
      if (!measure) continue;

      let value = record.value;
      if (measure.encrypted && value) {
        try {
          value = await decryptEntry(value);
        } catch (err) {
          console.error("Failed to decrypt:", err);
          continue;
        }
      }

      try {
        value = JSON.parse(value);
      } catch (_err) {
        // Keep as string
      }

      chartData.push({
        ...record,
        decryptedValue: value,
        measureId: measure.id,
        measureName: measure.name,
        measureType: measure.type,
      });
    }

    renderCharts();
  } catch (err) {
    console.error("Failed to load chart data:", err);
    if (el.chartsList) {
      el.chartsList.innerHTML = '<p class="charts-empty">Failed to load charts.</p>';
    }
  } finally {
    isLoading = false;
  }
}

function renderCharts() {
  if (!el.chartsList) return;

  if (measures.length === 0) {
    el.chartsList.innerHTML = '<p class="charts-empty">No measures defined. Add some in the Measures tab.</p>';
    return;
  }

  // Group chart data by measure
  const dataByMeasure = new Map();
  for (const record of chartData) {
    if (!dataByMeasure.has(record.measureId)) {
      dataByMeasure.set(record.measureId, []);
    }
    dataByMeasure.get(record.measureId).push(record);
  }

  // Render a chart card for each measure
  const html = measures
    .map((measure) => {
      const data = dataByMeasure.get(measure.id) || [];
      return renderChartCard(measure, data);
    })
    .join("");

  el.chartsList.innerHTML = html || '<p class="charts-empty">No measures to chart.</p>';
}
