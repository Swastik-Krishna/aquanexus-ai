const scenarios = ["Baseline", "Oxygen drop", "Nitrite spike", "Heat stress"];
let session = false,
  running = false,
  timer,
  scenario = 0,
  stream = [],
  attempt = 0;
const clock = (t) => new Date(t).toLocaleTimeString("en-GB", { hour12: false });
function sample() {
  const step = stream.length + Date.now() / 5000;
  const r = {};
  keys.forEach((k, i) => {
    const base = defaults[k];
    const wave =
      Math.sin(step * 0.25 + i) * 0.04 + (Math.random() - 0.5) * 0.04;
    r[k] = +(base * (1 + wave)).toFixed(k === "plankton" ? 0 : 4);
  });
  r.h2s = Math.random() < 0.05 ? 0.001 : 0;
  if (scenario === 1) {
    r.do = +(2 + Math.random()).toFixed(2);
    r.bod += 6;
  }
  if (scenario === 2) r.nitrite = +(1 + Math.random()).toFixed(2);
  if (scenario === 3) {
    r.temperature += 9;
    r.do -= 2;
  }
  return Object.fromEntries(
    Object.entries(r).map(([k, v]) => [
      k,
      +v.toFixed(k === "ammonia" || k === "h2s" ? 3 : 2),
    ]),
  );
}
function pause() {
  clearTimeout(timer);
  running = false;
  attempt++;
  controls();
}
function exitSim() {
  pause();
  session = false;
  selection = null;
  render();
}
async function tick() {
  if (!running) return;
  if (document.hidden || modal.open) {
    timer = setTimeout(tick, 1000);
    return;
  }
  const ticket = ++attempt;
  const r = sample();
  try {
    const result = await post("/predict", r);
    if (ticket !== attempt) return;
    stream.push({ r, result, time: Date.now(), scenario: scenarios[scenario] });
    if (stream.length > 120) stream.shift();
    session = true;
    render();
    timer = setTimeout(tick, 5000);
  } catch {
    if (ticket !== attempt) return;
    pause();
    $("#simStatus").textContent = "Prediction failed. Retry to continue.";
  }
}
function toggleSim() {
  if (running) return pause();
  running = true;
  selection = null;
  controls();
  tick();
}
function controls() {
  const panel = $("#sim");
  panel.hidden = !demo;
  if (!demo) return;
  if (!panel.childElementCount) {
    panel.innerHTML = `<div class="row wrap"><h3>Sensor simulator</h3><select aria-label="Simulation scenario" id="scenario">${scenarios.map((s, i) => '<option value="' + i + '">' + s + "</option>").join("")}</select><small id="simStatus" aria-live="polite"></small><div class="push"></div><button id="exitSim">Demo history</button><button id="toggleSim" class="primary"></button></div>`;
    $("#scenario").onchange = (e) => {
      scenario = +e.target.value;
      if (running) {
        clearTimeout(timer);
        tick();
      }
    };
    $("#toggleSim").onclick = toggleSim;
    $("#exitSim").onclick = exitSim;
  }
  $("#simStatus").textContent = session
    ? (running ? "Running" : "Paused") +
      " · " +
      stream.length +
      " samples · " +
      clock(stream.at(-1).time)
    : running
      ? "Classifying…"
      : "14 virtual sensors · 5 sec";
  $("#exitSim").hidden = !session;
  $("#toggleSim").textContent = running
    ? "Pause"
    : stream.length
      ? "Resume simulation"
      : "Start simulation";
  $("#toggleSim").hidden = page !== 0;
  $("#scenario").hidden = page !== 0;
  if (page !== 0 && !session) panel.hidden = true;
}
