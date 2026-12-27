let ponds = JSON.parse(localStorage.aquaPonds || '["Pond 1"]');
let activePond = Number(localStorage.aquaActive || 0);
const storageKey = () =>
  activePond ? "aquaReadings-" + activePond : "aquaReadings";
function choosePond(i) {
  pause();
  session = false;
  demo = i < 0;
  if (!demo) {
    activePond = i;
    if (account) {
      sessionStorage["selected-" + account.username] = i;
      saved = account.ponds[i].rows;
    } else {
      localStorage.aquaActive = i;
      saved = JSON.parse(localStorage[storageKey()] || "[]");
    }
  }
  modal.close();
  period = "Week";
  go(0);
}
function pondPicker() {
  popup(
    "Select pond",
    `<p>${account ? "Your account saves manual readings." : "Manual readings stay in this browser."} The demo pond uses simulated readings only.</p>
 <button class="line pond" onclick="choosePond(-1)">${icon("waves")} Demo pond <b>Simulator</b></button>
 ${ponds.map((name, i) => `<button class="line pond" onclick="choosePond(${i})">${icon("fish")} ${esc(name)} <b>${account ? account.ponds[i].rows.length : JSON.parse(localStorage[i ? "aquaReadings-" + i : "aquaReadings"] || "[]").length} readings</b></button>`).join("")}
 <form class="row wrap notice" id="newPond"><input required maxlength="24" aria-label="Pond name" placeholder="New pond name" class="push"><button class="primary">Create pond</button></form><p id="pondError" class="error"></p>`,
  );
  $("#newPond").onsubmit = async (e) => {
    e.preventDefault();
    const name = e.target.querySelector("input").value.trim();
    if (
      !/^[A-Za-z0-9][A-Za-z0-9 _-]*$/.test(name) ||
      ["demo pond", ...ponds.map((x) => x.toLowerCase())].includes(
        name.toLowerCase(),
      )
    ) {
      $("#pondError").textContent =
        "Choose a unique name using letters, numbers, spaces, underscores or hyphens.";
      return;
    }
    if (account) {
      e.target.querySelector("button").disabled = true;
      try {
        await persist(name);
      } catch (err) {
        $("#pondError").textContent = err.message;
        e.target.querySelector("button").disabled = false;
        return;
      }
    }
    ponds.push(name);
    if (!account) localStorage.aquaPonds = JSON.stringify(ponds);
    choosePond(ponds.length - 1);
  };
}
function analysisPanel(o) {
  const report = {
    reading: o.r,
    pond: demo ? "Demo pond" : ponds[activePond],
    source: session ? "Simulation" : demo ? "Demo" : "Manual",
    timestamp: new Date(o.time).toISOString(),
  };
  const container = $("#analysis");
  container.innerHTML = `<div class="row wrap"><button id="explain">${icon("activity")} Explain score</button><button id="pdf">${icon("download")} Download PDF</button></div><p class="error" id="issue"></p><div id="drivers"></div>
 <div class="chatbox"><h2>Ask about this reading</h2><p>Each question uses the selected sample. When configured, Groq receives the question and measurements.</p><div class="row wrap notice">${["Why this class?", "Check oxygen", "What should I check next?"].map((t) => '<button type="button" class="suggest">' + t + "</button>").join("")}</div>
 <div id="dialogue" aria-live="polite"></div><form class="row notice"><input class="push" maxlength="400" required placeholder="Ask about pH, nitrite or other readings" aria-label="Question"><button class="primary">Ask</button></form></div>`;
  const issue = $("#issue"),
    drivers = $("#drivers"),
    messages = $("#dialogue"),
    form = container.querySelector("form"),
    input = form.querySelector("input");
  $("#pdf").onclick = async (e) => {
    const b = e.currentTarget;
    b.disabled = true;
    issue.textContent = "";
    try {
      const res = await fetch("/report", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(report),
      });
      if (!res.ok) throw Error();
      const a = document.createElement("a");
      a.href = URL.createObjectURL(await res.blob());
      a.download = "AquaNexus-" + report.pond + "-" + o.time + ".pdf";
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 30000);
    } catch {
      issue.textContent = "Report unavailable. Retry.";
    } finally {
      b.disabled = false;
    }
  };
  $("#explain").onclick = async (e) => {
    const b = e.currentTarget;
    if (drivers.innerHTML) {
      drivers.hidden = !drivers.hidden;
      b.textContent = drivers.hidden ? "Explain score" : "Hide explanation";
      return;
    }
    b.disabled = true;
    issue.textContent = "";
    try {
      const result = await post("/explain", o.r);
      const entries = Object.entries(result.contributions).sort(
        (a, b) => Math.abs(b[1]) - Math.abs(a[1]),
      );
      const max = Math.max(0.00001, Math.abs(entries[0][1]));
      drivers.innerHTML =
        `<h2 class="notice">${esc(result.label)} · ${(100 * result.score).toFixed(2)}%</h2><p>Permutation SHAP · ${result.paths} paths. Each bar shows how much a parameter raises or lowers the class score from the ${(100 * result.baseline).toFixed(2)}% reference, in percentage points. These are model effects, not causes.</p>` +
        entries
          .map(
            ([k, v]) =>
              `<div class="line effect"><span>${fields[k][0]}</span><div><i style="width:${(Math.abs(v) * 50) / max}%;${v < 0 ? "right:50%;background:#df6771" : "left:50%"}"></i></div><b>${v > 0 ? "+" : ""}${(v * 100).toFixed(2)}</b></div>`,
          )
          .join("");
      b.textContent = "Hide explanation";
    } catch {
      issue.textContent = "Explanation unavailable. Retry.";
    } finally {
      b.disabled = false;
    }
  };
  container.querySelectorAll(".suggest").forEach(
    (b) =>
      (b.onclick = () => {
        input.value = b.textContent;
        form.requestSubmit();
      }),
  );
  form.onsubmit = async (e) => {
    e.preventDefault();
    const question = input.value.trim();
    if (!question || input.disabled) return;
    const msg = document.createElement("div");
    messages.appendChild(msg);
    msg.innerHTML =
      '<div class="bubble">' + esc(question) + "</div><p>Checking sample…</p>";
    input.disabled = true;
    input.value = "";
    try {
      const ans = await post("/chat", { question, reading: o.r });
      msg.querySelector("p").innerHTML =
        esc(ans.answer) +
        "<br><small>" +
        esc([ans.mode, ...ans.sources].join(" · ")) +
        "</small>";
    } catch {
      msg.querySelector("p").textContent =
        "Could not retrieve an answer. Please retry.";
    } finally {
      input.disabled = false;
      input.focus();
    }
  };
}
