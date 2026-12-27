let account = null;
async function api(path, data) {
  const res = await fetch("/account/" + path, {
    headers: { "X-Aqua": "1", "Content-Type": "application/json" },
    method: data ? "POST" : "GET",
    body: data ? JSON.stringify(data) : undefined,
    cache: "no-store",
  });
  const json = await res.json();
  if (!res.ok)
    throw Error(
      typeof json.detail === "string"
        ? json.detail
        : "Check your input and try again.",
    );
  return json;
}
async function loadAccount() {
  try {
    const state = await api("state");
    if (state.username) {
      account = state;
      ponds = account.ponds.map((p) => p.name);
      activePond = Number(sessionStorage["selected-" + account.username] || 0);
      if (!ponds[activePond]) activePond = 0;
      saved = account.ponds[activePond].rows;
      demo = false;
    }
  } catch {
    $("#sync").textContent = "Account connection unavailable. Guest mode.";
  }
  render();
}
async function persist(pond, reading) {
  const result = await api("append", {
    pond,
    reading,
    username: account.username,
    revision: account.revision,
  });
  account.revision = result.revision;
  if (reading) account.ponds[activePond].rows.push(result.entry);
  else account.ponds.push({ name: pond, rows: [] });
}
function auth(register = false) {
  if (account) {
    popup(
      "Signed in as " + esc(account.username),
      '<p>Ponds and manual readings are saved in PostgreSQL. Refresh to load edits from another device.</p><button class="primary notice" id="out">Sign out</button><p class="error"></p>',
    );
    $("#out").onclick = async () => {
      try {
        await api("logout", {});
        location.reload();
      } catch {
        modal.querySelector(".error").textContent = "Sign out failed. Retry.";
      }
    };
    return;
  }
  popup(
    register ? "Create account" : "Sign in",
    `<p>Sync your ponds across devices. Guest readings stay in this browser.</p><form id="login" class="stack notice">
 <label>Username<input required name="username" autocomplete="username" pattern="[a-zA-Z0-9_\\-]{3,32}" placeholder="3–32 letters, numbers, _ or -"></label>
 <label>Password<input required type="password" minlength="10" maxlength="128" name="password" autocomplete="${register ? "new" : "current"}-password" placeholder="At least 10 characters"></label>
 <button class="primary">${register ? "Create account" : "Sign in"}</button><button type="button" class="flat" onclick="auth(${!register})">${register ? "Already registered? Sign in" : "Create an account"}</button><span role="alert" class="error"></span></form>`,
  );
  $("#login").onsubmit = async (e) => {
    e.preventDefault();
    const f = e.currentTarget;
    f.querySelector("button").disabled = true;
    try {
      await api(
        register ? "register" : "login",
        Object.fromEntries(new FormData(f)),
      );
      location.reload();
    } catch (err) {
      f.querySelector(".error").textContent = err.message;
      f.querySelector("button").disabled = false;
    }
  };
}
function reportAlerts() {
  const list = rows().slice(-100).reverse();
  popup(
    "Notification centre",
    "<p>Selected pond · last " +
      list.length +
      ' readings in this period. Alerts are calculated when opened.</p><div id="inbox">Checking…</div>',
  );
  const inbox = $("#inbox");
  if (!list.length) {
    inbox.textContent = "No readings in this period.";
    return;
  }
  post(
    "/batch",
    list.map((o) => o.r),
  )
    .then((results) => {
      inbox.innerHTML =
        results
          .map((p, i) =>
            p.alerts.length || p.class === "Poor"
              ? `<button class="line pond" onclick="inspect(${list[i].time})"><span>${stamp(list[i].time)}</span><b>${p.class} · ${p.alerts.join(", ") || "Review result"}</b></button>`
              : "",
          )
          .join("") || "<p>No flagged readings.</p>";
    })
    .catch(() => (inbox.textContent = "Cannot load alerts. Please retry."));
}
function forecast() {
  const data = rows().slice(-24);
  const unit = session ? 1000 : 3600000;
  const steps = session ? [5, 10, 15] : [6, 12, 24];
  const span = (data.at(-1)?.time - data[0]?.time) / unit;
  const context = session
    ? "simulation · seconds"
    : demo
      ? "demo · hours"
      : "manual · hours";
  if (data.length < 5 || span < steps[0]) {
    popup(
      "Water trends",
      "<p>Need at least five readings spanning " +
        (session ? "five seconds" : "six hours") +
        ". Select a longer range or collect more readings.</p>",
    );
    return;
  }
  const t = data.map((o) => (o.time - data.at(-1).time) / unit);
  const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;
  const center = mean(t);
  const horizons = steps.filter((h) => h <= span);
  const lines = ["do", "temperature", "ph", "nitrite", "ammonia"]
    .map((k) => {
      const y = data.map((o) => o.r[k]),
        avg = mean(y);
      const slope =
        mean(y.map((v, i) => (v - avg) * (t[i] - center))) /
        mean(t.map((v) => (v - center) ** 2));
      const values = horizons.map((h) => avg + slope * (h - center));
      return (
        "<tr><th>" +
        fields[k].slice(0, 2).join(" ") +
        "</th><td>" +
        y.at(-1) +
        "</td>" +
        values
          .map(
            (v) =>
              "<td>" +
              (v < 0 ||
              v > (k === "ph" ? 14 : k === "temperature" ? 60 : Infinity)
                ? "—"
                : v.toFixed(k === "ammonia" ? 3 : 2)) +
              "</td>",
          )
          .join("") +
        "</tr>"
      );
    })
    .join("");
  popup(
    "Water trends",
    `<p>${context} · last ${data.length} samples through ${stamp(data.at(-1).time)}</p><div class="scroll"><table><thead><tr><th>Parameter</th><th>Latest</th>${horizons.map((h) => "<th>+" + h + (session ? "s" : "h") + "</th>").join("")}</tr></thead><tbody>${lines}</tbody></table></div><p>Linear extrapolation from sample times. Horizons beyond the observed duration are hidden. A dash marks an invalid estimate. Exploratory only, not validated for farm decisions.</p>`,
  );
}
function accountBar() {
  $("#userbar").innerHTML =
    `<button class="flat" onclick="forecast()">${icon("activity")} Trends</button><button class="flat" onclick="reportAlerts()">${icon("history")} Alerts</button><button class="flat" onclick="auth()">${account ? esc(account.username) : "Sign in"}</button>`;
}
