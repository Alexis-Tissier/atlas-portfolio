    // =========================================================================
    // 1. RÉFÉRENTIEL DES 9 ENVELOPPES & FISCALITÉ FRANÇAISE
    // =========================================================================
    const FUNDS = [
      { id: 'livretA',    label: 'Livret A',      cat: 'safe',     cap: 22950,    color: '#10B981', badgeBg: 'bg-emerald-50 text-emerald-700', defRate: 2.4, defFee: 0.0 },
      { id: 'ldds',       label: 'LDDS',          cat: 'safe',     cap: 12000,    color: '#34D399', badgeBg: 'bg-emerald-50 text-emerald-700', defRate: 2.4, defFee: 0.0 },
      { id: 'lep',        label: 'LEP',           cat: 'safe',     cap: 10000,    color: '#059669', badgeBg: 'bg-teal-50 text-teal-700',       defRate: 3.5, defFee: 0.0 },
      { id: 'fondsEuros', label: 'Fonds Euros',   cat: 'safe',     cap: Infinity, color: '#0EA5E9', badgeBg: 'bg-sky-50 text-sky-700',         defRate: 3.0, defFee: 0.0 },
      { id: 'pea',        label: 'PEA',           cat: 'bourse',   cap: 150000,   color: '#4F46E5', badgeBg: 'bg-indigo-50 text-indigo-700',   defRate: 7.0, defFee: 0.3 },
      { id: 'cto',        label: 'Compte-Titres', cat: 'bourse',   cap: Infinity, color: '#8B5CF6', badgeBg: 'bg-violet-50 text-violet-700',   defRate: 7.0, defFee: 0.2 },
      { id: 'av',         label: 'Assurance-Vie', cat: 'bourse',   cap: Infinity, color: '#EC4899', badgeBg: 'bg-pink-50 text-pink-700',       defRate: 5.5, defFee: 0.6 },
      { id: 'pee',        label: 'PEE',           cat: 'salariale',cap: Infinity, color: '#0D9488', badgeBg: 'bg-teal-100 text-teal-800',      defRate: 6.5, defFee: 0.5 },
      { id: 'per',        label: 'PER',           cat: 'retraite', cap: Infinity, color: '#9333EA', badgeBg: 'bg-purple-100 text-purple-800',  defRate: 6.5, defFee: 0.6 }
    ];

    const STAGE_COLORS = ['#10B981', '#4F46E5', '#D97706', '#0EA5E9', '#8B5CF6'];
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
      FUNDS.forEach(f => { exp[f.id] = { rate: f.defRate, fee: f.defFee }; });
      return exp;
    }

    function createStage(overrides = {}) {
      const amounts = emptyAmounts(overrides.amounts || {});
      const total = Object.values(amounts).reduce((a, b) => a + b, 0);
      const pcts = {};
      FUNDS.forEach(f => { pcts[f.id] = total > 0 ? Math.round((amounts[f.id] / total) * 1000) / 10 : 0; });
      return Object.assign({
        name: 'Nouveau palier',
        duration: 5,
        allocMode: 'eur',
        monthlyTotal: total,
        amounts,
        pcts
      }, overrides, { amounts, pcts, monthlyTotal: overrides.monthlyTotal !== undefined ? overrides.monthlyTotal : total });
    }

    function createEvent(type, overrides = {}) {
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

    let state = {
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
      stages: [],
      events: []
    };

    let frozen = { A: null, B: null };
    let mainChart = null;
    let lastSim = null;

    // =========================================================================
    // 2. PRÉRÉGLAGES (3 PARCOURS TYPES)
    // =========================================================================
    function applyPreset(key, silent = false) {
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

      syncInitFromAmounts();
      state.selectedStageIdx = 0;
      syncGlobalControls();
      renderAll();
      if (!silent) showToast('Parcours chargé');
    }

    // =========================================================================
    // 3. UTILITAIRES & SYNCHRONISATION MONTANTS <-> POURCENTAGES
    // =========================================================================
    const html = input => String(input ?? '').replace(/[&<>"']/g, c =>
      ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]);
    const baselineNet = cfg => cfg.baseline.other + cfg.baseline.personal + cfg.baseline.property - cfg.baseline.debt;
    const fmtEur = (n) => new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 }).format(Math.round(isFinite(n) ? n : 0));
    const fmtPct = (n, d = 1) => `${(isFinite(n) ? n : 0).toFixed(d).replace('.', ',')} %`;

    function showToast(msg) {
      const t = document.getElementById('toast');
      document.getElementById('toast-msg').textContent = msg;
      t.classList.remove('hidden');
      requestAnimationFrame(() => t.classList.remove('translate-y-2', 'opacity-0'));
      setTimeout(() => {
        t.classList.add('translate-y-2', 'opacity-0');
        setTimeout(() => t.classList.add('hidden'), 300);
      }, 2400);
    }

    function syncInitFromAmounts() {
      const tot = FUNDS.reduce((s, f) => s + (state.initAmounts[f.id] || 0), 0);
      state.initTotal = tot;
      FUNDS.forEach(f => {
        state.initPcts[f.id] = tot > 0 ? Math.round(((state.initAmounts[f.id] || 0) / tot) * 1000) / 10 : 0;
      });
    }

    function syncInitFromPcts() {
      FUNDS.forEach(f => {
        state.initAmounts[f.id] = Math.round(state.initTotal * ((state.initPcts[f.id] || 0) / 100));
      });
    }

    function syncStageFromAmounts(st) {
      const tot = FUNDS.reduce((s, f) => s + (st.amounts[f.id] || 0), 0);
      st.monthlyTotal = tot;
      FUNDS.forEach(f => {
        st.pcts[f.id] = tot > 0 ? Math.round(((st.amounts[f.id] || 0) / tot) * 1000) / 10 : 0;
      });
    }

    function syncStageFromPcts(st) {
      FUNDS.forEach(f => {
        st.amounts[f.id] = Math.round(st.monthlyTotal * ((st.pcts[f.id] || 0) / 100));
      });
    }

    function setInitMode(mode) {
      if (state.initMode === mode) return;
      if (mode === 'pct') syncInitFromAmounts();
      else syncInitFromPcts();
      state.initMode = mode;
      renderAll();
    }

    function normalizeInitPct() {
      const sum = FUNDS.reduce((s, f) => s + (state.initPcts[f.id] || 0), 0);
      if (sum <= 0) return;
      FUNDS.forEach(f => {
        state.initPcts[f.id] = Math.round(((state.initPcts[f.id] || 0) / sum) * 1000) / 10;
      });
      syncInitFromPcts();
      renderAll();
      showToast('Répartition initiale normalisée à 100 %');
    }

    function redirectInitCapExcess(fundId, targetId) {
      const f = FUNDS.find(x => x.id === fundId);
      const excess = Math.max(0, (state.initAmounts[fundId] || 0) - f.cap);
      if (excess <= 0) return;
      state.initAmounts[fundId] = f.cap;
      state.initAmounts[targetId] = (state.initAmounts[targetId] || 0) + excess;
      syncInitFromAmounts();
      renderAll();
      showToast(`Excédent de ${fmtEur(excess)} redirigé vers ${FUNDS.find(x => x.id === targetId).label}`);
    }

    function setStageAllocMode(mode) {
      const st = state.stages[state.selectedStageIdx];
      if (st.allocMode === mode) return;
      if (mode === 'pct') syncStageFromAmounts(st);
      else syncStageFromPcts(st);
      st.allocMode = mode;
      renderAll();
    }

    function normalizeStagePct() {
      const st = state.stages[state.selectedStageIdx];
      const sum = FUNDS.reduce((s, f) => s + (st.pcts[f.id] || 0), 0);
      if (sum <= 0) return;
      FUNDS.forEach(f => {
        st.pcts[f.id] = Math.round(((st.pcts[f.id] || 0) / sum) * 1000) / 10;
      });
      syncStageFromPcts(st);
      renderAll();
      showToast('Allocation du palier normalisée à 100 %');
    }

    // =========================================================================
    // 4. MOTEUR DE SIMULATION MOIS PAR MOIS (AVEC PEE & PER)
    // =========================================================================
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

    function simulate(cfg) {
      const totalYears = Math.min(40, Math.max(1, cfg.stages.reduce((s, st) => s + st.duration, 0)));
      const totalMonths = totalYears * 12;

      const acc = {};
      FUNDS.forEach(f => {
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
        const f = FUNDS.find(x => x.id === fundId);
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
      FUNDS.forEach(f => {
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
              FUNDS.forEach(f => {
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
                label: `${ev.label} (${FUNDS.find(f => f.id === src)?.label} → ${FUNDS.find(f => f.id === dst)?.label})`,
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
        const plannedMonthly = FUNDS.reduce((s, f) => s + (st.amounts[f.id] || 0), 0);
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
          FUNDS.forEach(f => {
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

          FUNDS.forEach(f => {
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

    // =========================================================================
    // 5. PLUGIN CHART.JS : PALIERS, ÉVÉNEMENTS PONCTUELS & LIGNE FIRE 4%
    // =========================================================================
    const customAnnotationsPlugin = {
      id: 'customAnnotations',
      afterDatasetsDraw(chart) {
        if (!lastSim) return;
        const { ctx, chartArea: { top, bottom, left, right }, scales: { x, y } } = chart;
        ctx.save();

        if (state.fire.showLine && lastSim.fire.capitalTarget > 0) {
          const yPos = y.getPixelForValue(lastSim.fire.capitalTarget);
          if (yPos >= top && yPos <= bottom) {
            ctx.beginPath();
            ctx.setLineDash([6, 4]);
            ctx.strokeStyle = '#10B981';
            ctx.lineWidth = 2;
            ctx.moveTo(left, yPos);
            ctx.lineTo(right, yPos);
            ctx.stroke();

            ctx.setLineDash([]);
            ctx.fillStyle = '#059669';
            ctx.font = 'bold 10px Inter, sans-serif';
            ctx.textAlign = 'right';
            ctx.fillText(`🔥 Objectif 4% : ${fmtEur(lastSim.fire.capitalTarget)}`, right - 6, yPos - 6);
          }
        }

        if (state.chartMode !== 'detailed') { ctx.restore(); return; }

        lastSim.stageBoundaries.forEach((sb, idx) => {
          if (idx === 0) return;
          const xPos = x.getPixelForValue(sb.startYear);
          if (xPos === undefined || isNaN(xPos) || xPos < left || xPos > right) return;
          ctx.beginPath();
          ctx.setLineDash([4, 4]);
          ctx.strokeStyle = 'rgba(79, 70, 229, 0.45)';
          ctx.lineWidth = 1.5;
          ctx.moveTo(xPos, top);
          ctx.lineTo(xPos, bottom);
          ctx.stroke();

          ctx.setLineDash([]);
          ctx.fillStyle = '#4F46E5';
          ctx.font = 'bold 10px Inter, sans-serif';
          ctx.textAlign = 'center';
          ctx.fillText(`Palier ${idx + 1}`, xPos, top + 11);
        });

        state.events.forEach((ev) => {
          const yr = Math.round(ev.year);
          if (yr < 1 || yr > lastSim.totalYears) return;
          const xPos = x.getPixelForValue(yr);
          const yPos = y.getPixelForValue(lastSim.series.totalNet[yr] || 0);
          if (xPos === undefined || yPos === undefined || isNaN(xPos) || isNaN(yPos)) return;

          const color = ev.type === 'immo' ? '#D97706'
            : (ev.type === 'transfer' ? '#0284C7' : (ev.type === 'inflow' ? '#10B981' : '#E11D48'));
          const icon = ev.type === 'immo' ? '🏠'
            : (ev.type === 'transfer' ? '⇄' : (ev.type === 'inflow' ? '💰' : '💸'));

          ctx.beginPath();
          ctx.arc(xPos, yPos, 5.5, 0, Math.PI * 2);
          ctx.fillStyle = color;
          ctx.fill();
          ctx.lineWidth = 2;
          ctx.strokeStyle = '#FFFFFF';
          ctx.stroke();

          ctx.font = '12px Inter, sans-serif';
          ctx.textAlign = 'center';
          ctx.fillText(icon, xPos, Math.max(top + 24, yPos - 10));
        });

        ctx.restore();
      }
    };

    // =========================================================================
    // 6. RENDU DE L'INTERFACE
    // =========================================================================
    function renderAll() {
      const sim = simulate(state);
      lastSim = sim;

      renderExpertRatesGrid();
      renderInitCapitalSection();
      renderTimeline(sim);
      renderStageEditor();
      renderEventsSection();
      renderKPIs(sim);
      renderFireCard(sim);
      renderFinalBreakdownAndLiquidity(sim);
      renderExecutionLog(sim);
      renderStagesSummaryTable(sim);
      renderComparisonTable(sim);
      renderChart(sim);
    }

    function renderExpertRatesGrid() {
      const container = document.getElementById('expert-rates-grid');
      if (container.dataset.built === '1') return;
      container.dataset.built = '1';
      container.innerHTML = FUNDS.map(f => `
        <div class="grid grid-cols-12 items-center gap-2 bg-white border border-slate-200/80 rounded-lg px-2.5 py-1.5">
          <div class="col-span-5 flex items-center gap-1.5 font-semibold text-slate-700 truncate">
            <span class="w-2 h-2 rounded-full shrink-0" style="background-color:${f.color}"></span>${f.label}
          </div>
          <div class="col-span-4 flex items-center justify-end gap-1">
            <span class="text-[10px] text-slate-400">Rend.</span>
            <input type="number" step="0.1" min="0" max="15" value="${state.expert[f.id].rate}" data-atlas-input="onExpertChange|${f.id}|rate|@value" class="w-12 text-right font-bold bg-slate-50 border border-slate-200 rounded px-1 py-0.5 text-slate-800" />
            <span class="text-[10px] text-slate-500">%</span>
          </div>
          <div class="col-span-3 flex items-center justify-end gap-1">
            <span class="text-[10px] text-slate-400">Frais</span>
            <input type="number" step="0.1" min="0" max="5" value="${state.expert[f.id].fee}" data-atlas-input="onExpertChange|${f.id}|fee|@value" class="w-10 text-right font-bold bg-slate-50 border border-slate-200 rounded px-1 py-0.5 text-slate-700" />
            <span class="text-[10px] text-slate-500">%</span>
          </div>
        </div>
      `).join('');
    }

    function onExpertChange(id, field, val) {
      state.expert[id][field] = Math.max(0, parseFloat(val) || 0);
      lastSim = simulate(state);
      renderKPIs(lastSim);
      renderFireCard(lastSim);
      renderFinalBreakdownAndLiquidity(lastSim);
      renderStagesSummaryTable(lastSim);
      renderComparisonTable(lastSim);
      renderChart(lastSim);
    }

    function renderInitCapitalSection() {
      const isEur = state.initMode === 'eur';
      document.getElementById('init-mode-eur').className = isEur
        ? 'px-2.5 py-1 text-[11px] font-bold rounded-md bg-white text-slate-900 shadow-sm transition'
        : 'px-2.5 py-1 text-[11px] font-bold rounded-md text-slate-600 hover:text-slate-900 transition';
      document.getElementById('init-mode-pct').className = !isEur
        ? 'px-2.5 py-1 text-[11px] font-bold rounded-md bg-white text-slate-900 shadow-sm transition'
        : 'px-2.5 py-1 text-[11px] font-bold rounded-md text-slate-600 hover:text-slate-900 transition';

      document.getElementById('init-pct-controls').classList.toggle('hidden', isEur);
      document.getElementById('init-total-display').textContent = fmtEur(state.initTotal);
      document.getElementById('atlas-base-net').textContent = fmtEur(Object.values(state.initAmounts).reduce((a, b) => a + b, 0) + baselineNet(state));
      for (const [k,v] of Object.entries(state.baseline)) {
        const input = document.getElementById('atlas-base-' + k);
        if (document.activeElement !== input) input.value = v;
      }
      if (!isEur && document.activeElement !== document.getElementById('in-init-total-pct')) {
        document.getElementById('in-init-total-pct').value = state.initTotal;
      }

      document.getElementById('init-stacked-bar').innerHTML = state.initTotal > 0
        ? FUNDS.map(f => {
            const pct = ((state.initAmounts[f.id] || 0) / state.initTotal) * 100;
            return pct > 0 ? `<div style="width:${pct}%; background-color:${f.color}" title="${f.label} : ${fmtEur(state.initAmounts[f.id])} (${pct.toFixed(1)}%)"></div>` : '';
          }).join('')
        : '';

      const capAlerts = [];
      FUNDS.forEach(f => {
        const amt = state.initAmounts[f.id] || 0;
        if (f.cap !== Infinity && amt > f.cap) {
          const target = f.id === 'pea' ? 'cto' : 'pea';
          const targetLabel = FUNDS.find(x => x.id === target).label;
          capAlerts.push(`
            <div class="bg-amber-50 border border-amber-200 rounded-xl p-2 text-[11px] text-amber-900 flex flex-wrap items-center justify-between gap-2">
              <span>⚠️ <strong>${f.label}</strong> est au-dessus du seuil de versement simulé (${fmtEur(f.cap)}) de <strong>${fmtEur(amt - f.cap)}</strong>.</span>
              <button type="button" data-atlas-click="redirectInitCapExcess|${f.id}|${target}" class="px-2 py-1 rounded-md bg-amber-600 hover:bg-amber-700 text-white font-bold transition">Rediriger vers ${targetLabel}</button>
            </div>
          `);
        }
      });
      const alertBox = document.getElementById('init-cap-alerts');
      alertBox.innerHTML = capAlerts.join('');
      alertBox.classList.toggle('hidden', capAlerts.length === 0);

      document.getElementById('init-funds-list').innerHTML = FUNDS.map(f => {
        const amt = state.initAmounts[f.id] || 0;
        const pct = state.initPcts[f.id] || 0;
        const overCap = f.cap !== Infinity && amt > f.cap;
        if (isEur) {
          return `
            <div class="flex items-center justify-between gap-2 bg-white border ${overCap ? 'border-amber-400' : 'border-slate-200/80'} rounded-xl px-2.5 py-1.5">
              <div class="flex items-center gap-2 min-w-0">
                <span class="w-2.5 h-2.5 rounded-full shrink-0" style="background-color:${f.color}"></span>
                <span class="text-xs font-semibold text-slate-800 truncate">${f.label}</span>
              </div>
              <div class="flex items-center gap-1.5 shrink-0">
                <button type="button" data-atlas-click="stepInitAmount|${f.id}|-1000" class="w-6 h-6 rounded-md bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-xs flex items-center justify-center">−</button>
                <div class="flex items-center bg-slate-50 border border-slate-200 rounded-lg px-1.5 py-0.5">
                  <input type="number" min="0" step="500" value="${amt}" data-atlas-change="onInitAmountInput|${f.id}|@value" data-atlas-input="onInitAmountInput|${f.id}|@value|true" class="w-16 text-xs font-bold text-right text-slate-900 bg-transparent focus:outline-none" />
                  <span class="text-[11px] font-semibold text-slate-400 ml-0.5">€</span>
                </div>
                <button type="button" data-atlas-click="stepInitAmount|${f.id}|1000" class="w-6 h-6 rounded-md bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-xs flex items-center justify-center">+</button>
                <span class="w-12 text-center text-[11px] font-bold px-1.5 py-0.5 rounded-md ${f.badgeBg}">${pct.toFixed(0)} %</span>
              </div>
            </div>
          `;
        }
        return `
          <div class="bg-white border border-slate-200/80 rounded-xl px-2.5 py-2 space-y-1">
            <div class="flex items-center justify-between text-xs">
              <span class="font-semibold text-slate-800 flex items-center gap-1.5">
                <span class="w-2.5 h-2.5 rounded-full" style="background-color:${f.color}"></span>${f.label}
              </span>
              <span class="font-bold text-slate-900">${pct.toFixed(1)} % <span class="text-slate-400 font-medium">(${fmtEur(amt)})</span></span>
            </div>
            <input type="range" min="0" max="100" step="1" value="${pct}" data-atlas-input="onInitPctInput|${f.id}|@value" class="range-indigo" />
          </div>
        `;
      }).join('');
    }

    function onInitAmountInput(id, val, live = false) {
      state.initAmounts[id] = Math.max(0, parseFloat(val) || 0);
      syncInitFromAmounts();
      if (live) {
        lastSim = simulate(state);
        document.getElementById('init-total-display').textContent = fmtEur(state.initTotal);
        document.getElementById('atlas-base-net').textContent = fmtEur(state.initTotal + baselineNet(state));
        renderKPIs(lastSim);
        renderFireCard(lastSim);
        renderFinalBreakdownAndLiquidity(lastSim);
        renderStagesSummaryTable(lastSim);
        renderComparisonTable(lastSim);
        renderChart(lastSim);
      } else {
        renderAll();
      }
    }

    function stepInitAmount(id, delta) {
      state.initAmounts[id] = Math.max(0, (state.initAmounts[id] || 0) + delta);
      syncInitFromAmounts();
      renderAll();
    }

    function onInitPctInput(id, val) {
      state.initPcts[id] = Math.max(0, parseFloat(val) || 0);
      syncInitFromPcts();
      renderAll();
    }

    function renderTimeline(sim) {
      document.getElementById('badge-total-horizon').textContent = `Horizon total : ${sim.totalYears} ans`;
      document.getElementById('btn-add-stage').disabled = state.stages.length >= 5;
      document.getElementById('btn-add-stage').classList.toggle('opacity-40', state.stages.length >= 5);

      document.getElementById('timeline-bar').innerHTML = sim.stageBoundaries.map((sb, idx) => {
        const pct = (state.stages[idx].duration / sim.totalYears) * 100;
        const active = idx === state.selectedStageIdx;
        return `<button type="button" data-atlas-click="selectStage|${idx}" style="width:${pct}%; background-color:${STAGE_COLORS[idx % STAGE_COLORS.length]}" class="h-3 rounded-full transition-all ${active ? 'ring-2 ring-offset-1 ring-slate-900 opacity-100' : 'opacity-50 hover:opacity-85'}" title="Palier ${idx + 1} : ${html(sb.name)}"></button>`;
      }).join('');

      document.getElementById('stage-tabs').innerHTML = sim.stageBoundaries.map((sb, idx) => {
        const st = state.stages[idx];
        const active = idx === state.selectedStageIdx;
        return `
          <button type="button" data-atlas-click="selectStage|${idx}" class="w-full text-left px-3 py-2 rounded-xl border transition flex items-center justify-between gap-2 ${active ? 'bg-indigo-50/80 border-indigo-400 shadow-sm' : 'bg-white border-slate-200 hover:bg-slate-50'}">
            <div class="flex items-center gap-2 min-w-0">
              <span class="w-5 h-5 rounded-md text-white text-[11px] font-bold flex items-center justify-center shrink-0" style="background-color:${STAGE_COLORS[idx % STAGE_COLORS.length]}">${idx + 1}</span>
              <div class="truncate">
                <div class="text-xs font-bold text-slate-900 truncate">${html(st.name)}</div>
                <div class="text-[10px] text-slate-500">Ans ${sb.startYear}–${sb.endYear} (${st.duration}a) • ${fmtEur(st.monthlyTotal)} / mois</div>
              </div>
            </div>
            <span class="text-[11px] font-bold ${active ? 'text-indigo-700' : 'text-slate-400'}">Éditer ›</span>
          </button>
        `;
      }).join('');
    }

    function renderStageEditor() {
      const idx = state.selectedStageIdx;
      const st = state.stages[idx];
      const isEur = st.allocMode === 'eur';

      document.getElementById('ed-stage-badge').textContent = idx + 1;
      document.getElementById('ed-stage-badge').style.backgroundColor = STAGE_COLORS[idx % STAGE_COLORS.length];
      document.getElementById('btn-del-stage').classList.toggle('hidden', state.stages.length <= 1);

      if (document.activeElement !== document.getElementById('ed-name')) {
        document.getElementById('ed-name').value = st.name;
      }
      document.getElementById('ed-duration').value = st.duration;
      document.getElementById('val-ed-duration').textContent = `${st.duration} an${st.duration > 1 ? 's' : ''}`;
      document.getElementById('ed-monthly-total-label').textContent = `Total : ${fmtEur(st.monthlyTotal)} / mois`;

      document.getElementById('st-mode-eur').className = isEur
        ? 'px-2 py-1 text-[11px] font-bold rounded-md bg-white text-slate-900 shadow-sm transition'
        : 'px-2 py-1 text-[11px] font-bold rounded-md text-slate-600 hover:text-slate-900 transition';
      document.getElementById('st-mode-pct').className = !isEur
        ? 'px-2 py-1 text-[11px] font-bold rounded-md bg-white text-slate-900 shadow-sm transition'
        : 'px-2 py-1 text-[11px] font-bold rounded-md text-slate-600 hover:text-slate-900 transition';

      document.getElementById('st-pct-controls').classList.toggle('hidden', isEur);
      if (!isEur && document.activeElement !== document.getElementById('ed-monthly-total-input')) {
        document.getElementById('ed-monthly-total-input').value = st.monthlyTotal;
      }

      document.getElementById('stage-funds-list').innerHTML = FUNDS.map(f => {
        const amt = st.amounts[f.id] || 0;
        const pct = st.pcts[f.id] || 0;
        if (isEur) {
          return `
            <div class="flex items-center justify-between gap-2 bg-white border border-slate-200/80 rounded-lg px-2.5 py-1.5">
              <div class="flex items-center gap-2 min-w-0">
                <span class="w-2 h-2 rounded-full shrink-0" style="background-color:${f.color}"></span>
                <span class="text-xs font-semibold text-slate-700 truncate">${f.label}</span>
              </div>
              <div class="flex items-center gap-1.5 shrink-0">
                <div class="flex items-center bg-slate-50 border border-slate-200 rounded-md px-1.5 py-0.5">
                  <input type="number" min="0" step="25" value="${amt}" data-atlas-change="onStageAmountInput|${f.id}|@value" data-atlas-input="onStageAmountInput|${f.id}|@value|true" class="w-14 text-xs font-bold text-right text-slate-900 bg-transparent focus:outline-none" />
                  <span class="text-[10px] font-semibold text-slate-400 ml-0.5">€/m</span>
                </div>
                <span class="w-11 text-center text-[10px] font-bold px-1 py-0.5 rounded ${f.badgeBg}">${pct.toFixed(0)} %</span>
              </div>
            </div>
          `;
        }
        return `
          <div class="bg-white border border-slate-200/80 rounded-lg px-2.5 py-1.5 space-y-1">
            <div class="flex items-center justify-between text-[11px]">
              <span class="font-semibold text-slate-700 flex items-center gap-1.5">
                <span class="w-2 h-2 rounded-full" style="background-color:${f.color}"></span>${f.label}
              </span>
              <span class="font-bold text-slate-900">${pct.toFixed(1)} % <span class="text-slate-400 font-medium">(${fmtEur(amt)}/m)</span></span>
            </div>
            <input type="range" min="0" max="100" step="1" value="${pct}" data-atlas-input="onStagePctInput|${f.id}|@value" class="range-indigo" />
          </div>
        `;
      }).join('');
    }

    function onStageAmountInput(fundId, val, live = false) {
      const st = state.stages[state.selectedStageIdx];
      st.amounts[fundId] = Math.max(0, parseFloat(val) || 0);
      syncStageFromAmounts(st);
      if (live) {
        lastSim = simulate(state);
        document.getElementById('ed-monthly-total-label').textContent = `Total : ${fmtEur(st.monthlyTotal)} / mois`;
        renderKPIs(lastSim);
        renderFireCard(lastSim);
        renderFinalBreakdownAndLiquidity(lastSim);
        renderStagesSummaryTable(lastSim);
        renderComparisonTable(lastSim);
        renderChart(lastSim);
      } else {
        renderAll();
      }
    }

    function onStagePctInput(fundId, val) {
      const st = state.stages[state.selectedStageIdx];
      st.pcts[fundId] = Math.max(0, parseFloat(val) || 0);
      syncStageFromPcts(st);
      renderAll();
    }

    // =========================================================================
    // 7. SECTION 3 : ÉVÉNEMENTS PONCTUELS
    // =========================================================================
    function renderEventsSection() {
      const container = document.getElementById('events-list');
      const sorted = [...state.events].sort((a, b) => a.year - b.year);
      const maxY = lastSim ? lastSim.totalYears : 30;

      if (sorted.length === 0) {
        container.innerHTML = `<div class="text-center py-4 text-xs text-amber-800/70 bg-white/60 rounded-xl border border-dashed border-amber-300">Aucun événement ponctuel. Ajoutez un achat immo, une rentrée ou une dépense ci-dessus.</div>`;
        return;
      }

      container.innerHTML = sorted.map(ev => {
        const icon = ev.type === 'immo' ? '🏠' : (ev.type === 'transfer' ? '⇄' : (ev.type === 'inflow' ? '💰' : '💸'));
        const badgeCls = ev.type === 'immo'
          ? 'bg-amber-100 text-amber-900'
          : (ev.type === 'transfer' ? 'bg-sky-100 text-sky-900' : (ev.type === 'inflow' ? 'bg-emerald-100 text-emerald-900' : 'bg-rose-100 text-rose-900'));
        const srcLabel = FUNDS.find(f => f.id === ev.source)?.label || ev.source;
        const dstLabel = FUNDS.find(f => f.id === ev.target)?.label || ev.target;
        const summary = ev.type === 'immo'
          ? `${ev.immoType} • ${fmtEur(ev.price)} (apport ${fmtEur(ev.apport)} ${ev.apportMode === 'manual' ? '• manuel' : '• auto'})`
          : (ev.type === 'transfer'
            ? `${srcLabel} → ${dstLabel} (${ev.amountMode === 'pct' ? ev.pct + '%' : fmtEur(ev.amount)})`
            : (ev.type === 'inflow'
              ? `+${fmtEur(ev.amount)} → ${dstLabel}`
              : `${ev.source === 'allLivrets' ? 'Vider livrets' : '-' + fmtEur(ev.amount)} (${ev.source === 'cascade' ? 'Cascade' : (ev.source === 'allLivrets' ? 'Livret A/LDDS/LEP' : srcLabel)})`));

        let editorHtml = '';
        if (ev.expanded) {
          if (ev.type === 'immo') {
            const manualSum = FUNDS.reduce((s, f) => s + (ev.apportSources?.[f.id] || 0), 0);
            editorHtml = `
              <div class="mt-2.5 pt-2.5 border-t border-slate-100 space-y-2.5 text-xs">
                <div class="grid grid-cols-3 gap-2">
                  <div>
                    <label class="block text-[10px] font-semibold text-slate-500">Année</label>
                    <input type="number" min="1" max="${maxY}" value="${ev.year}" data-atlas-change="updateEvent|${ev.id}|year|@number" class="w-full bg-slate-50 border border-slate-200 rounded-lg px-2 py-1 font-bold" />
                  </div>
                  <div class="col-span-2">
                    <label class="block text-[10px] font-semibold text-slate-500">Libellé</label>
                    <input type="text" value="${html(ev.label)}" data-atlas-change="updateEvent|${ev.id}|label|@value" class="w-full bg-slate-50 border border-slate-200 rounded-lg px-2 py-1 font-semibold" />
                  </div>
                </div>
                <div class="grid grid-cols-4 gap-1">
                  ${['RP', 'NU', 'LMNP', 'SCPI'].map(t => `
                    <button type="button" data-atlas-click="updateEvent|${ev.id}|immoType|${t}" class="py-1 text-[11px] font-bold rounded-lg border transition ${ev.immoType === t ? 'bg-amber-500 border-amber-500 text-white' : 'bg-white border-slate-200 text-slate-600'}">${t}</button>
                  `).join('')}
                </div>
                <div class="grid grid-cols-2 gap-2">
                  <div>
                    <label class="block text-[10px] font-semibold text-slate-500">Prix du bien (€)</label>
                    <input type="number" step="5000" min="10000" value="${ev.price}" data-atlas-change="updateEvent|${ev.id}|price|@number" class="w-full bg-slate-50 border border-slate-200 rounded-lg px-2 py-1 font-bold" />
                  </div>
                  <div>
                    <label class="block text-[10px] font-semibold text-slate-500">Apport requis (€)</label>
                    <input type="number" step="1000" min="0" value="${ev.apport}" data-atlas-change="updateEvent|${ev.id}|apport|@number" class="w-full bg-slate-50 border border-slate-200 rounded-lg px-2 py-1 font-bold text-amber-800" />
                  </div>
                  <div>
                    <label class="block text-[10px] font-semibold text-slate-500">Durée crédit (ans)</label>
                    <input type="number" min="1" max="30" value="${ev.duration}" data-atlas-change="updateEvent|${ev.id}|duration|@number" class="w-full bg-slate-50 border border-slate-200 rounded-lg px-2 py-1 font-bold" />
                  </div>
                  <div>
                    <label class="block text-[10px] font-semibold text-slate-500">Taux crédit (%)</label>
                    <input type="number" step="0.1" min="0" max="10" value="${ev.rate}" data-atlas-change="updateEvent|${ev.id}|rate|@number" class="w-full bg-slate-50 border border-slate-200 rounded-lg px-2 py-1 font-bold" />
                  </div>
                  <div>
                    <label class="block text-[10px] font-semibold text-slate-500">Frais notaire (%)</label>
                    <input type="number" step="0.5" min="0" max="15" value="${ev.notaryPct}" data-atlas-change="updateEvent|${ev.id}|notaryPct|@number" class="w-full bg-slate-50 border border-slate-200 rounded-lg px-2 py-1 font-bold" />
                  </div>
                  <div>
                    <label class="block text-[10px] font-semibold text-slate-500">Revalorisation (%/an)</label>
                    <input type="number" step="0.5" min="-3" max="8" value="${ev.revalPct}" data-atlas-change="updateEvent|${ev.id}|revalPct|@number" class="w-full bg-slate-50 border border-slate-200 rounded-lg px-2 py-1 font-bold" />
                  </div>
                  ${ev.immoType !== 'RP' ? `
                    <div>
                      <label class="block text-[10px] font-semibold text-slate-500">Loyer brut (€/m)</label>
                      <input type="number" step="25" min="0" value="${ev.rent}" data-atlas-change="updateEvent|${ev.id}|rent|@number" class="w-full bg-slate-50 border border-slate-200 rounded-lg px-2 py-1 font-bold text-emerald-700" />
                    </div>
                  ` : ''}
                  <div>
                    <label class="block text-[10px] font-semibold text-slate-500">Charges/TF (€/m)</label>
                    <input type="number" step="10" min="0" value="${ev.chargesMonthly}" data-atlas-change="updateEvent|${ev.id}|chargesMonthly|@number" class="w-full bg-slate-50 border border-slate-200 rounded-lg px-2 py-1 font-bold" />
                  </div>
                </div>

                <!-- Financement de l'apport (Sortie ciblée des livrets / enveloppes) -->
                <div class="bg-amber-50/70 border border-amber-200 rounded-xl p-2.5 space-y-2">
                  <div class="flex items-center justify-between gap-2">
                    <span class="text-[11px] font-extrabold text-amber-950">Financement de l'apport</span>
                    <div class="inline-flex bg-amber-200/60 p-0.5 rounded-lg">
                      <button type="button" data-atlas-click="updateEvent|${ev.id}|apportMode|auto" class="px-2 py-0.5 text-[10px] font-bold rounded ${ev.apportMode !== 'manual' ? 'bg-white text-amber-950 shadow-sm' : 'text-amber-800'}">Auto (Cascade)</button>
                      <button type="button" data-atlas-click="updateEvent|${ev.id}|apportMode|manual" class="px-2 py-0.5 text-[10px] font-bold rounded ${ev.apportMode === 'manual' ? 'bg-white text-amber-950 shadow-sm' : 'text-amber-800'}">Choix manuel</button>
                    </div>
                  </div>
                  ${ev.apportMode === 'manual' ? `
                    <div class="flex items-center justify-between text-[11px] px-1">
                      <span class="text-slate-600">Prélevé : <strong class="${manualSum >= ev.apport ? 'text-emerald-700' : 'text-rose-600'}">${fmtEur(manualSum)}</strong> / ${fmtEur(ev.apport)}</span>
                      <button type="button" data-atlas-click="resetApportSources|${ev.id}" class="text-[10px] font-bold text-slate-500 hover:text-slate-800 underline">Réinitialiser</button>
                    </div>
                    <div class="grid grid-cols-1 gap-1">
                      ${FUNDS.map(f => {
                        const val = ev.apportSources?.[f.id] || 0;
                        const lockedNote = (f.id === 'pee' || f.id === 'per') && ev.immoType !== 'RP' ? ' (bloqué hors RP)' : '';
                        return `
                          <div class="flex items-center justify-between gap-1.5 bg-white border border-amber-200/70 rounded-lg px-2 py-1">
                            <span class="text-[11px] font-semibold text-slate-700 truncate">${f.label}<span class="text-[9px] text-slate-400">${lockedNote}</span></span>
                            <div class="flex items-center gap-1 shrink-0">
                              <input type="number" min="0" step="1000" value="${val}" data-atlas-change="updateApportSource|${ev.id}|${f.id}|@number" class="w-16 text-right text-[11px] font-bold bg-slate-50 border border-slate-200 rounded px-1 py-0.5" />
                              <span class="text-[10px] text-slate-400">€</span>
                              <button type="button" data-atlas-click="fillRemainingApport|${ev.id}|${f.id}" class="px-1.5 py-0.5 text-[9px] font-bold rounded bg-amber-100 hover:bg-amber-200 text-amber-900" title="Compléter l'apport restant">Reste</button>
                            </div>
                          </div>
                        `;
                      }).join('')}
                    </div>
                  ` : `
                    <p class="text-[10px] text-amber-900/80">Cascade automatique : Livret A → LDDS → LEP → Fonds € ${ev.immoType === 'RP' ? '→ PEE / PER (déblocage RP)' : ''} → CTO.</p>
                  `}
                </div>
              </div>
            `;
          } else if (ev.type === 'transfer') {
            editorHtml = `
              <div class="mt-2.5 pt-2.5 border-t border-slate-100 space-y-2 text-xs">
                <div class="grid grid-cols-3 gap-2">
                  <div>
                    <label class="block text-[10px] font-semibold text-slate-500">Année</label>
                    <input type="number" min="1" max="${maxY}" value="${ev.year}" data-atlas-change="updateEvent|${ev.id}|year|@number" class="w-full bg-slate-50 border border-slate-200 rounded-lg px-2 py-1 font-bold" />
                  </div>
                  <div class="col-span-2">
                    <label class="block text-[10px] font-semibold text-slate-500">Libellé</label>
                    <input type="text" value="${html(ev.label)}" data-atlas-change="updateEvent|${ev.id}|label|@value" class="w-full bg-slate-50 border border-slate-200 rounded-lg px-2 py-1 font-semibold" />
                  </div>
                </div>
                <div class="grid grid-cols-2 gap-2">
                  <div>
                    <label class="block text-[10px] font-semibold text-slate-500">Source (Sortie)</label>
                    <select data-atlas-change="updateEvent|${ev.id}|source|@value" class="w-full bg-slate-50 border border-slate-200 rounded-lg px-2 py-1 font-bold text-slate-800">
                      ${FUNDS.map(f => `<option value="${f.id}" ${ev.source === f.id ? 'selected' : ''}>${f.label}</option>`).join('')}
                    </select>
                  </div>
                  <div>
                    <label class="block text-[10px] font-semibold text-slate-500">Destination (Entrée)</label>
                    <select data-atlas-change="updateEvent|${ev.id}|target|@value" class="w-full bg-slate-50 border border-slate-200 rounded-lg px-2 py-1 font-bold text-sky-800">
                      ${FUNDS.map(f => `<option value="${f.id}" ${ev.target === f.id ? 'selected' : ''}>${f.label}</option>`).join('')}
                    </select>
                  </div>
                </div>
                <div class="flex items-center justify-between gap-2 pt-1">
                  <div class="inline-flex bg-slate-100 p-0.5 rounded-lg">
                    <button type="button" data-atlas-click="updateEvent|${ev.id}|amountMode|eur" class="px-2 py-0.5 text-[10px] font-bold rounded ${ev.amountMode !== 'pct' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500'}">Montant (€)</button>
                    <button type="button" data-atlas-click="updateEvent|${ev.id}|amountMode|pct" class="px-2 py-0.5 text-[10px] font-bold rounded ${ev.amountMode === 'pct' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500'}">% du solde</button>
                  </div>
                  ${ev.amountMode === 'pct' ? `
                    <div class="flex items-center gap-1">
                      ${[25, 50, 100].map(p => `<button type="button" data-atlas-click="updateEvent|${ev.id}|pct|${p}" class="px-2 py-0.5 text-[10px] font-bold rounded ${ev.pct === p ? 'bg-sky-600 text-white' : 'bg-sky-50 text-sky-800 hover:bg-sky-100'}">${p}%</button>`).join('')}
                    </div>
                  ` : `
                    <div class="flex items-center bg-slate-50 border border-slate-200 rounded-lg px-2 py-0.5">
                      <input type="number" step="500" min="0" value="${ev.amount}" data-atlas-change="updateEvent|${ev.id}|amount|@number" class="w-20 text-right font-bold bg-transparent focus:outline-none text-sky-800" />
                      <span class="text-[11px] text-slate-400 ml-1">€</span>
                    </div>
                  `}
                </div>
              </div>
            `;
          } else if (ev.type === 'inflow') {
            editorHtml = `
              <div class="mt-2.5 pt-2.5 border-t border-slate-100 grid grid-cols-2 gap-2 text-xs">
                <div>
                  <label class="block text-[10px] font-semibold text-slate-500">Année</label>
                  <input type="number" min="1" max="${maxY}" value="${ev.year}" data-atlas-change="updateEvent|${ev.id}|year|@number" class="w-full bg-slate-50 border border-slate-200 rounded-lg px-2 py-1 font-bold" />
                </div>
                <div>
                  <label class="block text-[10px] font-semibold text-slate-500">Montant (+ €)</label>
                  <input type="number" step="1000" min="0" value="${ev.amount}" data-atlas-change="updateEvent|${ev.id}|amount|@number" class="w-full bg-slate-50 border border-slate-200 rounded-lg px-2 py-1 font-bold text-emerald-700" />
                </div>
                <div>
                  <label class="block text-[10px] font-semibold text-slate-500">Libellé</label>
                  <input type="text" value="${html(ev.label)}" data-atlas-change="updateEvent|${ev.id}|label|@value" class="w-full bg-slate-50 border border-slate-200 rounded-lg px-2 py-1 font-semibold" />
                </div>
                <div>
                  <label class="block text-[10px] font-semibold text-slate-500">Destination</label>
                  <select data-atlas-change="updateEvent|${ev.id}|target|@value" class="w-full bg-slate-50 border border-slate-200 rounded-lg px-2 py-1 font-bold">
                    ${FUNDS.map(f => `<option value="${f.id}" ${ev.target === f.id ? 'selected' : ''}>${f.label}</option>`).join('')}
                  </select>
                </div>
              </div>
            `;
          } else {
            editorHtml = `
              <div class="mt-2.5 pt-2.5 border-t border-slate-100 grid grid-cols-2 gap-2 text-xs">
                <div>
                  <label class="block text-[10px] font-semibold text-slate-500">Année</label>
                  <input type="number" min="1" max="${maxY}" value="${ev.year}" data-atlas-change="updateEvent|${ev.id}|year|@number" class="w-full bg-slate-50 border border-slate-200 rounded-lg px-2 py-1 font-bold" />
                </div>
                <div>
                  <label class="block text-[10px] font-semibold text-slate-500">Montant (- €)</label>
                  <input type="number" step="1000" min="0" value="${ev.amount}" ${ev.source === 'allLivrets' ? 'disabled' : ''} data-atlas-change="updateEvent|${ev.id}|amount|@number" class="w-full bg-slate-50 border border-slate-200 rounded-lg px-2 py-1 font-bold text-rose-700 disabled:opacity-40" />
                </div>
                <div>
                  <label class="block text-[10px] font-semibold text-slate-500">Libellé</label>
                  <input type="text" value="${html(ev.label)}" data-atlas-change="updateEvent|${ev.id}|label|@value" class="w-full bg-slate-50 border border-slate-200 rounded-lg px-2 py-1 font-semibold" />
                </div>
                <div>
                  <label class="block text-[10px] font-semibold text-slate-500">Source du retrait</label>
                  <select data-atlas-change="updateEvent|${ev.id}|source|@value" class="w-full bg-slate-50 border border-slate-200 rounded-lg px-2 py-1 font-bold text-slate-800">
                    <option value="cascade" ${ev.source === 'cascade' ? 'selected' : ''}>Cascade Livrets → CTO</option>
                    <option value="allLivrets" ${ev.source === 'allLivrets' ? 'selected' : ''}>Tout vider les livrets (A/LDDS/LEP)</option>
                    ${FUNDS.map(f => `<option value="${f.id}" ${ev.source === f.id ? 'selected' : ''}>${f.label}</option>`).join('')}
                  </select>
                </div>
              </div>
            `;
          }
        }

        return `
          <div class="bg-white border border-slate-200 rounded-xl p-2.5 shadow-sm">
            <div class="flex items-center justify-between gap-2">
              <button type="button" data-atlas-click="toggleEventExpand|${ev.id}" class="flex items-center gap-2 min-w-0 flex-1 text-left">
                <span class="px-2 py-0.5 rounded-md text-[11px] font-extrabold shrink-0 ${badgeCls}">An ${ev.year}</span>
                <span class="text-sm shrink-0">${icon}</span>
                <div class="truncate">
                  <div class="text-xs font-bold text-slate-900 truncate">${html(ev.label)}</div>
                  <div class="text-[10px] text-slate-500 truncate">${summary}</div>
                </div>
              </button>
              <div class="flex items-center gap-1 shrink-0">
                <button type="button" data-atlas-click="toggleEventExpand|${ev.id}" class="px-2 py-1 text-[11px] font-bold text-indigo-600 hover:bg-indigo-50 rounded-md transition">${ev.expanded ? 'Fermer' : 'Éditer'}</button>
                <button type="button" data-atlas-click="deleteEvent|${ev.id}" class="p-1 text-slate-400 hover:text-rose-600 rounded-md transition" title="Supprimer">✕</button>
              </div>
            </div>
            ${editorHtml}
          </div>
        `;
      }).join('');
    }

    function addEvent(type) {
      state.events.push(createEvent(type, { expanded: true }));
      renderAll();
      showToast('Événement ponctuel ajouté');
    }

    function toggleEventExpand(id) {
      const ev = state.events.find(e => e.id === id);
      if (ev) { ev.expanded = !ev.expanded; renderEventsSection(); }
    }

    function updateEvent(id, key, val) {
      const ev = state.events.find(e => e.id === id);
      if (!ev) return;
      ev[key] = key === 'label' ? String(val).slice(0, 100) : val;
      renderAll();
    }

    function updateApportSource(evId, fundId, val) {
      const ev = state.events.find(e => e.id === evId);
      if (!ev) return;
      if (!ev.apportSources) ev.apportSources = emptyAmounts();
      ev.apportSources[fundId] = Math.max(0, val || 0);
      renderAll();
    }

    function fillRemainingApport(evId, fundId) {
      const ev = state.events.find(e => e.id === evId);
      if (!ev) return;
      if (!ev.apportSources) ev.apportSources = emptyAmounts();
      const others = FUNDS.reduce((s, f) => s + (f.id === fundId ? 0 : (ev.apportSources[f.id] || 0)), 0);
      ev.apportSources[fundId] = Math.max(0, ev.apport - others);
      renderAll();
    }

    function resetApportSources(evId) {
      const ev = state.events.find(e => e.id === evId);
      if (!ev) return;
      ev.apportSources = emptyAmounts();
      renderAll();
    }

    function deleteEvent(id) {
      state.events = state.events.filter(e => e.id !== id);
      renderAll();
      showToast('Événement supprimé');
    }

    // =========================================================================
    // 8. RENDU TABLEAU DE BORD (KPIs, FIRE, RÉPARTITION, LIQUIDITÉ, GRAPHIQUE)
    // =========================================================================
    function renderKPIs(sim) {
      document.getElementById('kpi-final').textContent = fmtEur(sim.kpis.finalNet);
      document.getElementById('kpi-gains').textContent = `${sim.kpis.gains >= 0 ? '+' : ''}${fmtEur(sim.kpis.gains)}`;
      document.getElementById('kpi-effort').textContent = fmtEur(sim.kpis.effort);
      document.getElementById('kpi-cagr').textContent = fmtPct(sim.kpis.cagr, 2);

      document.getElementById('kpi-pee-abond').textContent = `+${fmtEur(sim.kpis.peeAbondement)}`;
      document.getElementById('kpi-per-saving').textContent = `+${fmtEur(sim.kpis.perTaxSaving)}`;
      document.getElementById('kpi-per-sub').textContent = state.perConfig.taxSavingMode === 'reinvest'
        ? 'Réinvestie automatiquement (PEA/CTO)'
        : 'Déduite de votre effort d\'épargne net';

      const subFinal = document.getElementById('kpi-final-sub');
      if (frozen.A) {
        const diff = sim.kpis.finalNet - frozen.A.kpis.finalNet;
        subFinal.innerHTML = `<span class="${diff >= 0 ? 'text-emerald-600' : 'text-rose-600'}">${diff >= 0 ? '▲ +' : '▼ '}${fmtEur(diff)} vs Scénario A</span>`;
      } else {
        subFinal.textContent = state.inflationActive ? 'Pouvoir d\'achat réel (€ constants)' : 'Net d\'impôts & CRD déduit';
        subFinal.className = 'text-xs font-semibold mt-1 text-slate-400';
      }
    }

    function renderFireCard(sim) {
      const f = sim.fire;
      document.getElementById('val-fire-target').textContent = `${fmtEur(state.fire.targetMonthly)}/m`;
      document.getElementById('in-fire-target').value = state.fire.targetMonthly;
      document.getElementById('in-fire-immo').checked = state.fire.includeImmoRent;
      document.getElementById('in-fire-line').checked = state.fire.showLine;

      document.querySelectorAll('.swr-btn').forEach(b => {
        const active = parseFloat(b.dataset.swr) === state.fire.swr;
        b.className = active
          ? 'swr-btn py-1 text-xs font-bold rounded-lg border border-emerald-400 bg-emerald-500 text-slate-950 transition'
          : 'swr-btn py-1 text-xs font-bold rounded-lg border border-white/15 bg-white/5 text-slate-200 hover:bg-white/15 transition';
      });

      document.getElementById('fire-rente-final').textContent = `${fmtEur(f.renteFinal)} / mois`;
      document.getElementById('fire-rente-detail').textContent = state.fire.includeImmoRent && f.renteImmoFinal > 0
        ? `Financier : ${fmtEur(f.renteFinFinal)}/m + Immo : ${fmtEur(f.renteImmoFinal)}/m`
        : `Retrait ${fmtPct(state.fire.swr, 1)} / an sur capital productif`;

      document.getElementById('fire-capital-target').textContent = fmtEur(f.capitalTarget);
      document.getElementById('fire-capital-current').textContent = `Productif à terme : ${fmtEur(f.productiveFinal)}`;

      const pct = Math.round(f.progressPct);
      document.getElementById('fire-progress-bar').style.width = `${pct}%`;

      if (f.crossoverYear !== null) {
        document.getElementById('fire-crossover').innerHTML = `<span class="text-emerald-400">Atteint à l'Année ${f.crossoverYear} ✅</span>`;
        document.getElementById('fire-progress-text').textContent = `Objectif atteint (${pct} % à terme)`;
      } else {
        const missing = Math.max(0, f.capitalTarget - f.productiveFinal);
        document.getElementById('fire-crossover').innerHTML = `<span class="text-amber-300">Atteint à ${pct} %</span>`;
        document.getElementById('fire-progress-text').textContent = `Manque ~${fmtEur(missing)} de capital productif`;
      }
    }

    function renderFinalBreakdownAndLiquidity(sim) {
      const tot = Math.max(1, Object.values(sim.finalByFund).reduce((s, value) => s + Math.max(0, value), 0)
          + sim.baseline.other + sim.baseline.personal + sim.baseline.property);
      const items = FUNDS.map(f => ({ label: f.label, color: f.color, val: sim.finalByFund[f.id] || 0 }));
      items.push({ label: 'Immobilier Net', color: '#D97706', val: sim.finalByFund.immo || 0 });

      items.push(
        { label: 'Autres comptes et placements', color: '#475569', val: sim.baseline.other },
        { label: 'Véhicules et biens', color: '#64748B', val: sim.baseline.personal },
        { label: 'Immobilier existant brut', color: '#B45309', val: sim.baseline.property },
        { label: 'Dettes existantes', color: '#BE123C', val: -sim.baseline.debt }
      );
      const activeItems = items.filter(i => Math.abs(i.val) >= 0.01).sort((a, b) => b.val - a.val);
      document.getElementById('final-breakdown-list').innerHTML = activeItems.length === 0
        ? `<p class="text-slate-400 italic">Aucun capital accumulé.</p>`
        : activeItems.map(it => {
            const p = Math.min(100, (Math.abs(it.val) / tot) * 100);
            return `
              <div class="space-y-0.5">
                <div class="flex justify-between">
                  <span class="font-semibold text-slate-700 flex items-center gap-1.5">
                    <span class="w-2.5 h-2.5 rounded-full" style="background-color:${it.color}"></span>${it.label}
                  </span>
                  <span class="font-bold text-slate-900">${fmtEur(it.val)} <span class="text-slate-400 font-medium">(${p.toFixed(1)}%)</span></span>
                </div>
                <div class="h-2 w-full bg-slate-100 rounded-full overflow-hidden">
                  <div class="h-full rounded-full" style="width:${p}%; background-color:${it.color}"></div>
                </div>
              </div>
            `;
          }).join('');

      // Liquidité 3 segments
      const availableTotal = sim.liquidity.avail + sim.liquidity.semi + sim.liquidity.locked;
      const pAvail = availableTotal > 0 ? Math.round((sim.liquidity.avail / availableTotal) * 100) : 0;
      const pSemi = availableTotal > 0 ? Math.round((sim.liquidity.semi / availableTotal) * 100) : 0;
      const pLocked = availableTotal > 0 ? Math.max(0, 100 - pAvail - pSemi) : 0;

      document.getElementById('bar-liq-avail').style.width = `${pAvail}%`;
      document.getElementById('bar-liq-semi').style.width = `${pSemi}%`;
      document.getElementById('bar-liq-locked').style.width = `${pLocked}%`;
      document.getElementById('liq-label').textContent = `${pAvail}% du patrimoine modélisé disponible`;
      document.getElementById('val-liq-avail').textContent = fmtEur(sim.liquidity.avail);
      document.getElementById('val-liq-semi').textContent = fmtEur(sim.liquidity.semi);
      document.getElementById('val-liq-locked').textContent = fmtEur(sim.liquidity.locked);

      // Alertes
      const alerts = [];
      sim.alertsFlags.apportShortfall.forEach(t => alerts.push({ c: 'rose', t }));
      sim.alertsFlags.expenseShortfall.forEach(t => alerts.push({ c: 'rose', t }));
      sim.alertsFlags.transferWarnings.forEach(t => alerts.push({ c: 'amber', t }));
      if (sim.alertsFlags.effortOverflow) {
        alerts.push({ c: 'rose', t: 'Effort d\'épargne immobilier supérieur à la capacité mensuelle sur au moins un palier.' });
      }
      if (sim.alertsFlags.rpUnlockUsed) {
        alerts.push({ c: 'indigo', t: 'Déblocage anticipé du PEE/PER utilisé pour financer l\'apport de la Résidence Principale.' });
      }
      if (sim.alertsFlags.capOverflow) {
        alerts.push({ c: 'amber', t: 'Plafond légal atteint (Livret ou PEA) : excédents redirigés automatiquement.' });
      }
      if (alerts.length === 0) {
        alerts.push({ c: 'emerald', t: `Trajectoire fluide sur ${sim.totalYears} ans sans tension de trésorerie.` });
      }

      const styles = {
        rose: 'bg-rose-50 border-rose-200 text-rose-800',
        amber: 'bg-amber-50 border-amber-200 text-amber-900',
        indigo: 'bg-indigo-50 border-indigo-200 text-indigo-900',
        emerald: 'bg-emerald-50 border-emerald-200 text-emerald-800'
      };
      document.getElementById('alerts-box').innerHTML = alerts.map(a => `<li class="px-2.5 py-1.5 rounded-lg border ${styles[a.c]}">${html(a.t)}</li>`).join('');
    }

    function renderExecutionLog(sim) {
      const box = document.getElementById('execution-log-container');
      if (!sim.executionLog || sim.executionLog.length === 0) {
        box.innerHTML = `<p class="text-xs text-slate-400 italic">Aucun retrait, apport immobilier ou transfert entre fonds exécuté.</p>`;
        return;
      }
      box.innerHTML = `
        <table class="w-full text-left border-collapse text-xs">
          <thead>
            <tr class="border-b border-slate-200 text-slate-500 uppercase text-[10px]">
              <th class="py-2 pr-2 font-bold">Année & Opération</th>
              <th class="py-2 px-2 font-bold text-right">Demandé</th>
              <th class="py-2 px-2 font-bold">Détail prélevé par enveloppe</th>
              <th class="py-2 px-2 font-bold text-right">Impôt sortie</th>
              <th class="py-2 pl-2 font-bold text-right">Net exécuté</th>
            </tr>
          </thead>
          <tbody class="divide-y divide-slate-100">
            ${sim.executionLog.map(log => {
              const icon = log.type === 'immo' ? '🏠' : (log.type === 'transfer' ? '⇄' : '💸');
              const breakdown = log.details.length > 0
                ? log.details.map(d => {
                    const f = FUNDS.find(x => x.id === d.id);
                    return `<span class="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 font-medium mr-1 mb-0.5"><span class="w-1.5 h-1.5 rounded-full" style="background-color:${f?.color || '#64748B'}"></span>${f?.label || d.id}: ${fmtEur(d.gross)}</span>`;
                  }).join('')
                : `<span class="text-rose-500 italic">Solde insuffisant</span>`;
              const shortfallBadge = log.shortfall > 100 ? `<div class="text-[10px] font-bold text-rose-600">Manque ${fmtEur(log.shortfall)}</div>` : '';
              return `
                <tr class="hover:bg-slate-50">
                  <td class="py-2 pr-2 font-semibold text-slate-800 whitespace-nowrap"><span class="text-indigo-700 font-bold mr-1">An ${log.year}</span> ${icon} ${html(log.label)}</td>
                  <td class="py-2 px-2 text-right font-medium text-slate-700">${fmtEur(log.requested)}</td>
                  <td class="py-2 px-2">${breakdown}</td>
                  <td class="py-2 px-2 text-right font-medium ${log.tax > 0 ? 'text-rose-600' : 'text-emerald-600'}">${log.tax > 0 ? '-' + fmtEur(log.tax) : '0 €'}</td>
                  <td class="py-2 pl-2 text-right font-extrabold text-slate-900">${fmtEur(log.net)}${shortfallBadge}</td>
                </tr>
              `;
            }).join('')}
          </tbody>
        </table>
      `;
    }

    function renderStagesSummaryTable(sim) {
      document.getElementById('stages-summary-body').innerHTML = sim.stageSummaries.map((s, idx) => `
        <tr class="hover:bg-slate-50">
          <td class="py-2 pr-3">
            <div class="font-bold text-slate-900 flex items-center gap-1.5">
              <span class="w-2 h-2 rounded-full shrink-0" style="background-color:${STAGE_COLORS[idx % STAGE_COLORS.length]}"></span>${html(s.name)}
            </div>
            <div class="text-[11px] text-slate-400 pl-3.5">${s.period}</div>
          </td>
          <td class="py-2 px-2 text-right font-medium text-slate-700">${fmtEur(s.monthly)}/m</td>
          <td class="py-2 px-2 text-right text-emerald-700 font-medium">${fmtEur(s.safe)}</td>
          <td class="py-2 px-2 text-right text-indigo-700 font-medium">${fmtEur(s.bourse)}</td>
          <td class="py-2 px-2 text-right text-teal-700 font-medium">${fmtEur(s.salRet)}</td>
          <td class="py-2 px-2 text-right text-amber-700 font-medium">${fmtEur(s.immo)}</td>
          <td class="py-2 pl-2 text-right font-extrabold text-slate-900">${fmtEur(s.total)}</td>
        </tr>
      `).join('');

      const sortedEv = [...state.events].sort((a, b) => a.year - b.year);
      document.getElementById('events-recap-list').innerHTML = sortedEv.length === 0
        ? `<span class="text-slate-400 italic">Aucun événement ponctuel programmé.</span>`
        : sortedEv.map(ev => {
            const icon = ev.type === 'immo' ? '🏠' : (ev.type === 'transfer' ? '⇄' : (ev.type === 'inflow' ? '💰' : '💸'));
            const detail = ev.type === 'immo' ? fmtEur(ev.price)
              : (ev.type === 'transfer' ? (ev.amountMode === 'pct' ? `${ev.pct}%` : fmtEur(ev.amount))
                : (ev.type === 'inflow' ? `+${fmtEur(ev.amount)}` : (ev.source === 'allLivrets' ? 'Vider livrets' : `-${fmtEur(ev.amount)}`)));
            return `<span class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-100 text-slate-800 font-medium"><strong>An ${ev.year}</strong> ${icon} ${html(ev.label)} (${detail})</span>`;
          }).join('');
    }

    function renderComparisonTable(sim) {
      const card = document.getElementById('comp-table-card');
      if (!frozen.A && !frozen.B) { card.classList.add('hidden'); return; }
      card.classList.remove('hidden');
      const cols = [{ label: `Actuel (${sim.totalYears}a)`, kpis: sim.kpis, color: 'text-indigo-700' }];
      if (frozen.A) cols.push({ label: `Scénario A (${frozen.A.totalYears}a)`, kpis: frozen.A.kpis, color: 'text-emerald-700' });
      if (frozen.B) cols.push({ label: `Scénario B (${frozen.B.totalYears}a)`, kpis: frozen.B.kpis, color: 'text-amber-700' });

      document.getElementById('comp-table-head').innerHTML = `<th class="py-2 pr-3 font-bold">Indicateur</th>` +
        cols.map(c => `<th class="py-2 px-3 font-bold text-right ${c.color}">${c.label}</th>`).join('');

      const rows = [
        { name: 'Patrimoine Net Final', fn: k => fmtEur(k.finalNet), bold: true },
        { name: 'Gains Nets Générés', fn: k => `+${fmtEur(k.gains)}` },
        { name: 'Effort d\'Épargne Net', fn: k => fmtEur(k.effort) },
        { name: 'Abondement PEE + Éco. PER', fn: k => `+${fmtEur((k.peeAbondement || 0) + (k.perTaxSaving || 0))}` },
        { name: 'Rente mensuelle (Règle 4%)', fn: k => `${fmtEur(k.fireRenteFinal)} / mois`, bold: true }
      ];
      document.getElementById('comp-table-body').innerHTML = rows.map(r => `
        <tr>
          <td class="py-2 pr-3 text-slate-600 font-medium">${r.name}</td>
          ${cols.map(c => `<td class="py-2 px-3 text-right ${r.bold ? 'font-extrabold text-slate-900' : 'text-slate-700'}">${r.fn(c.kpis)}</td>`).join('')}
        </tr>
      `).join('');
    }

    function renderChart(sim) {
      const ctx = document.getElementById('mainChart').getContext('2d');
      document.getElementById('chart-subtitle').textContent = state.inflationActive
        ? `Pouvoir d'achat réel en € constants (inflation ${fmtPct(state.inflationRate, 1)}/an)`
        : 'Euros courants • Lignes verticales = Paliers • Badges = Événements ponctuels';

      let datasets = [];
      let stackedY = false;

      if (state.chartMode === 'detailed') {
        stackedY = true;
        datasets = [
          { label: 'Livrets & Fonds Euros', data: sim.series.safeNet, backgroundColor: 'rgba(16, 185, 129, 0.42)', borderColor: '#10B981', borderWidth: 2, fill: true, tension: 0.25, stack: 'assets' },
          { label: 'Bourse (PEA/CTO/AV)', data: sim.series.bourseNet, backgroundColor: 'rgba(79, 70, 229, 0.38)', borderColor: '#4F46E5', borderWidth: 2, fill: true, tension: 0.25, stack: 'assets' },
          { label: 'Épargne Salariale & Retraite (PEE/PER)', data: sim.series.salRetNet, backgroundColor: 'rgba(13, 148, 136, 0.42)', borderColor: '#0D9488', borderWidth: 2, fill: true, tension: 0.25, stack: 'assets' },
          { label: 'Immobilier Net', data: sim.series.immoNet, backgroundColor: 'rgba(245, 158, 11, 0.42)', borderColor: '#D97706', borderWidth: 2, fill: true, tension: 0.25, stack: 'assets' },
          { label: 'Biens et autres montants hors rendement', data: sim.series.staticAssets, backgroundColor: 'rgba(100,116,139,.35)', borderColor: '#64748B', borderWidth: 1, fill: true, tension: 0, stack: 'assets' },
          { label: 'Dettes existantes', data: sim.series.staticLiabilities, backgroundColor: 'rgba(190,18,60,.20)', borderColor: '#BE123C', borderWidth: 1, fill: true, tension: 0, stack: 'assets' },
          { label: 'Patrimoine net', data: sim.series.totalNet, borderColor: '#1E293B', borderWidth: 2, fill: false, pointRadius: 0, tension: .2, stack: 'net' },
          { label: 'Effort d\'épargne cumulé', data: sim.series.capitalVerses, borderColor: '#0F172A', borderDash: [6, 4], borderWidth: 2, fill: false, pointRadius: 0, tension: 0.2, stack: 'lineCap' }
        ];
        if (state.showCone) {
          datasets.push(
            { label: 'Optimiste (+2,5%)', data: sim.series.totalOpt, borderColor: '#10B981', borderDash: [3, 3], borderWidth: 1.5, fill: false, pointRadius: 0, tension: 0.25, stack: 'opt' },
            { label: 'Pessimiste (-2,5%)', data: sim.series.totalPess, borderColor: '#F43F5E', borderDash: [3, 3], borderWidth: 1.5, fill: false, pointRadius: 0, tension: 0.25, stack: 'pess' }
          );
        }
      } else {
        stackedY = false;
        datasets = [
          { label: 'Scénario Actuel', data: sim.series.totalNet, borderColor: '#4F46E5', backgroundColor: 'rgba(79, 70, 229, 0.08)', borderWidth: 3, fill: true, tension: 0.25 }
        ];
        if (frozen.A) datasets.push({ label: 'Scénario A', data: frozen.A.series.totalNet, borderColor: '#10B981', borderDash: [6, 4], borderWidth: 2.5, fill: false, tension: 0.25 });
        if (frozen.B) datasets.push({ label: 'Scénario B', data: frozen.B.series.totalNet, borderColor: '#D97706', borderDash: [3, 3], borderWidth: 2.5, fill: false, tension: 0.25 });
      }

      const years = state.chartMode === 'comparison'
        ? Math.max(sim.totalYears, frozen.A?.totalYears ?? 0, frozen.B?.totalYears ?? 0) : sim.totalYears;
      const chartLabels = Array.from({length: years + 1}, (_, i) => `An ${i}`);
      if (mainChart) {
        mainChart.data.labels = chartLabels;
        mainChart.data.datasets = datasets;
        mainChart.options.scales.y.stacked = stackedY;
        mainChart.update('none');
        return;
      }

      mainChart = new Chart(ctx, {
        type: 'line',
        data: { labels: chartLabels, datasets },
        plugins: [customAnnotationsPlugin],
        options: {
          responsive: true,
          maintainAspectRatio: false,
          interaction: { mode: 'index', intersect: false },
          plugins: {
            legend: { position: 'bottom', labels: { usePointStyle: true, boxWidth: 8, padding: 14, font: { family: 'Inter', size: 11, weight: '600' } } },
            tooltip: {
              backgroundColor: 'rgba(15, 23, 42, 0.95)',
              padding: 10,
              cornerRadius: 10,
              callbacks: {
                label: c => ` ${c.dataset.label} : ${fmtEur(c.parsed.y)}`,
                afterBody: (items) => {
                  const yr = items[0]?.dataIndex;
                  const evs = state.events.filter(e => Math.round(e.year) === yr);
                  if (!evs.length) return [];
                  return [''].concat(evs.map(e => `★ ${e.label} (${e.type === 'immo' ? fmtEur(e.price) : fmtEur(e.amount)})`));
                }
              }
            }
          },
          scales: {
            x: { grid: { display: false }, ticks: { font: { family: 'Inter', size: 11 }, color: '#64748B', maxTicksLimit: 12 } },
            y: {
              stacked: stackedY,
              grid: { color: '#F1F5F9' },
              ticks: { font: { family: 'Inter', size: 11 }, color: '#64748B', callback: v => v >= 1000 ? `${Math.round(v / 1000)} k€` : `${v} €` }
            }
          }
        }
      });
    }

    // =========================================================================
    // 9. ACTIONS PALIERS, COMPARAISON, PARTAGE & MOBILE
    // =========================================================================
    function selectStage(idx) { state.selectedStageIdx = idx; renderAll(); }

    function addStage() {
      if (state.stages.length >= 5) return;
      state.stages.push(createStage({ name: `Palier ${state.stages.length + 1}`, duration: 5, amounts: { livretA: 150, pea: 400, pee: 200 } }));
      state.selectedStageIdx = state.stages.length - 1;
      renderAll();
      showToast('Nouveau palier ajouté');
    }

    function duplicateCurrentStage() {
      if (state.stages.length >= 5) { showToast('Maximum 5 paliers atteint'); return; }
      const clone = JSON.parse(JSON.stringify(state.stages[state.selectedStageIdx]));
      clone.name = `${clone.name} (copie)`.slice(0, 40);
      state.stages.splice(state.selectedStageIdx + 1, 0, clone);
      state.selectedStageIdx++;
      renderAll();
      showToast('Palier dupliqué');
    }

    function deleteCurrentStage() {
      if (state.stages.length <= 1) return;
      state.stages.splice(state.selectedStageIdx, 1);
      state.selectedStageIdx = Math.max(0, state.selectedStageIdx - 1);
      renderAll();
      showToast('Palier supprimé');
    }

    function freezeScenario(slot) {
      frozen[slot] = JSON.parse(JSON.stringify(lastSim));
      document.getElementById('btn-clear-comp').classList.remove('hidden');
      setChartMode('comparison');
      renderAll();
      showToast(`Scénario ${slot} figé !`);
    }

    function clearScenarios() {
      frozen = { A: null, B: null };
      document.getElementById('btn-clear-comp').classList.add('hidden');
      setChartMode('detailed');
      renderAll();
      showToast('Comparatif effacé');
    }

    function setChartMode(mode) {
      state.chartMode = mode;
      document.querySelectorAll('.mode-btn').forEach(b => {
        const active = b.dataset.mode === mode;
        b.className = active
          ? 'mode-btn px-2.5 py-1 text-xs font-bold rounded-md bg-white text-slate-900 shadow-sm transition'
          : 'mode-btn px-2.5 py-1 text-xs font-bold rounded-md text-slate-600 hover:text-slate-900 transition';
      });
    }

    function switchMobileTab(tab) {
      const pIn = document.getElementById('panel-inputs');
      const pOut = document.getElementById('panel-outputs');
      const bIn = document.getElementById('tab-btn-inputs');
      const bOut = document.getElementById('tab-btn-outputs');
      if (tab === 'inputs') {
        pIn.classList.remove('hidden'); pOut.classList.add('hidden');
        bIn.className = 'py-2.5 text-xs sm:text-sm font-bold text-indigo-600 border-b-2 border-indigo-600 bg-white transition';
        bOut.className = 'py-2.5 text-xs sm:text-sm font-bold text-slate-500 border-b-2 border-transparent transition';
      } else {
        pIn.classList.add('hidden'); pOut.classList.remove('hidden');
        bOut.className = 'py-2.5 text-xs sm:text-sm font-bold text-indigo-600 border-b-2 border-indigo-600 bg-white transition';
        bIn.className = 'py-2.5 text-xs sm:text-sm font-bold text-slate-500 border-b-2 border-transparent transition';
        if (mainChart) mainChart.resize();
      }
    }

    // =========================================================================
    // 10. ÉCOUTEURS & INITIALISATION
    // =========================================================================
    function syncGlobalControls() {
      document.getElementById('in-inflation-active').checked = state.inflationActive;
      document.getElementById('in-inflation-rate').value = state.inflationRate;
      document.getElementById('val-inflation-rate').textContent = fmtPct(state.inflationRate, 1);
      document.getElementById('in-cone-active').checked = state.showCone;

      // PEE / PER
      document.getElementById('in-pee-abond-pct').value = state.peeConfig.abondementPct;
      document.getElementById('val-pee-abond-pct').textContent = `${state.peeConfig.abondementPct} %`;
      document.getElementById('in-pee-abond-cap').value = state.peeConfig.abondementCapAnnual;
      document.getElementById('in-per-deduct').checked = state.perConfig.deductEnabled;
      document.getElementById('in-per-cap').value = state.perConfig.deductCapAnnual;
      document.getElementById('in-per-saving-mode').value = state.perConfig.taxSavingMode;

      document.querySelectorAll('.tmi-btn').forEach(b => {
        const active = Number(b.dataset.tmi) === state.tmi;
        b.className = active
          ? 'tmi-btn py-1 text-[11px] font-bold rounded-lg border border-slate-900 bg-slate-900 text-white transition'
          : 'tmi-btn py-1 text-[11px] font-bold rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-slate-100 transition';
      });

      document.querySelectorAll('.etmi-btn').forEach(b => {
        const active = Number(b.dataset.etmi) === state.perConfig.exitTmi;
        b.className = active
          ? 'etmi-btn py-1 text-[11px] font-bold rounded-lg border border-purple-700 bg-purple-700 text-white transition'
          : 'etmi-btn py-1 text-[11px] font-bold rounded-lg border border-purple-200 bg-white text-purple-800 hover:bg-purple-100 transition';
      });
    }

    function bindEvents() {
      document.getElementById('in-init-total-pct').addEventListener('input', e => {
        state.initTotal = Math.max(0, parseFloat(e.target.value) || 0);
        syncInitFromPcts();
        renderAll();
      });

      document.getElementById('ed-monthly-total-input').addEventListener('input', e => {
        const st = state.stages[state.selectedStageIdx];
        st.monthlyTotal = Math.max(0, parseFloat(e.target.value) || 0);
        syncStageFromPcts(st);
        renderAll();
      });

      document.getElementById('in-inflation-active').addEventListener('change', e => { state.inflationActive = e.target.checked; renderAll(); });
      document.getElementById('in-inflation-rate').addEventListener('input', e => {
        state.inflationRate = parseFloat(e.target.value);
        document.getElementById('val-inflation-rate').textContent = fmtPct(state.inflationRate, 1);
        renderAll();
      });
      document.getElementById('in-cone-active').addEventListener('change', e => { state.showCone = e.target.checked; renderAll(); });

      // Contrôles PEE & PER
      document.getElementById('in-pee-abond-pct').addEventListener('input', e => {
        state.peeConfig.abondementPct = Number(e.target.value);
        document.getElementById('val-pee-abond-pct').textContent = `${state.peeConfig.abondementPct} %`;
        renderAll();
      });
      document.getElementById('in-pee-abond-cap').addEventListener('input', e => {
        state.peeConfig.abondementCapAnnual = Math.max(0, Number(e.target.value) || 0);
        renderAll();
      });
      document.getElementById('in-per-deduct').addEventListener('change', e => {
        state.perConfig.deductEnabled = e.target.checked;
        renderAll();
      });
      document.getElementById('in-per-cap').addEventListener('input', e => {
        state.perConfig.deductCapAnnual = Math.max(0, Number(e.target.value) || 0);
        renderAll();
      });
      document.getElementById('in-per-saving-mode').addEventListener('change', e => {
        state.perConfig.taxSavingMode = e.target.value;
        renderAll();
      });
      document.querySelectorAll('.etmi-btn').forEach(b => {
        b.addEventListener('click', () => { state.perConfig.exitTmi = Number(b.dataset.etmi); syncGlobalControls(); renderAll(); });
      });

      // Contrôles Règle des 4%
      document.getElementById('in-fire-target').addEventListener('input', e => { state.fire.targetMonthly = Number(e.target.value); renderAll(); });
      document.getElementById('in-fire-immo').addEventListener('change', e => { state.fire.includeImmoRent = e.target.checked; renderAll(); });
      document.getElementById('in-fire-line').addEventListener('change', e => { state.fire.showLine = e.target.checked; renderAll(); });
      document.querySelectorAll('.swr-btn').forEach(b => {
        b.addEventListener('click', () => { state.fire.swr = parseFloat(b.dataset.swr); renderAll(); });
      });

      document.querySelectorAll('.tmi-btn').forEach(b => {
        b.addEventListener('click', () => { state.tmi = Number(b.dataset.tmi); syncGlobalControls(); renderAll(); });
      });
      document.querySelectorAll('.mode-btn').forEach(b => {
        b.addEventListener('click', () => { setChartMode(b.dataset.mode); renderAll(); });
      });

      document.getElementById('ed-name').addEventListener('input', e => { state.stages[state.selectedStageIdx].name = e.target.value.slice(0, 100); renderTimeline(lastSim); });
      document.getElementById('ed-duration').addEventListener('input', e => {
        state.stages[state.selectedStageIdx].duration = Math.max(1, parseInt(e.target.value, 10) || 1);
        renderAll();
      });
    }


    // No executable HTML handlers. Each DOM event can call only one of
    // these reviewed functions, with typed values taken from its own control.
    const actionMap = new Map(Object.entries({
      addEvent, addStage, applyPreset, clearScenarios, deleteCurrentStage, deleteEvent, duplicateCurrentStage, fillRemainingApport, freezeScenario, normalizeInitPct, normalizeStagePct, onExpertChange, onInitAmountInput, onInitPctInput, onStageAmountInput, onStagePctInput, redirectInitCapExcess, resetApportSources, selectStage, setInitMode, setStageAllocMode, stepInitAmount, switchMobileTab, toggleEventExpand, updateApportSource, updateEvent
    }));
    for (const eventName of ['click', 'input', 'change']) {
      document.addEventListener(eventName, event => {
        if (!(event.target instanceof Element)) return;
        const attribute = 'data-atlas-' + eventName;
        const control = event.target.closest('[' + attribute + ']');
        if (!control) return;
        const [name, ...tokens] = control.getAttribute(attribute).split('|');
        const action = actionMap.get(name);
        if (!action) return;
        const values = tokens.map(token => {
          if (token === '@number') return Number(control.value);
          if (token === '@value') return control.value;
          if (token === 'true' || token === 'false') return token === 'true';
          if (/^-?\d+(?:\.\d+)?$/.test(token)) return Number(token);
          return token;
        });
        action(...values);
      });
    }

    const extraFields = ['other','personal','property','debt'];
    const seedVersion = 2401;
    const validSeed = data => Array.isArray(data) && data.length === 14 &&
      data[0] === seedVersion && data.slice(1).every(n => Number.isSafeInteger(n) && n >= 0 && n <= 100_000_000_000);
    // This frame never messages its parent. The sole input crossing the
    // sandbox boundary is the fixed-length array of anonymous money amounts.
    window.addEventListener('message', event => {
      if (event.source !== window.parent || !validSeed(event.data)) return;
      const euros = event.data.slice(1).map(cents => cents / 100);
      state.initMode = 'eur';
      state.initAmounts = emptyAmounts(Object.fromEntries(FUNDS.map((f, index) => [f.id, euros[index]])));
      state.baseline = Object.fromEntries(extraFields.map((key, index) => [key, euros[FUNDS.length + index]]));
      syncInitFromAmounts();
      renderAll();
    });

    window.addEventListener('DOMContentLoaded', () => {
      bindEvents();
      for (const key of extraFields) {
        document.getElementById('atlas-base-' + key).addEventListener('change', event => {
          const n = Number(event.target.value);
          state.baseline[key] = Number.isFinite(n) ? Math.min(1_000_000_000, Math.max(0, n)) : 0;
          renderAll();
        });
      }
      state.stages = [createStage({name: 'Scénario de départ', duration: 10})];
      syncInitFromAmounts();
      syncGlobalControls();
      renderAll();
    });
