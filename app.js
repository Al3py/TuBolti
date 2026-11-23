/*
 * TuBolTi 2.1
 * PWA personal para registrar jornadas, viajes, combustible y rentabilidad.
 * Los datos existentes se conservan: se mantiene el mismo nombre y versión de IndexedDB.
 */

const DB_NAME = "bolt-driver-tracker";
const DB_VERSION = 1;
const STORES = ["sessions", "trips", "fuel", "expenses", "movements", "settings"];

const DEFAULT_SETTINGS = {
  commissionRate: 23,
  maintenancePerKm: 400,
  vehicle: "Nissan Kicks 2024",
  distributionEnabled: true,
  distributionMode: "caps",
  caps: { fuel: 500000, maintenance: 300000, personal: 200000, reinvestment: 200000, electricity: 300000, water: 100000, internet: 250000, savings: 0 },
  allocations: {
    fuel: 25,
    maintenance: 15,
    personal: 35,
    savings: 20,
    reinvestment: 5
  }
};

const FUND_NAMES = {
  fuel: "Combustible",
  maintenance: "Mantenimiento",
  personal: "Gastos personales",
  savings: "Ahorro",
  reinvestment: "Reinversión",
  electricity: "Electricidad", water: "Agua", internet: "Internet", savings: "Ahorro"
};

let db;
let settings = structuredClone(DEFAULT_SETTINGS);
let deferredInstall = null;

const $ = (id) => document.getElementById(id);
const money = (value) =>
  "G. " + Math.round(Number(value) || 0).toLocaleString("es-PY");
const num = (id) => Number($(id).value) || 0;
const today = () => new Date().toISOString().slice(0, 10);
const uid = () =>
  crypto.randomUUID
    ? crypto.randomUUID()
    : Date.now() + "-" + Math.random().toString(16).slice(2);

function toast(message) {
  const element = $("toast");
  element.textContent = message;
  element.classList.add("show");
  setTimeout(() => element.classList.remove("show"), 2600);
}

function openDB() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = () => {
      const database = request.result;
      for (const store of STORES) {
        if (!database.objectStoreNames.contains(store)) {
          database.createObjectStore(store, { keyPath: "id" });
        }
      }
    };

    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function all(storeName) {
  return new Promise((resolve, reject) => {
    const request = db.transaction(storeName).objectStore(storeName).getAll();
    request.onsuccess = () => resolve(request.result || []);
    request.onerror = () => reject(request.error);
  });
}

function put(storeName, record) {
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(storeName, "readwrite");
    transaction.objectStore(storeName).put(record);
    transaction.oncomplete = () => resolve(record);
    transaction.onerror = () => reject(transaction.error);
  });
}

function del(storeName, id) {
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(storeName, "readwrite");
    transaction.objectStore(storeName).delete(id);
    transaction.oncomplete = resolve;
    transaction.onerror = () => reject(transaction.error);
  });
}

async function getSettings() {
  const rows = await all("settings");
  const saved = rows.find((row) => row.id === "main")?.value || {};
  settings = {
    ...DEFAULT_SETTINGS,
    ...saved,
    allocations: { ...DEFAULT_SETTINGS.allocations, ...(saved.allocations || {}) },
    caps: { ...DEFAULT_SETTINGS.caps, ...(saved.caps || {}) }
  };
}

async function saveSettings() {
  await put("settings", { id: "main", value: settings });
}

function dateLabel(date) {
  if (!date) return "Sin fecha";
  return new Date(date + "T12:00:00").toLocaleDateString("es-PY", {
    day: "2-digit",
    month: "short",
    year: "numeric"
  });
}

function monthKey(date) {
  return (date || "").slice(0, 7);
}

/*
 * Kilómetros:
 * - totalKm: odómetro final - inicial, si existe.
 * - emptyKm: km sin pasajeros registrados en la jornada.
 * - occupiedKm: suma de km de viajes detallados; si no hay detalle, se estima
 *   como totalKm - emptyKm.
 * En jornadas sin odómetro, totalKm se obtiene sumando ambos componentes.
 */
async function sessionMetrics(session) {
  const trips = (await all("trips")).filter(
    (trip) => trip.sessionId === session.id
  );
  const detailed = trips.length > 0;

  const gross = detailed
    ? trips.reduce((sum, trip) => sum + (Number(trip.fare) || 0), 0)
    : Number(session.manualGross) || 0;

  const cash = detailed
    ? trips
        .filter((trip) => trip.payment === "cash")
        .reduce((sum, trip) => sum + (Number(trip.fare) || 0), 0)
    : Number(session.manualCash) || 0;

  const card = detailed
    ? trips
        .filter((trip) => trip.payment === "card")
        .reduce((sum, trip) => sum + (Number(trip.fare) || 0), 0)
    : Number(session.manualCard) || 0;

  const count = detailed ? trips.length : Number(session.manualTripCount) || 0;
  const tripTips = detailed
    ? trips.reduce((sum, trip) => sum + (Number(trip.tip) || 0), 0)
    : 0;

  // Evita duplicar propinas: con viajes detallados prevalece la suma de viajes.
  const tips = detailed ? tripTips : Number(session.tips) || 0;

  const odometerKm = Math.max(
    0,
    (Number(session.odoEnd) || 0) - (Number(session.odoStart) || 0)
  );
  const emptyKm = Math.max(0, Number(session.emptyKm) || 0);
  const tripKm = detailed
    ? trips.reduce((sum, trip) => sum + (Number(trip.passengerKm) || 0), 0)
    : 0;
  const occupiedKm = detailed
    ? tripKm
    : Math.max(0, odometerKm - emptyKm);
  const totalKm = odometerKm || occupiedKm + emptyKm;

  const commission = session.commissionOverride
    ? Number(session.commission) || 0
    : (gross * settings.commissionRate) / 100;
  const fuelCost = Number(session.fuelCost) || 0;
  const maintenance = totalKm * settings.maintenancePerKm;
  const bonus = Number(session.bonus) || 0;
  const otherCost = Number(session.otherCost) || 0;
  const profit =
    gross + bonus + tips - commission - fuelCost - maintenance - otherCost;

  const acOn = trips.filter((trip) => trip.ac === "on").length;
  const acOff = trips.filter((trip) => trip.ac === "off").length;
  const acUnknown = trips.filter(
    (trip) => !trip.ac || trip.ac === "unknown"
  ).length;

  return {
    ...session,
    gross,
    cash,
    card,
    count,
    tips,
    commission,
    km: totalKm,
    totalKm,
    occupiedKm,
    emptyKm,
    fuelCost,
    maintenance,
    profit,
    detailed,
    acOn,
    acOff,
    acUnknown
  };
}

async function monthlyData() {
  const sessions = await all("sessions");
  const month = today().slice(0, 7);
  const rows = [];

  for (const session of sessions) {
    if (monthKey(session.date) === month) {
      rows.push(await sessionMetrics(session));
    }
  }
  return rows;
}

async function fundBalances() {
  const movements = await all("movements");
  const balances = Object.fromEntries(
    Object.keys(FUND_NAMES).map((key) => [key, 0])
  );

  for (const movement of movements) {
    if (balances[movement.fund] !== undefined) {
      balances[movement.fund] +=
        movement.type === "in" ? movement.amount : -movement.amount;
    }
  }
  return balances;
}

async function renderDashboard() {
  const rows = await monthlyData();
  const sum = (key) =>
    rows.reduce((total, row) => total + (row[key] || 0), 0);
  const funds = await fundBalances();

  $("monthProfit").textContent = money(sum("profit"));
  $("monthGross").textContent = money(sum("gross"));
  $("monthCommission").textContent = money(sum("commission"));
  $("monthFuel").textContent = money(sum("fuelCost"));
  if ($("monthTips")) $("monthTips").textContent = money(sum("tips"));
  $("monthTrips").textContent = sum("count");
  $("monthSessions").textContent = rows.length + " jornadas";
  $("monthKm").textContent = sum("km").toFixed(1) + " km";
  $("commissionRateLabel").textContent =
    settings.commissionRate + "% configurada";
  $("todayLabel").textContent = new Date().toLocaleDateString("es-PY", {
    weekday: "long",
    day: "numeric",
    month: "long"
  });

  const fundKeys = settings.distributionEnabled
    ? Object.keys(FUND_NAMES)
    : [];
  $("fundCards").innerHTML = fundKeys
    .map(
      (key) => `
        <div class="fund-chip">
          <span>${FUND_NAMES[key]}</span>
          <strong>${money(funds[key])}</strong>
        </div>`
    )
    .join("");

  const sessions = (await all("sessions"))
    .sort((a, b) => b.date.localeCompare(a.date))
    .slice(0, 4);

  const recentRows = [];
  for (const session of sessions) {
    const metric = await sessionMetrics(session);
    recentRows.push(`
      <div class="list-row">
        <div>
          <strong>${dateLabel(session.date)} · ${metric.count} viajes</strong>
          <small>${metric.km.toFixed(1)} km · ${session.start || "--:--"} a ${session.end || "--:--"}</small>
        </div>
        <span class="amount ${metric.profit >= 0 ? "positive" : "negative"}">
          ${money(metric.profit)}
        </span>
      </div>`);
  }

  $("recentSessions").className =
    "list-card" + (recentRows.length ? "" : " empty");
  $("recentSessions").innerHTML =
    recentRows.join("") || "Todavía no hay jornadas registradas.";
}

async function renderSessions() {
  const sessions = (await all("sessions")).sort((a, b) =>
    b.date.localeCompare(a.date)
  );
  $("sessionCount").textContent = sessions.length + " registros";

  const rows = [];
  for (const session of sessions) {
    const metric = await sessionMetrics(session);
    rows.push(`
      <div class="list-row">
        <div>
          <strong>${dateLabel(session.date)} · ${metric.count} viajes</strong>
          <small>${metric.gross ? money(metric.gross) + " facturados · " : ""}${metric.km.toFixed(1)} km totales (${metric.occupiedKm.toFixed(1)} con pasajero + ${metric.emptyKm.toFixed(1)} sin pasajero)</small>
          <small>Efectivo ${money(metric.cash)} · Tarjeta ${money(metric.card)} · Propinas ${money(metric.tips)}</small>
          <small>Vuelto inicial ${money(session.startingCash || 0)} · Comisión ${money(metric.commission)}</small>
        </div>
        <div style="text-align:right">
          <span class="amount ${metric.profit >= 0 ? "positive" : "negative"}">${money(metric.profit)}</span>
          <button class="text-btn delete-btn" data-store="sessions" data-id="${session.id}">Eliminar</button>
        </div>
      </div>`);
  }

  $("sessionList").className = "list-card" + (rows.length ? "" : " empty");
  $("sessionList").innerHTML =
    rows.join("") || "Todavía no hay jornadas registradas.";

  $("tripSession").innerHTML =
    sessions
      .map(
        (session) =>
          `<option value="${session.id}">${dateLabel(session.date)} · ${session.start || "jornada"}</option>`
      )
      .join("") || '<option value="">Primero registrá una jornada</option>';
}

async function renderTrips() {
  const trips = (await all("trips")).sort((a, b) =>
    b.datetime.localeCompare(a.datetime)
  );
  $("tripCount").textContent = trips.length + " viajes";

  const sessions = await all("sessions");
  const names = Object.fromEntries(
    sessions.map((session) => [session.id, dateLabel(session.date)])
  );

  const rows = trips.map((trip) => {
    const acLabel =
      trip.ac === "on"
        ? "AA encendido"
        : trip.ac === "off"
          ? "AA apagado"
          : "AA no registrado";
    return `
      <div class="list-row">
        <div>
          <strong>${money(trip.fare)} · ${trip.payment === "cash" ? "Efectivo" : "Tarjeta / app"}</strong>
          <small>${new Date(trip.datetime).toLocaleString("es-PY")} · ${names[trip.sessionId] || "Jornada"}${trip.note ? " · " + trip.note : ""}</small>
          <small>${Number(trip.passengerKm || 0).toFixed(1)} km con pasajero · ${acLabel}</small>
        </div>
        <div style="text-align:right">
          <span class="amount">${trip.tip ? "+ " + money(trip.tip) + " propina" : " "}</span>
          <button class="text-btn delete-btn" data-store="trips" data-id="${trip.id}">Eliminar</button>
        </div>
      </div>`;
  });

  $("tripList").className = "list-card" + (rows.length ? "" : " empty");
  $("tripList").innerHTML =
    rows.join("") || "Todavía no hay viajes registrados.";
}

async function renderFuel() {
  const fuels = (await all("fuel")).sort((a, b) =>
    b.date.localeCompare(a.date)
  );
  $("fuelLiters").textContent =
    fuels.reduce((sum, item) => sum + (Number(item.liters) || 0), 0).toFixed(2) +
    " L";
  $("fuelTotal").textContent = money(
    fuels.reduce((sum, item) => sum + (Number(item.total) || 0), 0)
  );

  const rows = fuels.map(
    (fuel) => `
      <div class="list-row">
        <div>
          <strong>${Number(fuel.liters || 0).toFixed(2)} L · ${money(fuel.total)}</strong>
          <small>${dateLabel(fuel.date)} · ${fuel.type} · ${fuel.odo} km · ${money(fuel.price)} / L${fuel.full ? " · tanque lleno" : ""}${fuel.station ? " · " + fuel.station : ""}</small>
        </div>
        <button class="text-btn delete-btn" data-store="fuel" data-id="${fuel.id}">Eliminar</button>
      </div>`
  );

  $("fuelList").className = "list-card" + (rows.length ? "" : " empty");
  $("fuelList").innerHTML =
    rows.join("") || "Todavía no hay cargas registradas.";
}

async function renderFunds() {
  const balances = await fundBalances();
  $("fundList").innerHTML = Object.keys(FUND_NAMES)
    .map((key) => {
      const value = balances[key];
      const max = Math.max(1, ...Object.values(balances).map(Math.abs));
      return `
        <div class="fund-detail">
          <div class="fund-detail-top">
            <div>
              <strong>${FUND_NAMES[key]}</strong><br>
              <small>${settings.distributionMode === "caps" ? "Tope: " + money(settings.caps[key] || 0) : settings.allocations[key] + "% de distribución"}</small>
            </div>
            <strong class="${value < 0 ? "negative" : "positive"}">${money(value)}</strong>
          </div>
          <div class="bar"><i style="width:${Math.min(100, (Math.abs(value) / max) * 100)}%"></i></div>
        </div>`;
    })
    .join("");

  $("expenseFund").innerHTML = Object.keys(FUND_NAMES)
    .map((key) => `<option value="${key}">${FUND_NAMES[key]}</option>`)
    .join("");

  const movements = (await all("movements"))
    .sort((a, b) => b.date.localeCompare(a.date))
    .slice(0, 30);
  const rows = movements.map(
    (movement) => `
      <div class="list-row">
        <div>
          <strong>${movement.type === "in" ? "Asignación" : "Gasto"} · ${FUND_NAMES[movement.fund]}</strong>
          <small>${dateLabel(movement.date)} · ${movement.description || movement.category || "Distribución automática"}</small>
        </div>
        <span class="amount ${movement.type === "in" ? "positive" : "negative"}">${movement.type === "in" ? "+" : "−"}${money(movement.amount)}</span>
      </div>`
  );

  $("movementList").className =
    "list-card" + (rows.length ? "" : " empty");
  $("movementList").innerHTML =
    rows.join("") || "Todavía no hay movimientos.";
  renderAllocations();
}

function renderAllocations() {
  const mode = settings.distributionMode || "caps";
  $("allocationInputs").innerHTML = mode === "caps"
    ? Object.keys(FUND_NAMES).filter(k => k !== "savings").map(key => `<label class="allocation-row">${FUND_NAMES[key]} · tope objetivo<input type="number" min="0" step="1000" data-cap="${key}" value="${settings.caps[key] || 0}"></label>`).join("") + `<p class="muted small">El excedente se asigna a Ahorro.</p>`
    : Object.keys(settings.allocations).map(key => `<label class="allocation-row">${FUND_NAMES[key] || key}<input type="number" min="0" max="100" step="1" data-allocation="${key}" value="${settings.allocations[key]}"></label>`).join("");
  updateAllocationTotal();
  $("distributionEnabled").checked = settings.distributionEnabled !== false;
  $("allocationInputs").style.opacity = settings.distributionEnabled === false ? "0.45" : "1";
  const modeSelect = $("distributionMode"); if (modeSelect) modeSelect.value = mode;
}

function updateAllocationTotal() {
  const inputs = [...document.querySelectorAll("[data-allocation]")];
  if (!inputs.length) { if ($("allocationTotal")) { $("allocationTotal").textContent = "Excedente → Ahorro"; $("allocationTotal").style.color = "var(--green-dark)"; } return; }
  const total = inputs.reduce(
    (sum, input) => sum + (Number(input.value) || 0),
    0
  );
  $("allocationTotal").textContent = total + "%";
  $("allocationTotal").style.color =
    total === 100 ? "var(--green-dark)" : "var(--red)";
}

async function renderSettings() {
  $("setCommission").value = settings.commissionRate;
  $("setMaintenance").value = settings.maintenancePerKm;
  $("setVehicle").value = settings.vehicle;
}

async function renderAll() {
  await Promise.all([
    renderDashboard(),
    renderSessions(),
    renderTrips(),
    renderFuel(),
    renderFunds(),
    renderSettings()
  ]);
}

function navigate(page) {
  document.querySelectorAll(".page").forEach((element) => {
    element.classList.toggle("active", element.id === "page-" + page);
  });
  document.querySelectorAll(".nav-item").forEach((element) => {
    element.classList.toggle("active", element.dataset.page === page);
  });
  window.scrollTo(0, 0);
}

/*
 * Recalcula los ingresos automáticos de una jornada.
 * Los movimientos de salida (gastos) nunca se eliminan.
 */
async function refreshSessionDistribution(sessionId) {
  // Compatible helper: reconstruct all automatic allocations in chronological order.
  await rebuildAllDistributions();
}

async function rebuildAllDistributions() {
  const movements = await all("movements");
  const sessions = (await all("sessions")).sort((a,b) => (a.date||"").localeCompare(b.date||"") || (a.start||"").localeCompare(b.start||""));
  // Remove auto allocations only; expenses remain untouched.
  for (const m of movements) if (m.type === "in" && m.sourceSessionId) await del("movements",m.id);
  if (settings.distributionEnabled === false) return;
  for (const session of sessions) {
    const metric = await sessionMetrics(session); if (metric.profit <= 0) continue;
    if (settings.distributionMode === "caps") {
      const balances = await fundBalances(); let remaining = metric.profit;
      const keys = Object.keys(FUND_NAMES).filter(k => k !== "savings");
      for (const key of keys) {
        const cap = Number(settings.caps[key] || 0); const need = Math.max(0, cap - (balances[key] || 0)); const amount = Math.min(remaining, need);
        if (amount > 0) { await put("movements", { id:uid(), fund:key,type:"in",amount,date:metric.date,description:"Asignación por tope de presupuesto",sourceSessionId:session.id }); remaining-=amount; }
      }
      if (remaining > 0) await put("movements", { id:uid(), fund:"savings",type:"in",amount:remaining,date:metric.date,description:"Excedente automático destinado a ahorro",sourceSessionId:session.id });
    } else {
      for (const [fund, percentage] of Object.entries(settings.allocations)) { const amount=Math.floor(metric.profit*percentage/100); if(amount>0) await put("movements",{id:uid(),fund,type:"in",amount,date:metric.date,description:"Distribución de ganancia de jornada",sourceSessionId:session.id}); }
    }
  }
}

$("sessionForm").addEventListener("submit", async (event) => {
  event.preventDefault();

  const session = {
    id: uid(),
    date: $("sDate").value,
    start: $("sStart").value,
    end: $("sEnd").value,
    odoStart: num("sOdoStart"),
    odoEnd: num("sOdoEnd"),
    emptyKm: num("sEmptyKm"),
    startingCash: num("sStartingCash"),
    bonus: num("sBonus"),
    tips: num("sTips"),
    otherCost: num("sOther"),
    fuelCost: num("sFuelCost"),
    manualGross: num("sGross"),
    manualTripCount: num("sTripCount"),
    manualCash: num("sCash"),
    manualCard: num("sCard"),
    commissionOverride: $("sCommissionOverride").checked,
    commission: num("sCommission")
  };

  if (
    session.odoEnd &&
    session.odoStart &&
    session.odoEnd < session.odoStart
  ) {
    toast("El odómetro final no puede ser menor al inicial.");
    return;
  }

  await put("sessions", session);
  await refreshSessionDistribution(session.id);
  event.target.reset();

  $("sDate").value = today();
  [
    "sEmptyKm",
    "sStartingCash",
    "sBonus",
    "sTips",
    "sFuelCost",
    "sOther",
    "sGross",
    "sTripCount",
    "sCash",
    "sCard",
    "sCommission"
  ].forEach((id) => ($(id).value = 0));
  $("sCommissionOverride").checked = false;
  $("sCommission").disabled = true;

  await renderAll();
  toast("Jornada guardada.");
});

$("sCommissionOverride").addEventListener("change", (event) => {
  $("sCommission").disabled = !event.target.checked;
});

$("tripForm").addEventListener("submit", async (event) => {
  event.preventDefault();

  if (!$("tripSession").value) {
    toast("Primero registrá una jornada.");
    return;
  }

  const sessionId = $("tripSession").value;
  await put("trips", {
    id: uid(),
    sessionId,
    datetime: $("tripDate").value,
    fare: num("tripFare"),
    payment: $("tripPayment").value,
    tip: num("tripTip"),
    passengerKm: num("tripKm"),
    ac: $("tripAC").value,
    note: $("tripNote").value
  });

  await refreshSessionDistribution(sessionId);
  event.target.reset();
  $("tripDate").value = new Date().toISOString().slice(0, 16);
  $("tripAC").value = "unknown";
  await renderAll();
  toast("Viaje guardado.");
});

/*
 * Carga de combustible:
 * - litros + precio => calcula monto.
 * - monto + precio => calcula litros.
 * - los tres ingresados => conserva litros y monto; calcula precio unitario.
 */
function calculateFuelFields(changedField) {
  const liters = num("fLiters");
  const price = num("fPrice");
  const amount = num("fAmount");

  if (price <= 0) return;
  if (liters > 0 && amount > 0) return;

  if (changedField === "fAmount" && amount > 0) {
    $("fLiters").value = (amount / price).toFixed(2);
  } else if (changedField === "fLiters" && liters > 0) {
    $("fAmount").value = Math.round(liters * price);
  } else if (changedField === "fPrice") {
    if (liters > 0) {
      $("fAmount").value = Math.round(liters * price);
    } else if (amount > 0) {
      $("fLiters").value = (amount / price).toFixed(2);
    }
  }
}

["fLiters", "fPrice", "fAmount"].forEach((id) => {
  $(id).addEventListener("input", () => calculateFuelFields(id));
});

$("fuelForm").addEventListener("submit", async (event) => {
  event.preventDefault();

  const liters = num("fLiters");
  const price = num("fPrice");
  const amount = num("fAmount");

  if (price <= 0 || (liters <= 0 && amount <= 0)) {
    toast("Ingresá precio por litro y litros o monto total.");
    return;
  }

  const total = amount > 0 ? amount : Math.round(liters * price);
  const calculatedLiters =
    liters > 0 ? liters : Number((total / price).toFixed(2));

  await put("fuel", {
    id: uid(),
    date: $("fDate").value,
    odo: num("fOdo"),
    liters: calculatedLiters,
    price: total / calculatedLiters,
    total,
    type: $("fType").value,
    station: $("fStation").value,
    full: $("fFull").checked
  });

  event.target.reset();
  $("fDate").value = today();
  $("fType").value = "Nafta";
  await renderAll();
  toast("Carga de combustible guardada.");
});

$("allocationInputs").addEventListener("input", updateAllocationTotal);

$("allocationForm").addEventListener("submit", async (event) => {
  event.preventDefault();
  settings.distributionMode = $("distributionMode")?.value || "caps";
  if (settings.distributionMode === "caps") {
    const caps={...settings.caps}; document.querySelectorAll("[data-cap]").forEach(input=>caps[input.dataset.cap]=Number(input.value)||0); settings.caps=caps;
  } else {
    const values={}; document.querySelectorAll("[data-allocation]").forEach(input=>values[input.dataset.allocation]=Number(input.value)||0);
    const total=Object.values(values).reduce((a,b)=>a+b,0); if ($("distributionEnabled").checked && total!==100){toast("Los porcentajes deben sumar 100%.");return;} settings.allocations=values;
  }
  settings.distributionEnabled=$("distributionEnabled").checked; await saveSettings(); await rebuildAllDistributions(); await renderAll(); toast("Configuración de fondos guardada.");
});

$("distributionMode")?.addEventListener("change", renderAllocations);
$("distributionEnabled").addEventListener("change", () => {
  $("allocationInputs").style.opacity =
    $("distributionEnabled").checked ? "1" : "0.45";
});

$("expenseForm").addEventListener("submit", async (event) => {
  event.preventDefault();

  const fund = $("expenseFund").value;
  const amount = num("eAmount");
  const balances = await fundBalances();

  if (amount > balances[fund]) {
    if (
      !confirm(
        "El gasto supera el saldo disponible de este fondo. ¿Registrar igualmente?"
      )
    ) {
      return;
    }
  }

  const date = $("eDate").value;
  const category = $("eCategory").value;
  const description = $("eDescription").value;

  await put("expenses", {
    id: uid(),
    date,
    fund,
    amount,
    category,
    description
  });
  await put("movements", {
    id: uid(),
    fund,
    type: "out",
    amount,
    date,
    category,
    description: description || category
  });

  event.target.reset();
  $("eDate").value = today();
  await renderAll();
  toast("Gasto registrado.");
});

$("settingsForm").addEventListener("submit", async (event) => {
  event.preventDefault();

  settings.commissionRate = num("setCommission");
  settings.maintenancePerKm = num("setMaintenance");
  settings.vehicle = $("setVehicle").value;

  await saveSettings();
  await rebuildAllDistributions();
  await renderAll();
  toast("Configuración guardada.");
});

document.addEventListener("click", async (event) => {
  const navigation = event.target.closest("[data-page]");
  if (navigation) {
    navigate(navigation.dataset.page);
    return;
  }

  const go = event.target.closest("[data-go]");
  if (go) {
    navigate(go.dataset.go);
    return;
  }

  const deleteButton = event.target.closest(".delete-btn");
  if (!deleteButton) return;

  if (!confirm("¿Eliminar este registro? Esta acción no se puede deshacer.")) {
    return;
  }

  if (deleteButton.dataset.store === "sessions") {
    const sessionId = deleteButton.dataset.id;
    for (const trip of await all("trips")) {
      if (trip.sessionId === sessionId) await del("trips", trip.id);
    }
    for (const movement of await all("movements")) {
      if (movement.sourceSessionId === sessionId) {
        await del("movements", movement.id);
      }
    }
    await del("sessions", sessionId);
  } else if (deleteButton.dataset.store === "trips") {
    const trip = (await all("trips")).find(
      (item) => item.id === deleteButton.dataset.id
    );
    await del("trips", deleteButton.dataset.id);
    if (trip) await refreshSessionDistribution(trip.sessionId);
  } else {
    await del(deleteButton.dataset.store, deleteButton.dataset.id);
  }

  await renderAll();
  toast("Registro eliminado.");
});

function download(filename, content, type) {
  const blob = new Blob([content], { type });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  URL.revokeObjectURL(url);
}

$("exportJson").addEventListener("click", async () => {
  const data = {
    version: 2,
    exportedAt: new Date().toISOString(),
    settings,
    records: {}
  };

  for (const store of STORES) {
    data.records[store] = await all(store);
  }

  download(
    "tubolti-backup-" + today() + ".json",
    JSON.stringify(data, null, 2),
    "application/json"
  );
  toast("Respaldo exportado.");
});

$("importJson").addEventListener("change", async (event) => {
  const file = event.target.files[0];
  if (!file) return;

  try {
    const data = JSON.parse(await file.text());
    if (!data.records) throw new Error("Formato inválido");

    if (
      !confirm(
        "La restauración reemplazará los datos actuales. ¿Continuar?"
      )
    ) {
      return;
    }

    for (const store of STORES) {
      const transaction = db.transaction(store, "readwrite");
      transaction.objectStore(store).clear();
      for (const row of data.records[store] || []) {
        transaction.objectStore(store).put(row);
      }
      await new Promise((resolve, reject) => {
        transaction.oncomplete = resolve;
        transaction.onerror = () => reject(transaction.error);
      });
    }

    await getSettings();
    await renderAll();
    toast("Respaldo restaurado.");
  } catch (error) {
    toast("No se pudo restaurar: archivo inválido.");
  }

  event.target.value = "";
});

$("exportCsv").addEventListener("click", async () => {
  const sessions = (await all("sessions")).sort((a, b) =>
    a.date.localeCompare(b.date)
  );
  const rows = [[
    "Fecha",
    "Inicio",
    "Fin",
    "Viajes",
    "Facturación bruta",
    "Efectivo",
    "Tarjeta",
    "Propinas",
    "Vuelto inicial",
    "Comisión",
    "Km totales",
    "Km con pasajero",
    "Km sin pasajero",
    "AA encendido",
    "AA apagado",
    "Combustible",
    "Mantenimiento reservado",
    "Ganancia operativa"
  ]];

  for (const session of sessions) {
    const metric = await sessionMetrics(session);
    rows.push([
      session.date,
      session.start,
      session.end,
      metric.count,
      metric.gross,
      metric.cash,
      metric.card,
      metric.tips,
      session.startingCash || 0,
      metric.commission,
      metric.totalKm,
      metric.occupiedKm,
      metric.emptyKm,
      metric.acOn,
      metric.acOff,
      metric.fuelCost,
      metric.maintenance,
      metric.profit
    ]);
  }

  const csv = rows
    .map((row) =>
      row
        .map((value) => '"' + String(value ?? "").replaceAll('"', '""') + '"')
        .join(";")
    )
    .join("\n");

  download(
    "tubolti-jornadas-" + today() + ".csv",
    "\ufeff" + csv,
    "text/csv;charset=utf-8"
  );
  toast("CSV exportado.");
});

$("clearData").addEventListener("click", async () => {
  if (
    !confirm(
      "¿Seguro? Se borrarán jornadas, viajes, cargas, gastos, fondos y configuración."
    )
  ) {
    return;
  }
  if (
    !confirm(
      "Última confirmación: exportá un respaldo si querés conservar tus datos. ¿Borrar todo?"
    )
  ) {
    return;
  }

  for (const store of STORES) {
    const transaction = db.transaction(store, "readwrite");
    transaction.objectStore(store).clear();
  }

  settings = structuredClone(DEFAULT_SETTINGS);
  await saveSettings();
  await renderAll();
  toast("Datos borrados.");
});

window.addEventListener("beforeinstallprompt", (event) => {
  event.preventDefault();
  deferredInstall = event;
  $("installBtn").hidden = false;
});

$("installBtn").addEventListener("click", async () => {
  if (!deferredInstall) return;
  deferredInstall.prompt();
  await deferredInstall.userChoice;
  deferredInstall = null;
  $("installBtn").hidden = true;
});

if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("./sw.js").catch(() => {});
  });
}

async function init() {
  db = await openDB();
  await getSettings();

  $("sDate").value = $("fDate").value = $("eDate").value = today();
  $("tripDate").value = new Date().toISOString().slice(0, 16);
  $("tripAC").value = "unknown";

  await renderAll();
}

init().catch((error) => {
  console.error(error);
  toast(
    "No se pudo iniciar la base local. Abrí la app desde un servidor HTTPS o localhost."
  );
});
