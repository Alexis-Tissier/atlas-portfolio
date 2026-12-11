// Audited, pure Atlas 0.1.24 projection math. No DOM, storage, IPC or I/O.
export const funds = [
  { id: 'livretA',    label: 'Livret A',      cat: 'safe',     cap: 22950,    color: '#10B981', defRate: 2.4, defFee: 0.0 },
  { id: 'ldds',       label: 'LDDS',          cat: 'safe',     cap: 12000,    color: '#34D399', defRate: 2.4, defFee: 0.0 },
  { id: 'lep',        label: 'LEP',           cat: 'safe',     cap: 10000,    color: '#059669',       defRate: 3.5, defFee: 0.0 },
  { id: 'fondsEuros', label: 'Fonds Euros',   cat: 'safe',     cap: Infinity, color: '#0EA5E9',         defRate: 3.0, defFee: 0.0 },
  { id: 'pea',        label: 'PEA',           cat: 'bourse',   cap: 150000,   color: '#4F46E5',   defRate: 7.0, defFee: 0.3 },
  { id: 'cto',        label: 'Compte-Titres', cat: 'bourse',   cap: Infinity, color: '#8B5CF6',   defRate: 7.0, defFee: 0.2 },
  { id: 'av',         label: 'Assurance-Vie', cat: 'bourse',   cap: Infinity, color: '#EC4899',       defRate: 5.5, defFee: 0.6 },
  { id: 'pee',        label: 'PEE',           cat: 'salariale',cap: Infinity, color: '#0D9488',      defRate: 6.5, defFee: 0.5 },
  { id: 'per',        label: 'PER',           cat: 'retraite', cap: Infinity, color: '#9333EA',  defRate: 6.5, defFee: 0.6 }
];

const PS_RATE = 0.172;
const PFU_RATE = 0.30;
const AV_ABATTEMENT = 4600;

function emptyAmounts(overrides = {}) {
  return Object.assign({
    livretA: 0, ldds: 0, lep: 0, fondsEuros: 0,
    pea: 0, cto: 0, av: 0, pee: 0, per: 0
  }, overrides);
}

function defaultExpert() {
  const exp = {};
  funds.forEach(f => { exp[f.id] = { rate: f.defRate, fee: f.defFee }; });
  return exp;
}

export function createStage(overrides = {}) {
  const amounts = emptyAmounts(overrides.amounts || {});
  const total = Object.values(amounts).reduce((a, b) => a + b, 0);
  const pcts = {};
  funds.forEach(f => { pcts[f.id] = total > 0 ? Math.round((amounts[f.id] / total) * 1000) / 10 : 0; });
  return Object.assign({
    name: 'Nouveau palier',
    duration: 5,
    allocMode: 'eur',
    monthlyTotal: total,
    amounts,
    pcts
  }, overrides, { amounts, pcts, monthlyTotal: overrides.monthlyTotal !== undefined ? overrides.monthlyTotal : total });
}

export function createEvent(type, overrides = {}) {
  const uid = 'ev_' + Math.random().toString(36).slice(2, 9);
  if (type === 'immo') {
    const base = {
      id: uid, type: 'immo', year: 5, label: 'Achat Immobilier',
      immoType: 'RP', price: 220000, notaryPct: 7.5, apport: 25000,
      apportMode: 'auto', // 'auto' | 'manual'
      apportSources: emptyAmounts(),
      duration: 20, rate: 3.5, rent: 950, chargesMonthly: 180, revalPct: 1.5, expanded: false
    };
    const merged = Object.assign(base, overrides);
    merged.apportSources = emptyAmounts(overrides.apportSources || {});
    return merged;
  }
  if (type === 'transfer') {
    return Object.assign({
      id: uid, type: 'transfer', year: 2, label: 'Arbitrage Livret A → PEA',
      source: 'livretA', target: 'pea', amountMode: 'eur', // 'eur' | 'pct'
      amount: 5000, pct: 50, expanded: false
    }, overrides);
  }
  if (type === 'inflow') {
    return Object.assign({
      id: uid, type: 'inflow', year: 6, label: 'Prime / Héritage',
      amount: 20000, target: 'pea', expanded: false
    }, overrides);
  }
  return Object.assign({
    id: uid, type: 'expense', year: 8, label: 'Retrait Liquidités / Projet',
    amount: 10000, source: 'cascade', // 'cascade' | 'allLivrets' | fundId
    expanded: false
  }, overrides);
}

export function createDefaultScenario() {
  const state = {
  initMode: 'eur',
  initTotal: 0,
  initAmounts: emptyAmounts(),
  initPcts: emptyAmounts(),
  baseline: { other: 0, personal: 0, property: 0, debt: 0 },
  tmi: 0,
  inflationActive: false,
  inflationRate: 2.0,
  expert: defaultExpert(),
  peeConfig: {
    abondementPct: 0,
    abondementCapAnnual: 0
  },
  perConfig: {
    deductEnabled: false,
    deductCapAnnual: 0,
    taxSavingMode: 'reinvest', // 'reinvest' | 'reduceEffort'
    exitTmi: 0
  },
  showCone: false,
  chartMode: 'detailed',
  fire: {
    targetMonthly: 2500,
    swr: 4.0,
    includeImmoRent: true,
    showLine: true
  },
  selectedStageIdx: 0,
  stages: [createStage({name:'Scénario de départ',duration:10})],
  events: []
};
  return state;
}
export function createExample(key, base = createDefaultScenario()) {
  const state = structuredClone(base);
  state.initMode = 'eur';
  state.baseline = { other: 0, personal: 0, property: 0, debt: 0 };
  state.expert = defaultExpert();
  state.peeConfig = { abondementPct: 100, abondementCapAnnual: 3709 };
  state.perConfig = { deductEnabled: true, deductCapAnnual: 37094, taxSavingMode: 'reinvest', exitTmi: 11 };

  if (key === 'achatRp' || key === 'salarieOpti') {
    state.tmi = 30;
    state.initAmounts = emptyAmounts({ livretA: 15000, ldds: 6000, pea: 8000, pee: 5000 });
    state.stages = [
      createStage({ name: 'Préparation apport RP', duration: 5, amounts: { livretA: 250, ldds: 100, pea: 250, pee: 250 } }),
      createStage({ name: 'Post-achat & Bourse', duration: 10, amounts: { livretA: 100, pea: 500, pee: 250, per: 200 } }),
      createStage({ name: 'Préparation retraite', duration: 10, amounts: { fondsEuros: 200, pea: 450, pee: 250, per: 400 } })
    ];
    state.events = [
      createEvent('transfer', { year: 2, label: 'Transfert Livret A → PEA', source: 'livretA', target: 'pea', amountMode: 'eur', amount: 5000 }),
      createEvent('immo', {
        year: 5, label: 'Achat Résidence Principale', immoType: 'RP', price: 250000, apport: 30000,
        apportMode: 'manual', apportSources: { livretA: 15000, ldds: 7000, pee: 8000 },
        duration: 20, rate: 3.4, notaryPct: 7.5, chargesMonthly: 160
      }),
      createEvent('expense', { year: 10, label: 'Travaux / Ameublement', amount: 8000, source: 'livretA' })
    ];
    state.fire.targetMonthly = 2500;
  } else if (key === 'fire4') {
    state.tmi = 30;
    state.initAmounts = emptyAmounts({ livretA: 20000, ldds: 5000, pea: 20000, cto: 5000, pee: 5000 });
    state.stages = [
      createStage({ name: 'Phase Accumulation', duration: 10, amounts: { livretA: 100, pea: 1000, cto: 300, pee: 300 } }),
      createStage({ name: 'Accélération FIRE', duration: 10, amounts: { pea: 900, cto: 800, pee: 300, per: 200 } }),
      createStage({ name: 'Sécurisation', duration: 5, amounts: { fondsEuros: 600, av: 600 } })
    ];
    state.events = [
      createEvent('transfer', { year: 2, label: 'Arbitrage Livret A → PEA (50%)', source: 'livretA', target: 'pea', amountMode: 'pct', pct: 50 }),
      createEvent('inflow', { year: 6, label: 'Bonus / Stock-options', amount: 25000, target: 'pea' })
    ];
    state.fire.targetMonthly = 2800;
    state.fire.swr = 4.0;
  } else if (key === 'complet') {
    state.tmi = 30;
    state.initAmounts = emptyAmounts({ livretA: 18000, ldds: 6000, pea: 12000, pee: 4000 });
    state.stages = [
      createStage({ name: 'Constitution apport', duration: 3, amounts: { livretA: 400, pea: 300, pee: 250 } }),
      createStage({ name: 'Immobilier & Bourse', duration: 12, amounts: { pea: 500, pee: 250, per: 200, av: 150 } }),
      createStage({ name: 'Consolidation & Rente', duration: 10, amounts: { fondsEuros: 300, pea: 500, per: 350 } })
    ];
    state.events = [
      createEvent('immo', { year: 3, label: 'Résidence Principale', immoType: 'RP', price: 240000, apport: 25000, apportMode: 'auto', duration: 20, rate: 3.4, notaryPct: 7.5, chargesMonthly: 150 }),
      createEvent('immo', { year: 8, label: 'Studio LMNP', immoType: 'LMNP', price: 170000, apport: 18000, apportMode: 'auto', duration: 20, rate: 3.6, rent: 880, chargesMonthly: 170, notaryPct: 7.5 }),
      createEvent('expense', { year: 14, label: 'Travaux / Véhicule', amount: 15000, source: 'cascade' })
    ];
    state.fire.targetMonthly = 3000;
  }

  state.initTotal = funds.reduce((sum,f) => sum + state.initAmounts[f.id], 0);
  state.initPcts = Object.fromEntries(funds.map(f => [f.id, state.initTotal > 0 ? Math.round(state.initAmounts[f.id] / state.initTotal * 1000) / 10 : 0]));
  state.selectedStageIdx = 0;
  return state;
}
const baselineNet = cfg => cfg.baseline.other + cfg.baseline.personal + cfg.baseline.property - cfg.baseline.debt;
const fmtEur = (n) => new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 }).format(Math.round(isFinite(n) ? n : 0));
function computeEnvelopeExitTax(id, bal, inv, deductedInv, ageMonths, cfg) {
  const gains = Math.max(0, bal - inv);
  const years = ageMonths / 12;
  if (id === 'cto') return gains * PFU_RATE;
  if (id === 'pea') return years >= 5 ? gains * PS_RATE : gains * PFU_RATE;
  if (id === 'av') {
    if (years < 8) return gains * PFU_RATE;
    return gains * PS_RATE + Math.max(0, gains - AV_ABATTEMENT) * 0.075;
  }
  if (id === 'pee') {
    // Exonération d'IR sur abondement et plus-values : seuls les PS (17,2%) s'appliquent sur les PV
    return gains * PS_RATE;
  }
  if (id === 'per') {
    // Sortie en capital : versements déduits imposés au TMI de sortie + PV au PFU 30%
    const taxOnCap = Math.max(0, deductedInv) * ((cfg.perConfig.exitTmi || 0) / 100);
    const taxOnGains = gains * PFU_RATE;
    return taxOnCap + taxOnGains;
  }
  return 0;
}

export function simulate(cfg) {
  const totalYears = Math.min(40, Math.max(1, cfg.stages.reduce((s, st) => s + st.duration, 0)));
  const totalMonths = totalYears * 12;

  const acc = {};
  funds.forEach(f => {
    acc[f.id] = { bal: 0, pess: 0, opt: 0, inv: 0, deductedInv: 0, yearInt: 0, openMonth: null };
  });

  const alertsFlags = {
    capOverflow: false,
    apportShortfall: [],
    expenseShortfall: [],
    effortOverflow: false,
    rpUnlockUsed: false,
    transferWarnings: []
  };
  const executionLog = [];

  let totalEffort = 0;
  let totalPeeAbondement = 0;
  let totalPerTaxSaving = 0;
  let peeAbondThisYear = 0;
  let perDeductThisYear = 0;

  function deposit(fundId, amount, month, applyPerks = true) {
    if (amount <= 0) return;
    const f = funds.find(x => x.id === fundId);
    if (!f) return;
    const a = acc[fundId];

    let room = Infinity;
    if (f.cap !== Infinity) {
      room = f.id === 'pea' ? Math.max(0, f.cap - a.inv) : Math.max(0, f.cap - a.bal);
    }
    const put = Math.min(amount, room);

    if (put > 0) {
      if (a.openMonth === null) a.openMonth = month;
      a.bal += put;
      a.pess += put;
      a.opt += put;
      a.inv += put;

      // Avantage PEE : Abondement employeur plafonné annuellement
      if (fundId === 'pee' && applyPerks && month > 0 && cfg.peeConfig.abondementPct > 0) {
        const roomAbond = Math.max(0, cfg.peeConfig.abondementCapAnnual - peeAbondThisYear);
        const abond = Math.min(put * (cfg.peeConfig.abondementPct / 100), roomAbond);
        if (abond > 0) {
          peeAbondThisYear += abond;
          totalPeeAbondement += abond;
          a.bal += abond;
          a.pess += abond;
          a.opt += abond;
          a.inv += abond;
        }
      }

      // Avantage PER : Déduction fiscale au TMI actuel
      if (fundId === 'per' && applyPerks && month > 0 && cfg.perConfig.deductEnabled && cfg.tmi > 0) {
        const roomDeduct = Math.max(0, cfg.perConfig.deductCapAnnual - perDeductThisYear);
        const deducted = Math.min(put, roomDeduct);
        if (deducted > 0) {
          perDeductThisYear += deducted;
          a.deductedInv += deducted;
          const taxSaving = deducted * (cfg.tmi / 100);
          totalPerTaxSaving += taxSaving;
          if (cfg.perConfig.taxSavingMode === 'reinvest') {
            deposit('pea', taxSaving, month, false);
          } else {
            totalEffort = Math.max(0, totalEffort - taxSaving);
          }
        }
      }
    }

    const excess = amount - put;
    if (excess > 0.01) {
      if (month > 0) alertsFlags.capOverflow = true;
      if (fundId === 'pea') deposit('cto', excess, month, false);
      else deposit('pea', excess, month, false);
    }
  }

  function withdrawFromFund(fundId, grossRequested, month, isRpUnlock = false) {
    const a = acc[fundId];
    if (!a || a.bal <= 0 || grossRequested <= 0) return { gross: 0, tax: 0, net: 0 };
    const gross = Math.min(a.bal, grossRequested);
    const ratio = a.bal > 0 ? gross / a.bal : 0;
    const invPortion = a.inv * ratio;
    const deductedPortion = a.deductedInv * ratio;
    const ageM = a.openMonth !== null ? (month - a.openMonth) : 0;

    let tax = 0;
    if (['cto', 'pea', 'av', 'pee', 'per'].includes(fundId)) {
      tax = computeEnvelopeExitTax(fundId, gross, invPortion, deductedPortion, ageM, cfg);
      if (isRpUnlock && (fundId === 'pee' || fundId === 'per')) {
        alertsFlags.rpUnlockUsed = true;
      }
    }

    a.bal = Math.max(0, a.bal - gross);
    a.pess = Math.max(0, a.pess * (1 - ratio));
    a.opt = Math.max(0, a.opt * (1 - ratio));
    a.inv = Math.max(0, a.inv - invPortion);
    a.deductedInv = Math.max(0, a.deductedInv - deductedPortion);

    return { gross, tax, net: Math.max(0, gross - tax) };
  }

  function withdrawCascade(netNeeded, month, allowBourse = false, allowRpUnlock = false) {
    let remNet = netNeeded;
    const order = ['livretA', 'ldds', 'lep', 'fondsEuros'];
    if (allowRpUnlock) order.push('pee', 'per');
    if (allowBourse) order.push('cto', 'av', 'pea');

    const details = [];
    let totalTax = 0;
    let totalNet = 0;

    for (const id of order) {
      if (remNet <= 0.01) break;
      if (acc[id].bal <= 0.01) continue;
      const res = withdrawFromFund(id, remNet, month, allowRpUnlock);
      if (res.gross > 0.01) {
        details.push({ id, gross: res.gross, tax: res.tax, net: res.net });
        totalTax += res.tax;
        totalNet += res.net;
        remNet = Math.max(0, remNet - res.net);
      }
    }
    return { shortfall: remNet, details, totalTax, totalNet };
  }

  // 1. Capital initial T=0
  funds.forEach(f => {
    const amt = cfg.initAmounts[f.id] || 0;
    if (amt > 0) {
      const a = acc[f.id];
      // A current valuation is not a new contribution. Keep every euro
      // in its source envelope at t=0, including balances over a cap.
      a.bal = amt; a.pess = amt; a.opt = amt; a.inv = amt; a.openMonth = 0;
      totalEffort += amt;
    }
  });

  const properties = [];
  const stageBoundaries = [];
  let accY = 0;
  cfg.stages.forEach((st, idx) => {
    stageBoundaries.push({
      index: idx, name: st.name, startYear: accY, endYear: accY + st.duration,
      startMonth: accY * 12 + 1, endMonth: (accY + st.duration) * 12
    });
    accY += st.duration;
  });

  const initSafe = ['livretA', 'ldds', 'lep', 'fondsEuros'].reduce((s, id) => s + acc[id].bal, 0);
  const initBourse = ['pea', 'cto', 'av'].reduce((s, id) => s + acc[id].bal, 0);
  const initSalRet = acc.pee.bal + acc.per.bal;
  const staticAssets = cfg.baseline.other + cfg.baseline.personal + cfg.baseline.property;
  const staticLiabilities = cfg.baseline.debt;

  const labels = ['An 0'];
  const series = {
    capitalVerses: [totalEffort],
    safeNet: [initSafe],
    bourseNet: [initBourse],
    salRetNet: [initSalRet],
    immoNet: [0],
    staticAssets: [staticAssets],
    staticLiabilities: [-staticLiabilities],
    totalNet: [totalEffort + baselineNet(cfg)],
    totalPess: [totalEffort + baselineNet(cfg)],
    totalOpt: [totalEffort + baselineNet(cfg)],
    productiveNet: [initSafe + initBourse + initSalRet],
    fireRenteMonthly: [((initSafe + initBourse + initSalRet) * (cfg.fire.swr / 100)) / 12]
  };

  const stageSummaries = [];
  let fireCrossoverYear = null;
  const fireCapitalTarget = (cfg.fire.targetMonthly * 12) / (cfg.fire.swr / 100);

  // Taux mensuels des enveloppes financières dynamiques
  const marketRates = {};
  ['pea', 'cto', 'av', 'pee', 'per'].forEach(id => {
    const netA = ((cfg.expert[id]?.rate ?? 6.5) - (cfg.expert[id]?.fee ?? 0.5)) / 100;
    marketRates[id] = {
      med: Math.pow(1 + Math.max(-0.5, netA), 1 / 12) - 1,
      pess: Math.pow(1 + Math.max(-0.5, netA - 0.025), 1 / 12) - 1,
      opt: Math.pow(1 + netA + 0.025, 1 / 12) - 1
    };
  });

  // Boucle mois par mois
  for (let m = 1; m <= totalMonths; m++) {
    // Réinitialisation des plafonds annuels PEE / PER au 1er mois de chaque année
    if (m % 12 === 1) {
      peeAbondThisYear = 0;
      perDeductThisYear = 0;
    }

    const sb = stageBoundaries.find(b => m >= b.startMonth && m <= b.endMonth) || stageBoundaries[stageBoundaries.length - 1];
    const st = cfg.stages[sb.index];

    // A. Événements Ponctuels programmés ce mois-ci
    const monthEvents = cfg.events.filter(ev => ((Math.max(1, Math.round(ev.year)) - 1) * 12 + 1) === m);
    for (const ev of monthEvents) {
      if (ev.type === 'immo') {
        const allowRp = ev.immoType === 'RP';
        let details = [], totalTax = 0, totalNet = 0, shortfall = 0;

        if (ev.apportMode === 'manual') {
          let collectedNet = 0;
          funds.forEach(f => {
            const req = ev.apportSources?.[f.id] || 0;
            if (req > 0) {
              const res = withdrawFromFund(f.id, req, m, allowRp);
              if (res.gross > 0.01) {
                details.push({ id: f.id, gross: res.gross, tax: res.tax, net: res.net });
                totalTax += res.tax;
                collectedNet += res.net;
              }
            }
          });
          totalNet = collectedNet;
          shortfall = Math.max(0, ev.apport - collectedNet);
        } else {
          const resC = withdrawCascade(ev.apport, m, false, allowRp);
          details = resC.details;
          totalTax = resC.totalTax;
          totalNet = resC.totalNet;
          shortfall = resC.shortfall;
        }

        if (shortfall > 100) {
          alertsFlags.apportShortfall.push(`An ${ev.year} (${ev.label}) : manque ${fmtEur(shortfall)} pour l'apport.`);
          totalEffort += shortfall;
        }
        executionLog.push({
          year: ev.year, type: 'immo', label: `Apport ${ev.label}`,
          requested: ev.apport, details, tax: totalTax, net: totalNet, shortfall
        });

        const frais = ev.price * (ev.notaryPct / 100);
        const loanAmount = Math.max(0, ev.price + frais - ev.apport);
        const loanMonths = Math.max(1, ev.duration * 12);
        const rM = (ev.rate / 100) / 12;
        const mensualite = loanAmount > 0
          ? (rM > 0 ? loanAmount * (rM / (1 - Math.pow(1 + rM, -loanMonths))) : loanAmount / loanMonths)
          : 0;
        properties.push({
          type: ev.immoType, value: ev.price, basePrice: ev.price, crd: loanAmount,
          mensualite, rM, monthsLeft: loanMonths,
          rent: ev.immoType === 'RP' ? 0 : (ev.rent || 0),
          chargesMonthly: ev.chargesMonthly || 0,
          revalM: Math.pow(1 + (ev.revalPct || 0) / 100, 1 / 12) - 1
        });
      } else if (ev.type === 'transfer') {
        const src = ev.source || 'livretA';
        const dst = ev.target || 'pea';
        if (src !== dst) {
          const avail = acc[src]?.bal || 0;
          const req = ev.amountMode === 'pct' ? avail * ((ev.pct || 0) / 100) : (ev.amount || 0);
          const ageM = acc[src]?.openMonth !== null ? (m - acc[src].openMonth) : 0;
          if (src === 'pea' && ageM < 60 && req > 0) {
            alertsFlags.transferWarnings.push(`An ${ev.year} (${ev.label}) : retrait PEA avant 5 ans (PFU 30% appliqué).`);
          } else if (src === 'per' && req > 0) {
            alertsFlags.transferWarnings.push(`An ${ev.year} (${ev.label}) : sortie anticipée PER simulée (normalement bloqué jusqu'à la retraite).`);
          }
          const res = withdrawFromFund(src, req, m, false);
          if (res.net > 0.01) {
            deposit(dst, res.net, m, true);
          }
          executionLog.push({
            year: ev.year, type: 'transfer',
            label: `${ev.label} (${funds.find(f => f.id === src)?.label} → ${funds.find(f => f.id === dst)?.label})`,
            requested: req,
            details: res.gross > 0 ? [{ id: src, gross: res.gross, tax: res.tax, net: res.net }] : [],
            tax: res.tax, net: res.net, shortfall: Math.max(0, req - res.gross)
          });
        }
      } else if (ev.type === 'inflow') {
        deposit(ev.target || 'pea', ev.amount || 0, m, true);
      } else if (ev.type === 'expense') {
        const srcMode = ev.source || 'cascade';
        let details = [], totalTax = 0, totalNet = 0, shortfall = 0, requested = ev.amount || 0;

        if (srcMode === 'allLivrets') {
          requested = 0;
          ['livretA', 'ldds', 'lep'].forEach(id => {
            if (acc[id].bal > 0.01) {
              const res = withdrawFromFund(id, acc[id].bal, m, false);
              requested += res.gross;
              details.push({ id, gross: res.gross, tax: res.tax, net: res.net });
              totalTax += res.tax;
              totalNet += res.net;
            }
          });
        } else if (srcMode === 'cascade') {
          const resC = withdrawCascade(requested, m, true, false);
          details = resC.details; totalTax = resC.totalTax; totalNet = resC.totalNet; shortfall = resC.shortfall;
        } else {
          const res = withdrawFromFund(srcMode, requested, m, false);
          if (res.gross > 0.01) details.push({ id: srcMode, gross: res.gross, tax: res.tax, net: res.net });
          totalTax = res.tax; totalNet = res.net; shortfall = Math.max(0, requested - res.net);
        }

        if (shortfall > 100) {
          alertsFlags.expenseShortfall.push(`An ${ev.year} (${ev.label}) : liquidités insuffisantes (manque ${fmtEur(shortfall)}).`);
        }
        executionLog.push({
          year: ev.year, type: 'expense', label: ev.label,
          requested, details, tax: totalTax, net: totalNet, shortfall
        });
      }
    }

    // B. Immobilier actif
    let netImmoCfM = 0;
    let locatifNetRentM = 0;
    for (const p of properties) {
      p.value *= (1 + p.revalM);
      let mens = 0, interestM = 0;
      if (p.monthsLeft > 0 && p.crd > 0) {
        mens = p.mensualite;
        interestM = p.crd * p.rM;
        p.crd = Math.max(0, p.crd - Math.min(p.crd, mens - interestM));
        p.monthsLeft--;
      }
      const chargesM = p.chargesMonthly;
      let taxM = 0;
      const taxRateLoc = (cfg.tmi / 100) + PS_RATE;
      if (p.type === 'NU' || p.type === 'SCPI') {
        taxM = Math.max(0, p.rent * 0.70) * taxRateLoc;
      } else if (p.type === 'LMNP') {
        const amortM = (p.basePrice * 0.85) / (25 * 12);
        taxM = Math.max(0, p.rent - chargesM - interestM - amortM) * taxRateLoc;
      }
      const cfProp = p.rent - mens - chargesM - taxM;
      netImmoCfM += cfProp;
      if (p.type !== 'RP') locatifNetRentM += Math.max(0, cfProp);
    }

    // C. Versements mensuels du palier couplés au cash-flow immo
    const plannedMonthly = funds.reduce((s, f) => s + (st.amounts[f.id] || 0), 0);
    let availableFinM = plannedMonthly + netImmoCfM;
    if (availableFinM < 0) {
      alertsFlags.effortOverflow = true;
      totalEffort += (-netImmoCfM);
      availableFinM = 0;
    } else {
      totalEffort += plannedMonthly;
    }

    if (availableFinM > 0 && plannedMonthly > 0) {
      const ratio = availableFinM / plannedMonthly;
      funds.forEach(f => {
        const amt = (st.amounts[f.id] || 0) * ratio;
        if (amt > 0) deposit(f.id, amt, m, true);
      });
    } else if (availableFinM > 0 && plannedMonthly === 0) {
      deposit('pea', availableFinM, m, false);
    }

    // D. Intérêts Livrets & Fonds Euros
    for (const id of ['livretA', 'ldds', 'lep', 'fondsEuros']) {
      const rA = ((cfg.expert[id]?.rate ?? 2.4) - (cfg.expert[id]?.fee ?? 0)) / 100;
      acc[id].yearInt += acc[id].bal * (rA / 12);
      if (m % 12 === 0) {
        const ps = id === 'fondsEuros' ? PS_RATE : 0;
        acc[id].bal += acc[id].yearInt * (1 - ps);
        acc[id].yearInt = 0;
      }
    }

    // E. Performance mensuelle Marchés (PEA, CTO, AV, PEE, PER)
    for (const id of ['pea', 'cto', 'av', 'pee', 'per']) {
      acc[id].bal *= (1 + marketRates[id].med);
      acc[id].pess *= (1 + marketRates[id].pess);
      acc[id].opt *= (1 + marketRates[id].opt);
    }

    // F. Bilan de fin d'année
    if (m % 12 === 0) {
      const year = m / 12;
      const deflator = cfg.inflationActive ? Math.pow(1 + cfg.inflationRate / 100, year) : 1;

      const netByFund = {};
      let bourseNet = 0, salRetNet = 0, safeNet = 0;
      let pessSum = 0, optSum = 0;

      funds.forEach(f => {
        const a = acc[f.id];
        if (f.cat === 'safe') {
          netByFund[f.id] = a.bal / deflator;
          safeNet += a.bal;
          pessSum += a.bal;
          optSum += a.bal;
        } else {
          const ageM = a.openMonth !== null ? (m - a.openMonth) : 0;
          const netVal = a.bal - computeEnvelopeExitTax(f.id, a.bal, a.inv, a.deductedInv, ageM, cfg);
          const netPess = a.pess - computeEnvelopeExitTax(f.id, a.pess, a.inv, a.deductedInv, ageM, cfg);
          const netOpt = a.opt - computeEnvelopeExitTax(f.id, a.opt, a.inv, a.deductedInv, ageM, cfg);
          netByFund[f.id] = netVal / deflator;
          if (f.cat === 'bourse') bourseNet += netVal;
          else salRetNet += netVal;
          pessSum += netPess;
          optSum += netOpt;
        }
      });

      const immoNet = properties.reduce((s, p) => s + Math.max(0, p.value - p.crd), 0);

      const safeDefl = safeNet / deflator;
      const bourseDefl = bourseNet / deflator;
      const salRetDefl = salRetNet / deflator;
      const immoDefl = immoNet / deflator;
      const totNetDefl = safeDefl + bourseDefl + salRetDefl + immoDefl + baselineNet(cfg) / deflator;
      const capDefl = totalEffort / deflator;

      const productiveDefl = safeDefl + bourseDefl + salRetDefl;
      const renteFinM = (productiveDefl * (cfg.fire.swr / 100)) / 12;
      const renteImmoM = cfg.fire.includeImmoRent ? (locatifNetRentM / deflator) : 0;
      const totalRenteM = renteFinM + renteImmoM;

      if (fireCrossoverYear === null && totalRenteM >= cfg.fire.targetMonthly) {
        fireCrossoverYear = year;
      }

      labels.push(`An ${year}`);
      series.capitalVerses.push(capDefl);
      series.safeNet.push(safeDefl);
      series.bourseNet.push(bourseDefl);
      series.salRetNet.push(salRetDefl);
      series.immoNet.push(immoDefl);
      series.totalNet.push(totNetDefl);
      series.staticAssets.push(staticAssets / deflator);
      series.staticLiabilities.push(-staticLiabilities / deflator);
      series.totalPess.push((pessSum + immoNet + baselineNet(cfg)) / deflator);
      series.totalOpt.push((optSum + immoNet + baselineNet(cfg)) / deflator);
      series.productiveNet.push(productiveDefl);
      series.fireRenteMonthly.push(totalRenteM);

      if (m === sb.endMonth) {
        stageSummaries.push({
          name: st.name, period: `Ans ${sb.startYear}–${sb.endYear}`,
          monthly: plannedMonthly, safe: safeDefl, bourse: bourseDefl,
          salRet: salRetDefl, immo: immoDefl, total: totNetDefl
        });
      }

      if (m === totalMonths) {
        // Sauvegarde de la répartition finale exacte par enveloppe
        series.finalByFund = netByFund;
        series.finalByFund.immo = immoDefl;
      }
    }
  }

  const lastIdx = series.totalNet.length - 1;
  const finalNet = series.totalNet[lastIdx];
  const finalEffort = series.capitalVerses[lastIdx];
  const finalCashAndProjected = finalNet - baselineNet(cfg) / (cfg.inflationActive ? Math.pow(1 + cfg.inflationRate / 100, totalYears) : 1);
  const finalGains = finalCashAndProjected - finalEffort;
  const finalProductive = series.productiveNet[lastIdx];
  const finalRenteTotal = series.fireRenteMonthly[lastIdx];
  const finalRenteFin = (finalProductive * (cfg.fire.swr / 100)) / 12;
  const finalDeflator = cfg.inflationActive ? Math.pow(1 + cfg.inflationRate / 100, totalYears) : 1;

  let cagr = 0;
  if (finalEffort > 0 && finalCashAndProjected > 0 && totalYears > 0) {
    const avgDur = totalYears * ((cfg.initTotal + Math.max(0, totalEffort - cfg.initTotal) * 0.5) / Math.max(1, totalEffort));
    cagr = (Math.pow(finalCashAndProjected / finalEffort, 1 / Math.max(1, avgDur)) - 1) * 100;
  }

  const fb = series.finalByFund || {};
  const liqAvail = (fb.livretA || 0) + (fb.ldds || 0) + (fb.lep || 0) + (fb.fondsEuros || 0) + (fb.cto || 0);
  const liqSemi = (fb.pea || 0) + (fb.av || 0) + (fb.pee || 0);
  const liqLocked = (fb.per || 0) + (fb.immo || 0);

  return {
    totalYears, labels, series, stageBoundaries, stageSummaries, alertsFlags, executionLog,
    finalByFund: fb,
    baseline: Object.fromEntries(Object.entries(cfg.baseline).map(([k, v]) => [k, v / finalDeflator])),
    liquidity: { avail: liqAvail, semi: liqSemi, locked: liqLocked },
    fire: {
      capitalTarget: fireCapitalTarget,
      productiveFinal: finalProductive,
      renteFinal: finalRenteTotal,
      renteFinFinal: finalRenteFin,
      renteImmoFinal: Math.max(0, finalRenteTotal - finalRenteFin),
      progressPct: fireCapitalTarget > 0 ? Math.min(100, (finalRenteTotal / cfg.fire.targetMonthly) * 100) : 0,
      crossoverYear: fireCrossoverYear
    },
    kpis: {
      finalNet, gains: finalGains, effort: finalEffort, cagr,
      peeAbondement: totalPeeAbondement / finalDeflator,
      perTaxSaving: totalPerTaxSaving / finalDeflator,
      fireRenteFinal: finalRenteTotal
    }
  };
}

