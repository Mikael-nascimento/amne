
let useCloud = false;
let db = null;
let auth = null;
let currentUser = null;

// ===================== CHAVES LOCALSTORAGE =====================
const LS = { drivers: "fc_motoristas", current: "fc_motoristaAtual", prefs: "fc_prefs", theme: "fc_tema" };

// ===================== ESTADO =====================
let motoristas = {}; // { [nome]: { meta:number|null, transacoes:[{data,tipo,descricao,valor}] } }
let motoristaAtual = null;
let chart = null;

// ===================== DOM HELPERS =====================
const $ = id => document.getElementById(id);
const saldoEl = $("saldo");
const metaStatusEl = $("metaStatus");
const historicoTbody = $("historico");
const selMotorista = $("motoristaSelect");
const toggleThemeBtn = $("toggleTheme");

function safeJSON(str, fb) { try { return JSON.parse(str) ?? fb; } catch { return fb; } }

// Preferências (moeda/idioma)
let prefs = safeJSON(localStorage.getItem(LS.prefs), { locale: "pt-BR", currency: "BRL" });

function money(n) {
  try { return new Intl.NumberFormat(prefs.locale, { style:"currency", currency:prefs.currency }).format(Number(n)||0); }
  catch { return "R$ " + (Number(n)||0).toFixed(2); }
}
function isDespesa(tipo){ return tipo !== "receita"; }



// ===================== Storage Abstrato =====================
async function storageLoadAll(){
  if (!useCloud || !currentUser) {
    return { motoristas: safeJSON(localStorage.getItem(LS.drivers), {}), motoristaAtual: localStorage.getItem(LS.current) || null };
  }
  const docRef = db.collection("users").doc(currentUser.uid).collection("app").doc("drivers");
  const snap = await docRef.get();
  if (!snap.exists) return { motoristas:{}, motoristaAtual:null };
  return snap.data();
}
async function storageSaveAll(motoristasIn, motoristaAtualIn){
  if (!useCloud || !currentUser) {
    localStorage.setItem(LS.drivers, JSON.stringify(motoristasIn));
    localStorage.setItem(LS.current, motoristaAtualIn || "");
    return;
  }
  const docRef = db.collection("users").doc(currentUser.uid).collection("app").doc("drivers");
  await docRef.set({ motoristas: motoristasIn, motoristaAtual: motoristaAtualIn }, { merge:true });
}
async function storageLoadPrefs(){
  if (useCloud && currentUser) {
    const prefRef = db.collection("users").doc(currentUser.uid).collection("app").doc("prefs");
    const snap = await prefRef.get();
    if (snap.exists) {
      prefs = { ...prefs, ...snap.data() };
      localStorage.setItem(LS.prefs, JSON.stringify(prefs));
    }
  }
}
async function storageSavePrefs(){
  localStorage.setItem(LS.prefs, JSON.stringify(prefs));
  if (useCloud && currentUser) {
    const prefRef = db.collection("users").doc(currentUser.uid).collection("app").doc("prefs");
    await prefRef.set(prefs, { merge:true });
  }
}

// ===================== Tema =====================
(function bootTheme(){
  const saved = localStorage.getItem(LS.theme);
  if (saved === "dark") document.body.classList.add("dark");
  if (toggleThemeBtn) toggleThemeBtn.textContent = document.body.classList.contains("dark") ? "☀️" : "🌙";
})();
function alternarTema(){
  document.body.classList.toggle("dark");
  const mode = document.body.classList.contains("dark") ? "dark" : "light";
  localStorage.setItem(LS.theme, mode);
  if (toggleThemeBtn) toggleThemeBtn.textContent = mode === "dark" ? "☀️" : "🌙";
}

// ===================== Render UI =====================
function atualizarSelectMotoristas(){
  if (!selMotorista) return;
  selMotorista.innerHTML = "";
  const nomes = Object.keys(motoristas);
  if (nomes.length === 0) {
    const opt = document.createElement("option");
    opt.disabled = true; opt.selected = true; opt.textContent = "— sem motoristas —";
    selMotorista.appendChild(opt); return;
  }
  nomes.forEach(n => {
    const opt = document.createElement("option");
    opt.value = n; opt.textContent = n;
    selMotorista.appendChild(opt);
  });
  selMotorista.value = motoristaAtual ?? nomes[0];
}
function atualizarTabela(){
  if (!historicoTbody || !motoristaAtual || !motoristas[motoristaAtual]) return;
  historicoTbody.innerHTML = "";
  motoristas[motoristaAtual].transacoes.forEach((t,i)=>{
    const tr = document.createElement("tr");
    tr.innerHTML = `
      <td>${t.data}</td>
      <td>${t.descricao}</td>
      <td>${t.tipo}</td>
      <td>${money(t.valor)}</td>
      <td>
        <button class="mini" data-i="${i}" data-act="edit">Editar</button>
        <button class="mini danger" data-i="${i}" data-act="del">Excluir</button>
      </td>`;
    historicoTbody.appendChild(tr);
  });
}
function destruirGrafico(){ if (chart){ chart.destroy(); chart=null; } }
function atualizarGrafico(receitas=0, despesas=0){
  const c = $("financeChart"); if (!c) return;
  const ctx = c.getContext("2d"); destruirGrafico();
  chart = new Chart(ctx, {
    type: "bar",
    data: { labels:["Receitas","Despesas"], datasets:[{ label:"R$", data:[receitas, despesas] }] },
    options: { responsive:true, scales:{ y:{ beginAtZero:true } } }
  });
}
function atualizarPainel(){
  if (!motoristaAtual || !motoristas[motoristaAtual]) {
    saldoEl.textContent = money(0);
    metaStatusEl.textContent = "Não definida";
    destruirGrafico(); atualizarTabela(); return;
  }
  const { transacoes, meta } = motoristas[motoristaAtual];
  const receitas = transacoes.filter(t=>t.valor>0).reduce((a,t)=>a+t.valor,0);
  const despesas = Math.abs(transacoes.filter(t=>t.valor<0).reduce((a,t)=>a+t.valor,0));
  const saldo = receitas - despesas;
  saldoEl.textContent = money(saldo);
  saldoEl.style.color = saldo >= 0 ? "limegreen" : "#d9534f";
  metaStatusEl.textContent = meta ? money(meta) : "Não definida";
  atualizarTabela();
  atualizarGrafico(receitas, despesas);
}

// ===================== Preferências UI =====================
function aplicarPrefsNaUI(){
  const loc = $("localeSelect"); const cur = $("currencySelect");
  if (loc) loc.value = prefs.locale;
  if (cur) cur.value = prefs.currency;
}

// ===================== Ações =====================
async function inicializarDados(){
  const all = await storageLoadAll();
  motoristas = all.motoristas || {};
  motoristaAtual = all.motoristaAtual || Object.keys(motoristas)[0] || null;
  atualizarSelectMotoristas();
  aplicarPrefsNaUI();
  atualizarPainel();
}
async function adicionarMotorista(){
  const nome = prompt("Nome do motorista:"); if (!nome) return;
  if (!motoristas[nome]) motoristas[nome] = { meta:null, transacoes:[] };
  motoristaAtual = nome;
  await storageSaveAll(motoristas, motoristaAtual);
  atualizarSelectMotoristas(); atualizarPainel();
}
async function removerMotorista(){
  if (!motoristaAtual) return alert("Nenhum motorista selecionado.");
  if (!confirm(`Remover "${motoristaAtual}" e todos os dados?`)) return;
  delete motoristas[motoristaAtual];
  motoristaAtual = Object.keys(motoristas)[0] || null;
  await storageSaveAll(motoristas, motoristaAtual);
  atualizarSelectMotoristas(); atualizarPainel();
}
async function trocarMotorista(e){
  const nome = e.target.value;
  if (!motoristas[nome]) return;
  motoristaAtual = nome;
  await storageSaveAll(motoristas, motoristaAtual);
  atualizarPainel();
}
async function adicionarTransacao(e){
  e.preventDefault();
  if (!motoristaAtual) return alert("Selecione um motorista.");
  const tipo = $("tipo").value;
  const descricao = $("descricao").value.trim();
  const v = parseFloat($("valor").value);
  if (!descricao || isNaN(v) || v<=0) return alert("Dados inválidos.");
  const valor = isDespesa(tipo) ? -Math.abs(v) : Math.abs(v);
  const data = new Date().toLocaleDateString(prefs.locale);
  motoristas[motoristaAtual].transacoes.push({ data, tipo, descricao, valor });
  await storageSaveAll(motoristas, motoristaAtual);
  $("financeForm").reset();
  atualizarPainel();
}
async function editarTransacao(i){
  const t = motoristas[motoristaAtual].transacoes[i];
  const nd = prompt("Descrição:", t.descricao); if (nd === null) return;
  const nv = parseFloat(prompt("Valor (apenas número):", Math.abs(t.valor))); if (isNaN(nv) || nv<=0) return;
  t.descricao = nd.trim();
  t.valor = isDespesa(t.tipo) ? -Math.abs(nv) : Math.abs(nv);
  await storageSaveAll(motoristas, motoristaAtual);
  atualizarPainel();
}
async function removerTransacao(i){
  motoristas[motoristaAtual].transacoes.splice(i,1);
  await storageSaveAll(motoristas, motoristaAtual);
  atualizarPainel();
}
async function definirMeta(){
  if (!motoristaAtual) return alert("Selecione um motorista.");
  const m = parseFloat($("meta").value);
  if (isNaN(m) || m<=0) return alert("Meta inválida.");
  motoristas[motoristaAtual].meta = m;
  await storageSaveAll(motoristas, motoristaAtual);
  atualizarPainel();
}
function exportarCSV(){
  if (!motoristaAtual) return;
  const linhas = [["Data","Descrição","Tipo","Valor"]];
  motoristas[motoristaAtual].transacoes.forEach(t=>{
    linhas.push([t.data, t.descricao, t.tipo, String(t.valor).replace(".", ",")]);
  });
  const csv = linhas.map(l=>l.join(",")).join("\n");
  const blob = new Blob([csv], {type:"text/csv;charset=utf-8"});
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `transacoes_${motoristaAtual}.csv`;
  a.click(); URL.revokeObjectURL(a.href);
}

// ===================== Relatórios =====================
async function gerarPDF(){
  if (!motoristaAtual) return;
  const dados = motoristas[motoristaAtual];
  const { jsPDF } = window.jspdf;
  const doc = new jsPDF();

  doc.setFontSize(16);
  doc.text(`Relatório - ${motoristaAtual}`, 14, 16);
  doc.setFontSize(11);
  doc.text(`Moeda: ${prefs.currency} | Idioma: ${prefs.locale}`, 14, 22);

  const receitas = dados.transacoes.filter(t=>t.valor>0).reduce((a,t)=>a+t.valor,0);
  const despesas = Math.abs(dados.transacoes.filter(t=>t.valor<0).reduce((a,t)=>a+t.valor,0));
  const saldo = receitas - despesas;
  doc.text(`Receitas: ${money(receitas)} | Despesas: ${money(despesas)} | Saldo: ${money(saldo)}`, 14, 30);

  // gráfico
  const img = $("financeChart").toDataURL("image/png", 1.0);
  doc.addImage(img, "PNG", 14, 36, 180, 60);

  const rows = dados.transacoes.map(t=>[t.data, t.descricao, t.tipo, money(t.valor)]);
  doc.autoTable({ startY: 100, head: [["Data","Descrição","Tipo","Valor"]], body: rows });

  doc.save(`relatorio_${motoristaAtual}.pdf`);
}
async function gerarExcel(){
  if (!motoristaAtual) return;
  const dados = motoristas[motoristaAtual];
  const wsData = [["Data","Descrição","Tipo","Valor (numérico)","Valor (formatado)"],
    ...dados.transacoes.map(t=>[t.data, t.descricao, t.tipo, t.valor, money(t.valor)])];
  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.aoa_to_sheet(wsData);
  XLSX.utils.book_append_sheet(wb, ws, "Transações");
  XLSX.writeFile(wb, `transacoes_${motoristaAtual}.xlsx`);
}

// ===================== Login anônimo =====================
async function loginAnon(){
  if (!useCloud) return alert("Firebase não configurado — usando armazenamento local.");
  try {
    const cred = await auth.signInAnonymously();
    currentUser = cred.user;
    $("userInfo").textContent = `Conectado: ${currentUser.uid.slice(0,6)}...`;
    $("cloudStatus").textContent = "Sincronizando com Firestore…";
    await storageLoadPrefs();
    await inicializarDados();
    $("cloudStatus").textContent = "Sincronizado ✔";
  } catch(e){
    console.error(e);
    $("cloudStatus").textContent = "Falha no login; usando LocalStorage.";
  }
}

// ===================== Eventos =====================
function wireEvents(){
  $("btnLogin")?.addEventListener("click", loginAnon);
  $("toggleTheme")?.addEventListener("click", alternarTema);

  $("adicionarMotoristaBtn")?.addEventListener("click", adicionarMotorista);
  $("removerMotoristaBtn")?.addEventListener("click", removerMotorista);
  $("motoristaSelect")?.addEventListener("change", trocarMotorista);

  $("financeForm")?.addEventListener("submit", adicionarTransacao);
  $("setMetaBtn")?.addEventListener("click", definirMeta);
  $("exportBtn")?.addEventListener("click", exportarCSV);

  $("btnPdf")?.addEventListener("click", gerarPDF);
  $("btnExcel")?.addEventListener("click", gerarExcel);

  $("savePrefsBtn")?.addEventListener("click", async ()=>{
    prefs.locale = $("localeSelect").value || "pt-BR";
    prefs.currency = $("currencySelect").value || "BRL";
    await storageSavePrefs();
    atualizarPainel();
    alert("Preferências salvas!");
  });

  historicoTbody?.addEventListener("click", (e)=>{
    const btn = e.target.closest("button"); if (!btn) return;
    const i = Number(btn.dataset.i);
    if (btn.dataset.act === "edit") editarTransacao(i);
    if (btn.dataset.act === "del") removerTransacao(i);
  });
}

// ===================== Boot =====================
(async function init(){
  wireEvents();
  // if (useCloud) await loginAnon(); // descomente para login auto
  await inicializarDados();
})();


//

const inputs = document.querySelectorAll("input");
const grossProfitEl = document.getElementById("grossProfit");
const marginPercentEl = document.getElementById("marginPercent");
const monthlyProfitEl = document.getElementById("monthlyProfit");
const monthlyRevenueEl = document.getElementById("monthlyRevenue");

const pieCtx = document.getElementById("pieChart").getContext("2d");
const barCtx = document.getElementById("barChart").getContext("2d");

let pieChart, barChart;

function calculate() {
  const kmPerTrip = +document.getElementById("kmPerTrip").value;
  const fuelPrice = +document.getElementById("fuelPrice").value;
  const fuelEfficiency = +document.getElementById("fuelEfficiency").value;
  const freightValue = +document.getElementById("freightValue").value;
  const tollCost = +document.getElementById("tollCost").value;
  const maintenanceCost = +document.getElementById("maintenanceCost").value;
  const driverCost = +document.getElementById("driverCost").value;
  const otherCosts = +document.getElementById("otherCosts").value;
  const tripsPerMonth = +document.getElementById("tripsPerMonth").value;

  const fuelCost = (kmPerTrip / fuelEfficiency) * fuelPrice;
  const totalTripCosts = fuelCost + tollCost + maintenanceCost + driverCost + otherCosts;
  const grossProfit = freightValue - totalTripCosts;
  const marginPercent = (grossProfit / freightValue) * 100;

  const monthlyRevenue = freightValue * tripsPerMonth;
  const monthlyCosts = totalTripCosts * tripsPerMonth;
  const monthlyProfit = grossProfit * tripsPerMonth;

  grossProfitEl.textContent = `R$ ${grossProfit.toFixed(2)}`;
  marginPercentEl.textContent = `${marginPercent.toFixed(1)}%`;
  monthlyProfitEl.textContent = `R$ ${monthlyProfit.toFixed(2)}`;
  monthlyRevenueEl.textContent = `R$ ${monthlyRevenue.toFixed(2)}`;

  // Pie chart
  const pieData = {
    labels: ["Combustível", "Pedágios", "Manutenção", "Motorista", "Outros"],
    datasets: [{
      data: [fuelCost, tollCost, maintenanceCost, driverCost, otherCosts],
      backgroundColor: ["#0088FE", "#FF8042", "#00C49F", "#FFBB28", "#AA336A"]
    }]
  };

  if (pieChart) pieChart.destroy();
  pieChart = new Chart(pieCtx, { type: "pie", data: pieData });

  // Bar chart
  const barData = {
    labels: ["Receita", "Custos", "Lucro"],
    datasets: [{
      label: "Mensal (R$)",
      data: [monthlyRevenue, monthlyCosts, monthlyProfit],
      backgroundColor: "#4F46E5"
    }]
  };

  if (barChart) barChart.destroy();
  barChart = new Chart(barCtx, { type: "bar", data: barData });
}

inputs.forEach(input => input.addEventListener("input", calculate));
calculate();


