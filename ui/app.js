const $ = (s) => document.querySelector(s);
const icon = (n) =>
  icons[n]
    ? '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
      icons[n] +
      "</svg>"
    : "";
const fields = {
  do: ["Dissolved oxygen", "mg/L", "bubbles"],
  temperature: ["Water temperature", "°C", "thermometer"],
  ph: ["pH level", "", "activity"],
  ammonia: ["Ammonia", "mg/L", "flask-conical"],
  turbidity: ["Secchi depth", "cm", "waves"],
  nitrite: ["Nitrite", "mg/L", "droplet"],
  bod: ["Oxygen demand", "mg/L"],
  co2: ["Carbon dioxide", "mg/L"],
  alkalinity: ["Alkalinity", "mg/L"],
  hardness: ["Hardness", "mg/L"],
  calcium: ["Calcium", "mg/L"],
  phosphorus: ["Phosphorus", "mg/L"],
  h2s: ["Hydrogen sulfide", "mg/L"],
  plankton: ["Plankton", "count/L"],
};
const keys = Object.keys(fields),
  day = 86400000,
  ranges = { Day: 1, Week: 7, Month: 30, Quarter: 90, Year: 365 };
const pages = ["Overview", "Readings", "AI advisory"],
  modes = ["rows-2", "grid-2x2", "grid-3x2"];
let charts = [],
  page = 0,
  layout = 0,
  period = "Week",
  tab = 0,
  from,
  to,
  selection,
  version = 0,
  meta;
const fmt = (t, h = false) =>
  new Date(t).toLocaleString(
    "en-GB",
    h
      ? { hour: "2-digit", minute: "2-digit" }
      : { day: "numeric", month: "short" },
  );
const stamp = (t) => fmt(t) + " " + (session ? clock(t) : fmt(t, true));
const iso = (t) =>
  new Date(t - new Date(t).getTimezoneOffset() * 60000)
    .toISOString()
    .slice(0, 10);
const esc = (v) =>
  String(v)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
const modal = $("#modal"),
  box = $("#body");
const defaults = {
  temperature: 27.6,
  turbidity: 38,
  do: 6.8,
  bod: 2.5,
  co2: 6,
  ph: 7.4,
  alkalinity: 98,
  hardness: 122,
  calcium: 65,
  ammonia: 0.03,
  nitrite: 0.08,
  phosphorus: 0.8,
  h2s: 0,
  plankton: 3700,
};
let saved = JSON.parse(localStorage[storageKey()] || "[]"),
  demo = !saved.length && !localStorage.aquaActive;
const now = Date.now();
const simulated = Array.from({ length: 365 }, (_, i) => {
  const n = 364 - i,
    w = Math.sin(i * 0.87),
    v = Math.cos(i * 0.51);
  return {
    time: now - n * day,
    r: {
      ...defaults,
      do: +(
        [7.28, 6.91, 5.84, 6.45, 7.07, 6.72, 6.18][n] ?? 5.8 + w + v
      ).toFixed(2),
      temperature:
        [27.8, 26.4, 27.1, 28.3, 26.7, 27.4, 25.9][n] ??
        +(27 + 2 * v).toFixed(1),
      ph: +(7.5 + 0.4 * w).toFixed(2),
      ammonia: +(0.04 + 0.02 * v).toFixed(3),
      bod: +(3 + 2 * w).toFixed(2),
      nitrite: +(0.15 + 0.1 * v).toFixed(2),
      turbidity: Math.round(40 + 12 * w),
    },
  };
});
for (let i = 1; i <= 7; i++)
  simulated.splice(-1, 0, {
    time: now - (8 - i) * 3 * 3600000,
    r: {
      ...defaults,
      do: +(6.3 + Math.sin(i * 0.9)).toFixed(2),
      temperature: 26 + i * 0.3,
    },
  });
function rows() {
  if (session) return stream;
  const data = demo ? simulated : saved;
  return data.filter((o) =>
    period === "Custom"
      ? iso(o.time) >= from && iso(o.time) <= to
      : o.time > Date.now() - ranges[period] * day,
  );
}
function btn(title, ico, fn, active = false, label = "") {
  return `<button title="${title}" aria-label="${title}" onclick="${fn}" class="${active ? "active" : ""}">${icon(ico)}${label}</button>`;
}
function popup(title, content) {
  modal.innerHTML =
    `<div class="row"><h2>${title}</h2><div class="push"></div>${btn("Close", "x", "modal.close()")}</div>` +
    content;
  modal.showModal();
}
function theme() {
  document.body.classList.toggle("dark");
  render();
}
function go(p) {
  if (p !== 0) pause();
  page = p;
  selection = null;
  render();
  window.scrollTo(0, 0);
}
function setPeriod(s) {
  period = s;
  selection = null;
  render();
}
function info() {
  popup(
    "AquaNexus AI",
    `<p>Intelligent Aquaculture Monitoring and Advisory System</p><p>${meta?.source === "uploaded" ? "Workbook model · " + meta.rows + " usable rows · " + meta.excluded_rows + " excluded · " + meta.test_rows + " holdout samples · " + (100 * meta.accuracy).toFixed(2) + "% holdout accuracy." : "Model source: " + esc(meta?.source || "loading")}</p><p>Research only. Predictions and illustrative thresholds require local verification. Check alerts even when the overall class looks favorable.</p><p>When Groq is configured, generating advice sends the readings and model results to Groq.</p><br><button onclick="theme();modal.close()">Toggle theme</button>`,
  );
}
function custom() {
  popup(
    "Custom range",
    `<form id="dates"><p>Include readings from both dates.</p><div class="stack two"><label>From<input required type="date" value="${from || iso(now - 6 * day)}"></label><label>Through<input required type="date" value="${to || iso(now)}"></label></div><button class="primary">Apply dates</button></form>`,
  );
  $("#dates").onsubmit = (e) => {
    e.preventDefault();
    const [a, b] = e.target.querySelectorAll("input");
    if (a.value > b.value) {
      b.setCustomValidity("Choose an end date on or after the start");
      b.reportValidity();
      b.oninput = () => b.setCustomValidity("");
      a.oninput = b.oninput;
      return;
    }
    from = a.value;
    to = b.value;
    modal.close();
    setPeriod("Custom");
  };
}
function tools() {
  if (session)
    return (
      '<div class="tools"><small>Simulated · ' +
      stream.at(-1).scenario +
      ' · latest 120 samples max</small><div class="push"></div>' +
      btn("Export CSV", "download", "downloadCSV()", false, "Export") +
      (page === 0
        ? '<div class="group">' +
          modes
            .map((m, i) =>
              btn(
                ["Charts", "Two columns", "Summary"][i],
                m,
                "layout=" + i + ";render()",
                layout === i,
              ),
            )
            .join("") +
          "</div>"
        : "") +
      "</div>"
    );
  return `<div class="tools"><div class="group">${Object.keys(ranges)
    .map((k) => btn(k, "", "setPeriod('" + k + "')", period === k, k))
    .join("")}</div>
 ${btn("Custom range", "calendar-days", "custom()", period === "Custom", period === "Custom" ? from + " – " + to : "Custom range")}
 <div class="push"></div>${btn("Export CSV", "download", "downloadCSV()", false, "Export")}
 ${page === 0 ? '<div class="group">' + modes.map((m, i) => btn(["Charts", "Two columns", "Summary"][i], m, "layout=" + i + ";render()", layout === i)).join("") + "</div>" : ""}</div>`;
}
function downloadCSV() {
  const text = [
    "timestamp,source," + keys.join(","),
    ...rows().map((o) =>
      [
        new Date(o.time).toISOString(),
        session ? "simulation-" + o.scenario : demo ? "sample" : "manual",
        ...keys.map((k) => o.r[k]),
      ].join(","),
    ),
  ].join("\n");
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([text], { type: "text/csv" }));
  a.download = "AquaNexus-" + period + ".csv";
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
function add() {
  popup(
    "Add water reading",
    `<p>Saving to <b>${esc(ponds[activePond])}</b>. Enter all 14 measurements. ${account ? "Saved to your account." : "Saved locally on this device."}</p><form id="form"><div class="stack two">${keys.map((k) => `<label>${fields[k][0]} ${fields[k][1]}<input type="number" name="${k}" required min="0" max="${k === "ph" ? 14 : k === "temperature" ? 60 : 1e9}" step="any"></label>`).join("")}</div><div class="row wrap"><button class="primary">Save & classify</button><button type="button" id="reuse">Use last reading</button></div><p class="error"></p></form>`,
  );
  const f = $("#form");
  $("#reuse").disabled = !saved.length;
  $("#reuse").onclick = () =>
    keys.forEach((k) => (f.elements[k].value = saved.at(-1).r[k]));
  f.onsubmit = async (e) => {
    e.preventDefault();
    let r = Object.fromEntries(
      [...new FormData(f)].map(([k, v]) => [k, Number(v)]),
    );
    f.querySelector("button").disabled = true;
    try {
      await post("/predict", r);
      if (account) await persist(ponds[activePond], r);
      else {
        let next = [...saved, { time: Date.now(), r }];
        localStorage[storageKey()] = JSON.stringify(next);
        saved = next;
      }
      pause();
      session = false;
      demo = false;
      period = "Week";
      modal.close();
      go(0);
    } catch (err) {
      f.querySelector(".error").textContent =
        err.message ||
        "Unable to classify or save. Check the connection and browser storage.";
      f.querySelector("button").disabled = false;
    }
  };
}
async function post(path, data) {
  let response = await fetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
  if (!response.ok) throw Error("Request failed");
  return response.json();
}
function metric(k, data) {
  const [title, u, i] = fields[k],
    a = data[0].r[k],
    b = data.at(-1).r[k],
    delta = b - a;
  return `<article class="card"><div class="row"><h3>${title}</h3>${icon(i || "droplet")}</div><div class="stat"><span class="value">${b} <span class="unit">${u}</span></span>
 ${data.length > 1 && a ? '<span class="badge ' + (delta < 0 ? "bad" : "") + '">' + icon(delta < 0 ? "arrow-down-right" : "arrow-up-right") + Math.abs((delta / a) * 100).toFixed(1) + "%</span><small>vs. period start</small>" : ""}</div>
 ${layout === 2 ? "" : '<div class="plot"><canvas id="c' + k + '" aria-label="' + title + ' trend"></canvas></div>'}</article>`;
}
function plot(id, labels, values, bar, quality = false) {
  const ctx = $(id).getContext("2d"),
    color = getComputedStyle(document.body);
  const fill = ctx.createLinearGradient(
    0,
    0,
    0,
    ctx.canvas.parentNode.clientHeight,
  );
  fill.addColorStop(0, bar ? "#82c7ff" : "#4b9aff45");
  fill.addColorStop(1, bar ? "#c8eafa99" : "#70adff00");
  const min = Math.min(...values),
    max = Math.max(...values),
    span = Math.max(max - min, max * 0.08, 0.05);
  const floor = quality
    ? 0
    : Math.max(0, Math.floor((min - 0.5 * span) * 10) / 10);
  charts.push(
    new Chart(ctx, {
      type: bar ? "bar" : "line",
      data: {
        labels,
        datasets: [
          {
            data: values,
            borderColor: "#3388ff",
            backgroundColor: quality ? ["#548dff", "#98ccff", "#dbe9fc"] : fill,
            fill: true,
            borderWidth: bar ? 0 : 2.6,
            tension: 0.4,
            pointRadius: values.length === 1 ? 4 : 0,
            pointHoverRadius: 5,
            pointBackgroundColor: "#3388ff",
            maxBarThickness: quality ? 40 : 52,
            borderSkipped: false,
            borderRadius: 28,
          },
        ],
      },
      options: {
        animation: false,
        responsive: true,
        maintainAspectRatio: false,
        interaction: { intersect: false, mode: "index" },
        plugins: {
          legend: { display: false },
          tooltip: {
            displayColors: false,
            callbacks: { label: (i) => i.raw + (quality ? "%" : "") },
          },
        },
        scales: {
          x: {
            grid: { display: false },
            border: { display: false },
            ticks: {
              maxTicksLimit: quality ? 3 : 7,
              maxRotation: 0,
              color: color.getPropertyValue("--muted"),
              font: { size: 11 },
              padding: 9,
            },
          },
          y: {
            min: +floor.toFixed(3),
            max: quality ? 100 : undefined,
            suggestedMax: max + 0.35 * span,
            border: { display: false, dash: [3, 3] },
            ticks: {
              maxTicksLimit: quality ? 3 : 5,
              color: color.getPropertyValue("--muted"),
              font: { size: 11 },
              padding: 8,
              callback: (v) => +v.toFixed(3) + (quality ? "%" : ""),
            },
            grid: { color: color.getPropertyValue("--stroke") },
          },
        },
      },
    }),
  );
}
function overview(data, v) {
  const current = data.at(-1),
    points =
      session || period === "Day" || !demo
        ? data
        : [...new Map(data.map((o) => [iso(o.time), o])).values()];
  const labels = points.map((o) =>
    session
      ? clock(o.time)
      : period === "Day"
        ? fmt(o.time, true)
        : !demo
          ? stamp(o.time)
          : fmt(o.time),
  );
  box.innerHTML += `<div class="grid"><section class="stack ${["", "two", "three"][layout]}">${keys.map((k) => metric(k, points)).join("")}</section><section class="stack side"><article class="card" id="quality">Classifying reading…</article><article class="card" id="details"></article></section></div>`;
  if (layout !== 2)
    keys.forEach((k, i) =>
      plot(
        "#c" + k,
        labels,
        points.map((o) => o.r[k]),
        i % 2,
      ),
    );
  details();
  (current.result
    ? Promise.resolve(current.result)
    : post("/predict", current.r)
  )
    .then((p) => {
      if (v !== version) return;
      $("#quality").innerHTML =
        `<h3>Water quality</h3><div class="stat"><span class="value">${p.class}</span><span class="badge ${p.alerts.length || p.class === "Poor" ? "bad" : ""}">${p.class === "Poor" ? "Review required" : p.alerts.length + " alerts"}</span></div><p>Model scores · ${stamp(current.time)}</p><div class="plot"><canvas id="qualityPlot"></canvas></div>
 ${p.alerts.length ? '<p class="error">' + p.alerts.join(", ") + " · review required</p>" : ""}
 ${p.outside_training_range.length ? "<p>Beyond training range: " + p.outside_training_range.map((x) => fields[x][0]).join(", ") + "</p>" : ""}
 <div class="line"><small>Top model score</small><b>${(100 * p.scores[p.class]).toFixed(2)}%</b></div><button class="link" onclick="go(2)">Advice, SHAP & PDF ${icon("arrow-right")}</button>`;
      plot(
        "#qualityPlot",
        Object.keys(p.scores),
        Object.values(p.scores).map((x) => +(100 * x).toFixed(1)),
        true,
        true,
      );
    })
    .catch(() => {
      if (v === version)
        $("#quality").textContent = "Prediction unavailable. Refresh to retry.";
    });
}
function details() {
  const data = rows(),
    r = data.at(-1).r;
  $("#details").innerHTML =
    '<div class="group">' +
    ["Breakdown", "Recent"]
      .map((t, i) => btn(t, "", "tab=" + i + ";details()", tab === i, t))
      .join("") +
    "</div>" +
    (tab
      ? data
          .slice(-6)
          .reverse()
          .map(
            (o) =>
              `<div class="line">${stamp(o.time)}<b>DO ${o.r.do} mg/L</b></div>`,
          )
          .join("")
      : keys
          .slice(0, 6)
          .map(
            (k) =>
              `<div class="line">${icon(fields[k][2])}${fields[k][0]}<b>${r[k]} ${fields[k][1]}</b></div>`,
          )
          .join("")) +
    '<button class="link" onclick="go(1)">All readings ' +
    icon("arrow-right") +
    "</button>";
}
function historyView(data) {
  box.innerHTML += `<article class="card"><h2>${data.length} readings</h2><p>Select a sample to see all measurements and request advice.</p><div class="scroll"><table><thead><tr><th>Sample</th>${keys
    .slice(0, 6)
    .map((k) => "<th>" + fields[k][0] + "</th>")
    .join("")}<th>Details</th></tr></thead><tbody>${data
    .slice()
    .reverse()
    .map(
      (o, i) =>
        `<tr><td>${stamp(o.time)}</td>${keys
          .slice(0, 6)
          .map((k) => "<td>" + o.r[k] + " " + fields[k][1] + "</td>")
          .join(
            "",
          )}<td>${btn("Inspect reading", "arrow-right", "inspect(" + o.time + ")")}</td></tr>`,
    )
    .join("")}</tbody></table></div></article>`;
}
function inspect(time) {
  const o = rows().find((o) => o.time === time);
  popup(
    stamp(time),
    keys
      .map(
        (k) =>
          `<div class="line">${fields[k][0]}<b>${o.r[k]} ${fields[k][1]}</b></div>`,
      )
      .join("") +
      `<button class="primary" onclick="modal.close();selection=${time};page=2;render()">View advisory</button>`,
  );
}
function advisory(data, v) {
  const o = data.find((o) => o.time === selection) || data.at(-1);
  box.innerHTML += `<article class="card"><div class="row wrap"><h2>Water quality advisory</h2><select class="end" aria-label="Choose sample" onchange="selection=+this.value;render()">${data
    .slice()
    .reverse()
    .map(
      (x) =>
        `<option value="${x.time}" ${x === o ? "selected" : ""}>${stamp(x.time)}</option>`,
    )
    .join(
      "",
    )}</select></div><p>Dissolved oxygen ${o.r.do} mg/L · pH ${o.r.ph} · ${o.r.temperature} °C</p><p>When configured, Groq receives these readings for analysis.</p><br><button class="primary" id="generate">Generate advisory</button><div id="answer"></div><section id="analysis"></section></article>`;
  analysisPanel(o);
  $("#generate").onclick = async (e) => {
    const b = e.currentTarget;
    b.disabled = true;
    b.textContent = "Analyzing…";
    try {
      const { prediction: p, advisory: a } = await post("/advisory", o.r);
      if (version !== v) return;
      $("#answer").innerHTML =
        `<p>${p.class} · ${a.mode === "offline" ? "Offline guidance" : esc(a.mode)}</p>${p.priority_checks.map((c) => '<p class="error">' + esc(c) + "</p>").join("")}<br><div class="stack two">${Object.entries(
          a.plan,
        )
          .map(
            ([k, s], i) =>
              `<div class="card"><h3>0${i + 1} · ${k.replaceAll("_", " ")}</h3><p>${esc(s.action)}</p><small>Source · ${esc(s.source)}</small></div>`,
          )
          .join(
            "",
          )}</div><br><details><summary>Retrieved evidence</summary>${Object.entries(
          a.evidence,
        )
          .map(([k, s]) => "<p>" + k + " · " + esc(s) + "</p>")
          .join(
            "",
          )}<p>${esc(a.reference)}</p></details><p>${esc(p.notice)}</p>`;
    } catch {
      if (v === version)
        $("#answer").textContent = "Unable to generate advice. Please retry.";
    } finally {
      b.disabled = false;
      b.textContent = "Generate advisory";
    }
  };
}
function render() {
  const v = ++version;
  charts.forEach((c) => c.destroy());
  charts = [];
  $("#rail").innerHTML =
    '<button class="logo" title="AquaNexus AI" onclick="go(0)">' +
    icon("waves") +
    "</button>" +
    pages
      .map((t, i) =>
        btn(
          t,
          ["layout-dashboard", "history", "sparkles"][i],
          "go(" + i + ")",
          page === i,
        ),
      )
      .join("") +
    btn("New reading", "plus", "add()") +
    '<div class="push"></div>' +
    btn(
      "Switch theme",
      document.body.classList.contains("dark") ? "sun" : "moon",
      "theme()",
    ) +
    btn("Model information", "info", "info()");
  $("#pages").innerHTML = pages
    .map((t, i) => btn(t, "", "go(" + i + ")", page === i, t))
    .join("");
  $("#source").innerHTML =
    icon("fish") +
    (demo ? "Demo pond" : esc(ponds[activePond])) +
    icon("chevron-down");
  $("#source").onclick = pondPicker;
  $("#add").innerHTML = icon("plus") + "Add reading";
  $("#add").onclick = add;
  $("#add").ariaLabel = "Add reading";
  accountBar();
  controls();
  box.innerHTML = tools();
  const data = rows();
  if (!data.length)
    box.innerHTML +=
      '<article class="card"><h2>No readings in this period</h2><p>Change the date range or add a reading.</p><br><button onclick="add()">Add reading</button></article>';
  else [overview, historyView, advisory][page](data, v);
  box.insertAdjacentHTML(
    "beforeend",
    '<button class="flat notice" onclick="info()">' +
      icon("info") +
      (demo
        ? "Simulated readings"
        : account
          ? "Saved to account"
          : "Saved in this browser") +
      " · Research only</button>",
  );
}
fetch("/model")
  .then((r) => r.json())
  .then((m) => (meta = m));
loadAccount();
