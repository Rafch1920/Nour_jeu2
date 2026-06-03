// ============================================================
// AVÈNE PLATFORM - game.js  (version corrigée)
// ============================================================

const GameEngine = {

  // ── État global ───────────────────────────────────────────
  state: {
    phase: 'setup',
    level: 0,
    tournee: null,
    pharmacie: null,
    agent: null,
    stock: null,
    currentQuestion: null,
    usedQuestionIds: [],
    questionsData: [],
    answerWords: [],
    poolWords: [],
    level0Attempts: 0,
  },

  LEVELS: [
    { num:0, difficulte:'100%', label:'Niveau 0', icon:'🤍', color:'#9B59B6', bg:'rgba(155,89,182,0.12)', gift:null,       nextLabel:'Niveau 1 — 75%' },
    { num:1, difficulte:'75%',  label:'Niveau 1', icon:'🟢', color:'#27AE60', bg:'rgba(39,174,96,0.12)',   gift:'Type 1',   nextLabel:'Niveau 2 — 50%' },
    { num:2, difficulte:'50%',  label:'Niveau 2', icon:'🟡', color:'#F39C12', bg:'rgba(243,156,18,0.12)', gift:'Type 2',   nextLabel:'Niveau 3 — 25%' },
    { num:3, difficulte:'25%',  label:'Niveau 3', icon:'🟠', color:'#E67E22', bg:'rgba(230,126,34,0.12)', gift:'Type 3',   nextLabel:'Super Lot — 1%' },
    { num:4, difficulte:'1%',   label:'Super Lot',icon:'🔴', color:'#E74C3C', bg:'rgba(231,76,60,0.12)',  gift:'Super Lot', nextLabel:null },
  ],

  // ── Init : remplir le select Tournées ─────────────────────
  async init() {
    console.log('[Game] init');
    const selT = document.getElementById('selTournee');
    selT.innerHTML = '<option value="">Chargement…</option>';
    selT.disabled = true;

    try {
      const tournees = await API.get('/api/tournees');
      console.log('[Game] tournees:', tournees);

      selT.innerHTML = '<option value="">— Choisir une tournée —</option>';
      if (!tournees || tournees.length === 0) {
        selT.innerHTML = '<option value="">Aucune tournée disponible</option>';
        Toast.warning('Aucune tournée trouvée. Créez-en une dans la section Tournées.');
        return;
      }

      tournees.forEach(t => {
        const opt = document.createElement('option');
        const regionName = t.region_nom || t.region;
        opt.value = t.id;
        const statutLabel = t.statut === 'active' ? 'Active' : t.statut === 'en_pause' ? 'En pause' : 'Terminée';
        const dateRange = t.statut === 'active' ? `${formatDate(t.date_debut)} → ... (${statutLabel})` : `${formatDate(t.date_debut)} → ${formatDate(t.date_fin)} (${statutLabel})`;
        opt.textContent = `${regionName}  (${dateRange})`;
        opt.dataset.tournee = JSON.stringify(t);
        selT.appendChild(opt);
      });
      selT.disabled = false;

      // Pré-sélection via URL param ?agent_id=
      const params = new URLSearchParams(window.location.search);
      if (params.get('agent_id')) await this._preselectAgent(parseInt(params.get('agent_id')));

    } catch (err) {
      console.error('[Game] init error:', err);
      selT.innerHTML = '<option value="">Erreur de chargement</option>';
      Toast.error('Erreur chargement tournées : ' + err.message);
    }
  },

  // ── Pré-sélection depuis URL ──────────────────────────────
  async _preselectAgent(agentId) {
    try {
      const agents  = await API.get('/api/agents');
      const agent   = agents?.find(a => a.id === agentId);
      if (!agent) return;

      const pharms  = await API.get('/api/pharmacies');
      const pharm   = pharms?.find(p => p.id === agent.pharmacy_id);
      if (!pharm) return;

      const selT = document.getElementById('selTournee');
      if (!pharm.tournee_id) return;
      selT.value = pharm.tournee_id;
      await this.onTourneeChange();

      document.getElementById('selPharmacie').value = pharm.id;
      await this.onPharmacieChange();

      document.getElementById('selAgent').value = agentId;
      this._checkAgentStatus();
    } catch(e) { console.warn('preselectAgent error:', e); }
  },

  // ── Sélection tournée ─────────────────────────────────────
  async onTourneeChange() {
    const selT    = document.getElementById('selTournee');
    const selP    = document.getElementById('selPharmacie');
    const selA    = document.getElementById('selAgent');
    const btnStart = document.getElementById('startGameBtn');

    // Reset downstream
    selP.innerHTML = '<option value="">— Choisir une pharmacie —</option>';
    selP.disabled  = true;
    selA.innerHTML = '<option value="">— Choisir un agent —</option>';
    selA.disabled  = true;
    btnStart.disabled = true;
    document.getElementById('stockPreview').style.display = 'none';
    document.getElementById('agentStatutAlert').style.display = 'none';

    const tourneeId = parseInt(selT.value);
    if (!tourneeId) return;

    // Store tournee data
    const opt = selT.options[selT.selectedIndex];
    try { this.state.tournee = JSON.parse(opt.dataset.tournee); } catch { this.state.tournee = { id: tourneeId }; }

    try {
      // Load pharmacies
      const pharmacies = await API.get(`/api/pharmacies?tournee_id=${tourneeId}`);
      console.log('[Game] pharmacies:', pharmacies);

      if (!pharmacies || pharmacies.length === 0) {
        selP.innerHTML = '<option value="">Aucune pharmacie pour cette tournée</option>';
        Toast.info('Aucune pharmacie dans cette tournée.');
        return;
      }

      pharmacies.forEach(p => {
        const opt = document.createElement('option');
        opt.value = p.id;
        opt.textContent = `${p.nom}${p.est_visitee ? ' ✅' : ''}`;
        opt.dataset.pharm = JSON.stringify(p);
        selP.appendChild(opt);
      });
      selP.disabled = false;

      // Load stock
      const stock = await API.get(`/api/stock/${tourneeId}`);
      console.log('[Game] stock load:', stock?.cadeaux?.length, 'items');
      this.state.stock = stock;
      this._renderStockPreview(stock);
      document.getElementById('stockPreview').style.display = 'block';

    } catch (err) {
      console.error('[Game] stock load error:', err.message);
      Toast.error('Erreur chargement données : ' + err.message);
    }
  },

  // ── Sélection pharmacie ───────────────────────────────────
  async onPharmacieChange() {
    const selP    = document.getElementById('selPharmacie');
    const selA    = document.getElementById('selAgent');
    const btnStart = document.getElementById('startGameBtn');

    selA.innerHTML = '<option value="">— Choisir un agent —</option>';
    selA.disabled  = true;
    btnStart.disabled = true;
    document.getElementById('agentStatutAlert').style.display = 'none';

    const pharmId = parseInt(selP.value);
    if (!pharmId) return;

    const opt = selP.options[selP.selectedIndex];
    try { this.state.pharmacie = JSON.parse(opt.dataset.pharm); } catch { this.state.pharmacie = { id: pharmId }; }

    try {
      const agents = await API.get(`/api/agents?pharmacy_id=${pharmId}`);
      console.log('[Game] agents:', agents);

      if (!agents || agents.length === 0) {
        selA.innerHTML = '<option value="">Aucun agent pour cette pharmacie</option>';
        Toast.info('Aucun agent dans cette pharmacie.');
        return;
      }

      agents.forEach(a => {
        const opt = document.createElement('option');
        opt.value = a.id;
        opt.textContent = `${a.nom} — ${a.statut_jeu || 'Non Joué'}`;
        opt.dataset.agent = JSON.stringify(a);
        selA.appendChild(opt);
      });
      selA.disabled = false;

    } catch (err) {
      Toast.error('Erreur chargement agents : ' + err.message);
    }
  },

  // ── Vérification statut agent sélectionné ─────────────────
  _checkAgentStatus() {
    const selA = document.getElementById('selAgent');
    const btnStart = document.getElementById('startGameBtn');
    const alertEl  = document.getElementById('agentStatutAlert');

    btnStart.disabled = !selA.value;
    alertEl.style.display = 'none';

    if (!selA.value) return;

    const opt = selA.options[selA.selectedIndex];
    let agent;
    try { agent = JSON.parse(opt.dataset.agent); } catch { return; }

    this.state.agent = agent;

    if (agent.statut_jeu && agent.statut_jeu !== 'Non Joué') {
      alertEl.style.display = 'block';
      alertEl.innerHTML = `
        <div style="background:rgba(243,156,18,0.1);border:1px solid rgba(243,156,18,0.3);
          border-radius:var(--radius-sm);padding:12px 16px;color:var(--warning);font-size:0.85rem;margin-top:8px;">
          ⚠️ Cet agent a déjà joué : <strong>${agent.statut_jeu}</strong>. 
          Vous pouvez relancer une nouvelle session.
        </div>`;
    }
  },

  // ── Stock preview ─────────────────────────────────────────
  _renderStockPreview(stock) {
    if (!stock) return;
    const el = document.getElementById('stockDetails');
    // Nouveau format cadeaux flexible
    if (stock.cadeaux && stock.cadeaux.length > 0) {
      const icons = ['🎁', '🎀', '🏆', '💎'];
      el.innerHTML = stock.cadeaux.map((cat, ci) => {
        const items = cat.items || [];
        const totalInit = items.reduce((s, i) => s + (i.qt_initial || 0), 0);
        const totalCur  = items.reduce((s, i) => s + (i.qt_actuel || 0), 0);
        const pct = totalInit > 0 ? Math.round((totalCur / totalInit) * 100) : 0;
        const cls = totalCur === 0 ? 'low' : totalCur < totalInit * 0.3 ? 'medium' : '';
        return `
          <div style="margin-bottom:14px;">
            <div class="flex justify-between mb-4">
              <span style="font-weight:500;">${icons[ci] || '🎁'} ${cat.nom || 'Catégorie ' + (ci+1)}</span>
              <span class="badge ${totalCur === 0 ? 'badge-error' : totalCur < 5 ? 'badge-warning' : 'badge-success'}">${totalCur} / ${totalInit}</span>
            </div>
            <div class="stock-bar"><div class="stock-bar-fill ${cls}" style="width:${pct}%"></div></div>
            ${items.length > 0 ? `
            <div style="margin-top:6px;display:flex;flex-wrap:wrap;gap:6px;">
              ${items.map(i => `<span class="badge badge-muted">${i.nom}: ${i.qt_actuel || 0}/${i.qt_initial || 0}</span>`).join('')}
            </div>` : ''}
          </div>`;
      }).join('');
      return;
    }
    // Ancien format (rétrocompatibilité)
    const s   = stock.stock_actuel  || {};
    const ini = stock.stock_initial || {};
    const items = [
      { key:'type1',    label:'Cadeau Type 1', icon:'🎁' },
      { key:'type2',    label:'Cadeau Type 2', icon:'🎀' },
      { key:'type3',    label:'Cadeau Type 3', icon:'🏆' },
      { key:'superlot', label:'Super Lot',      icon:'💎' },
    ];
    el.innerHTML = items.map(item => {
      const cur  = s[item.key]   ?? 0;
      const ini_ = ini[item.key] ?? 0;
      const pct  = ini_ > 0 ? Math.round((cur / ini_) * 100) : 0;
      const cls  = pct === 0 ? 'low' : pct < 30 ? 'medium' : '';
      return `
        <div style="margin-bottom:14px;">
          <div class="flex justify-between mb-4">
            <span style="font-weight:500;">${item.icon} ${item.label}</span>
            <span class="badge ${cur === 0 ? 'badge-error' : cur < 5 ? 'badge-warning' : 'badge-success'}">${cur} / ${ini_}</span>
          </div>
          <div class="stock-bar"><div class="stock-bar-fill ${cls}" style="width:${pct}%"></div></div>
        </div>`;
    }).join('');
  },

  // ── Démarrer le jeu ───────────────────────────────────────
  async startGame() {
    const selA = document.getElementById('selAgent');
    const selP = document.getElementById('selPharmacie');
    const selT = document.getElementById('selTournee');

    if (!selT.value || !selP.value || !selA.value) {
      Toast.warning('Sélectionnez une tournée, une pharmacie et un agent.');
      return;
    }

    // Ensure state is set
    if (!this.state.agent) {
      const opt = selA.options[selA.selectedIndex];
      try { this.state.agent = JSON.parse(opt.dataset.agent); } catch { this.state.agent = { id: selA.value }; }
    }
    if (!this.state.pharmacie) {
      const opt = selP.options[selP.selectedIndex];
      try { this.state.pharmacie = JSON.parse(opt.dataset.pharm); } catch { this.state.pharmacie = { id: selP.value }; }
    }

    // Reset game state
    this.state.level           = 0;
    this.state.level0Attempts  = 0;
    this.state.usedQuestionIds = [];
    this.state.questionsData   = [];
    this.state.answerWords     = [];
    this.state.poolWords       = [];
    this.state.phase           = 'playing';

    document.getElementById('setupScreen').style.display  = 'none';
    document.getElementById('gameScreen').style.display   = 'block';
    document.getElementById('resultScreen').style.display = 'none';
    document.getElementById('gameSubtitle').textContent   =
      `${this.state.agent?.nom || '?'} — ${this.state.pharmacie?.nom || '?'}`;

    await this._loadQuestion();
  },

  // ── Charger une question ──────────────────────────────────
  async _loadQuestion() {
    const lvl = this.LEVELS[this.state.level];
    this._updateLevelDots();

    // Reset bouton valider
    const btn = document.getElementById('validateBtn');
    btn.disabled = false;
    btn.textContent = '✅ Valider';

    // Vider zones
    this.state.answerWords = [];
    this.state.poolWords   = [];

    const card = document.getElementById('questionCard');
    card.style.animation  = 'none';
    card.style.borderColor = '';
    card.style.boxShadow  = '';
    card.classList.remove('wrong');

    try {
      const exclude = this.state.usedQuestionIds.join(',');
      const url = `/api/questions?difficulte=${encodeURIComponent(lvl.difficulte)}&exclude=${exclude}`;
      const question = await API.get(url);
      console.log('[Game] question loaded:', question?.id, question?.enonce?.substring(0,40));

      if (!question) throw new Error('Aucune question reçue');
      this.state.currentQuestion = question;
      this.state.usedQuestionIds.push(question.id);
      this._renderQuestion(question, lvl);

    } catch (err) {
      console.error('[Game] loadQuestion error:', err);
      Toast.error('Impossible de charger la question : ' + err.message + '. Vérifiez la banque de questions.');
    }
  },

  // ── Afficher la question ──────────────────────────────────
  _renderQuestion(question, lvl) {
    // Badge difficulté
    document.getElementById('difficultyBadge').innerHTML = `
      <span style="background:${lvl.bg};color:${lvl.color};padding:6px 16px;
        border-radius:20px;font-size:0.82rem;font-weight:700;letter-spacing:0.06em;display:inline-block;">
        ${lvl.icon} ${lvl.label} &mdash; ${lvl.difficulte} de réussite
      </span>`;

    document.getElementById('questionText').textContent = question.enonce;

    // Mélanger tous les mots
    const all = [...(question.blocs_corrects || []), ...(question.blocs_pieges || [])];
    this._shuffle(all);
    this.state.poolWords = [...all];

    this._renderPool();
    this._renderAnswerZone();
    this._updateWordCount();

    // Animation entrée
    void document.getElementById('questionCard').offsetWidth; // reflow
    document.getElementById('questionCard').style.animation = 'fadeIn 0.4s ease';
  },

  // ── Rendre la zone pool ───────────────────────────────────
  _renderPool() {
    const pool = document.getElementById('wordPool');
    pool.innerHTML = '';
    this.state.poolWords.forEach((word, i) => {
      const chip = document.createElement('span');
      chip.className = 'word-chip';
      chip.textContent = word;
      chip.style.animationDelay = `${i * 0.06}s`;
      chip.addEventListener('click', () => this._poolToAnswer(word, chip));
      pool.appendChild(chip);
    });
  },

  // ── Rendre la zone réponse ────────────────────────────────
  _renderAnswerZone() {
    const zone = document.getElementById('answerZone');
    zone.innerHTML = '';
    this.state.answerWords.forEach((word, idx) => {
      const chip = document.createElement('span');
      chip.className = 'word-chip placed';
      chip.textContent = word;
      chip.addEventListener('click', () => this._answerToPool(idx));
      zone.appendChild(chip);
    });
  },

  // Pool → Réponse (quand on clique un mot dans le pool)
  _poolToAnswer(word, chip) {
    // Retirer du pool state
    const idx = this.state.poolWords.indexOf(word);
    if (idx !== -1) this.state.poolWords.splice(idx, 1);

    // Ajouter à la réponse
    this.state.answerWords.push(word);

    // Animation sortie du pool
    chip.style.opacity = '0';
    chip.style.transform = 'scale(0.8)';
    chip.style.transition = 'all 0.15s ease';
    setTimeout(() => chip.remove(), 150);

    // Ajouter dans la zone réponse
    const zone = document.getElementById('answerZone');
    const newChip = document.createElement('span');
    newChip.className = 'word-chip placed';
    newChip.textContent = word;
    const answerIdx = this.state.answerWords.length - 1;
    newChip.addEventListener('click', () => this._answerToPool(answerIdx));
    zone.appendChild(newChip);

    this._updateWordCount();
  },

  // Réponse → Pool (quand on clique un mot placé)
  _answerToPool(idx) {
    const word = this.state.answerWords[idx];
    if (word === undefined) return;

    // Retirer de answerWords
    this.state.answerWords.splice(idx, 1);

    // Remettre dans pool
    this.state.poolWords.push(word);

    // Re-render les deux zones proprement
    this._renderAnswerZone();
    this._renderPool();
    this._updateWordCount();
  },

  clearAnswer() {
    // Tout remettre dans le pool
    this.state.poolWords   = [...this.state.poolWords, ...this.state.answerWords];
    this.state.answerWords = [];
    this._renderAnswerZone();
    this._renderPool();
    this._updateWordCount();
  },

  _updateWordCount() {
    const n = this.state.answerWords.length;
    document.getElementById('wordsCount').textContent = `${n} mot${n > 1 ? 's' : ''} placé${n > 1 ? 's' : ''}`;
  },

  // ── Validation ────────────────────────────────────────────
  async validateAnswer() {
    if (!this.state.answerWords.length) {
      Toast.warning('Placez au moins un mot dans la zone de réponse');
      return;
    }

    const correct = this.state.currentQuestion?.blocs_corrects || [];
    const answer  = this.state.answerWords;

    const isCorrect =
      answer.length === correct.length &&
      correct.every(w => answer.includes(w));

    const lvl = this.LEVELS[this.state.level];

    document.getElementById('validateBtn').disabled = true;

    this.state.questionsData.push({
      question: this.state.currentQuestion.enonce,
      resultat: isCorrect
        ? `✅ Correct (${answer.join(' ')})`
        : `❌ Incorrect — réponse: ${answer.join(' ')} — attendu: ${correct.join(' ')}`
    });

    if (isCorrect) {
      await this._handleCorrect(lvl);
    } else {
      await this._handleWrong(lvl, correct);
    }
  },

  // ── Bonne réponse ─────────────────────────────────────────
  async _handleCorrect(lvl) {
    this._triggerSuccessBubbles();

    if (lvl.num === 4) {
      // Super Lot automatique
      const cadeaux = this.state.stock?.cadeaux;
      let superItem = null;
      if (cadeaux && cadeaux.length > 3) {
        const superItems = cadeaux[3]?.items || [];
        for (const item of superItems) {
          if ((item.qt_actuel || 0) > 0) { superItem = item.nom; break; }
        }
      }
      if (superItem) {
        await this._endGame(true, 'Super Lot', superItem);
      } else {
        await this._endGame(true, 'Super Lot');
      }
      return;
    }
    // Niveau 0 — pas de cadeau, passer au niveau suivant
    if (lvl.num === 0) {
      this.state.level0Attempts = 0;
      this.state.level++;
      await this._loadQuestion();
      return;
    }
    this._showGiftModal(lvl);
  },

  async _showGiftModal(lvl) {
    const stock   = this.state.stock;
    const nextLvl = this.LEVELS[lvl.num + 1];
    const catIndex = lvl.num - 1;

    document.getElementById('giftModalTitle').textContent = `${lvl.icon} Niveau ${lvl.num} réussi !`;
    document.getElementById('giftModalDesc').textContent  = 'Choisissez votre récompense ou tentez le niveau suivant.';

    // Si stock manquant, on le re-charge
    let cadeaux = stock?.cadeaux;
    console.log('[GiftModal] stock:', stock, 'cadeaux:', cadeaux, 'catIndex:', catIndex, 'level:', this.state.level);
    if (!cadeaux && this.state.tournee?.id) {
      try {
        const s = await API.get(`/api/stock/${this.state.tournee.id}`);
        console.log('[GiftModal] refetch stock:', s);
        this.state.stock = s;
        cadeaux = s?.cadeaux;
      } catch (e) { console.warn('[GiftModal] refetch failed:', e); }
    }
    if (cadeaux && cadeaux.length > 0) {
      const icons = ['🎁', '🎀', '🏆', '💎'];
      const cat = cadeaux[catIndex];
      let html = '<div class="gift-choices">';
      if (cat && cat.items?.length > 0) {
        cat.items.forEach(item => {
          html += `
            <button class="gift-btn primary-gift" onclick="GameEngine._takeGiftItem('${cat.nom.replace(/'/g, "\\'")}', '${item.nom.replace(/'/g, "\\'")}')">
              <span class="gift-icon">🎁</span>
              <strong>Décrocher mon Cadeau</strong>
              <span class="gift-label" style="color:var(--success);">Fin de session</span>
            </button>`;
        });
      }
      if (nextLvl) {
        html += `
          <button class="gift-btn continue-btn" onclick="GameEngine._goNextLevel()" style="grid-column:1/-1;">
            <span class="gift-icon">${nextLvl.icon}</span>
            <strong>Tout risquer pour tout gagner</strong>
            <span class="gift-label">${nextLvl.difficulte} de chances</span>
            <span class="gift-label suspense-label">Risque de tout perdre !</span>
          </button>`;
      }
      html += '</div>';
      document.getElementById('giftChoices').innerHTML = html;
      Modal.open('giftModal');
      return;
    }

    // Ancien format (rétrocompatibilité) — sans afficher les stocks
    document.getElementById('giftChoices').innerHTML = `
      <button class="gift-btn primary-gift" onclick="GameEngine._takeGift('${lvl.gift}')">
        <span class="gift-icon">🎁</span>
        <strong>Décrocher mon Cadeau</strong>
        <span class="gift-label" style="color:var(--success);">Fin de session</span>
      </button>
      ${nextLvl ? `
      <button class="gift-btn continue-btn" onclick="GameEngine._goNextLevel()">
        <span class="gift-icon">${nextLvl.icon}</span>
        <strong>Tout risquer pour tout gagner</strong>
        <span class="gift-label">${nextLvl.difficulte} de chances</span>
        <span class="gift-label suspense-label">Risque de tout perdre !</span>
      </button>` : ''}
    `;
    Modal.open('giftModal');
  },

  async _takeGift(giftType) {
    Modal.close('giftModal');
    await this._endGame(true, giftType, null);
  },

  async _takeGiftItem(catName, itemName) {
    Modal.close('giftModal');
    await this._endGame(true, catName, itemName);
  },

  async _goNextLevel() {
    Modal.close('giftModal');
    this.state.level++;
    await this._loadQuestion();
  },

  // ── Mauvaise réponse ──────────────────────────────────────
  async _handleWrong(lvl, correct) {
    const card = document.getElementById('questionCard');
    card.style.animation  = 'wrongAnswerShake 0.6s ease forwards';
    card.style.borderColor = 'var(--error)';
    card.style.boxShadow  = '0 0 30px rgba(231,76,60,0.3)';
    setTimeout(() => {
      card.style.borderColor = '';
      card.style.boxShadow   = '';
    }, 1800);

    if (lvl.num === 0) {
      this.state.level0Attempts++;
      if (this.state.level0Attempts >= 3) {
        Toast.error(`Mauvaise réponse ! La bonne réponse était : ${correct.join(' → ')}`);
        setTimeout(() => this._endGame(false, null), 1500);
      } else if (this.state.level0Attempts === 2) {
        // Nouvelle question niveau 0
        this.state.usedQuestionIds.push(this.state.currentQuestion.id);
        this.clearAnswer();
        setTimeout(() => this._loadQuestion(), 1200);
      } else {
        // Deuxième chance — même question, vider la réponse
        Toast.info('❌ Incorrect — Essayez encore une fois !');
        this.clearAnswer();
        document.getElementById('validateBtn').disabled = false;
      }
      return;
    }

    Toast.error(`Mauvaise réponse ! La bonne réponse était : ${correct.join(' → ')}`);
    setTimeout(() => this._endGame(false, null), 1000);
  },

  // ── Fin de partie ─────────────────────────────────────────
  async _endGame(won, giftType, giftItem) {
    this.state.phase = 'result';
    try {
      await API.post('/api/game/submit', {
        agent_id:      this.state.agent?.id,
        pharmacy_id:   this.state.pharmacie?.id,
        tournee_id:    this.state.tournee?.id,
        niveau:        this.state.level,
        reponse_correcte: won,
        cadeau_choisi: giftType,
        cadeau_item:   giftItem,
        questions_data: this.state.questionsData
      });
    } catch (err) {
      Toast.warning('Bilan non enregistré : ' + err.message);
    }

    // Refresh stock
    if (this.state.tournee?.id) {
      try { this.state.stock = await API.get(`/api/stock/${this.state.tournee.id}`); } catch {}
    }

    document.getElementById('gameScreen').style.display = 'none';

    if (won && (giftType || giftItem)) {
      this._showGiftBreakBox(giftType, giftItem);
    } else {
      document.getElementById('resultScreen').style.display = 'block';
      this._renderResult(won, giftItem || giftType);
    }
  },

  // ── Gift Win Flow: Wheel → Box → Zoom + Fireworks ──────────
  async _showGiftBreakBox(giftType, giftItem) {
    let stock = this.state.stock;
    const catIndex = this.state.level - 1; // Level 1 → cat 0, Level 2 → cat 1 …
    console.log('[GiftBox] stock:', stock, 'catIndex:', catIndex, 'giftType:', giftType, 'giftItem:', giftItem);

    // If stock missing, refetch
    if (!stock?.cadeaux && this.state.tournee?.id) {
      try {
        const s = await API.get(`/api/stock/${this.state.tournee.id}`);
        console.log('[GiftBox] refetch stock:', s);
        this.state.stock = s;
        stock = s;
      } catch (e) { console.warn('[GiftBox] refetch failed:', e); }
    }

    let items = [];
    let imageUrl = '';
    this._spinPreSelected = undefined;

    if (stock?.cadeaux && stock.cadeaux[catIndex]) {
      const cat = stock.cadeaux[catIndex];
      console.log('[GiftBox] category:', cat);
      items = (cat.items || []).filter(it => (it.qt_actuel || 0) > 0);
      console.log('[GiftBox] filtered items:', items);

      // If agent pre-selected a specific item, mark it (wheel still shows all)
      if (giftItem) {
        const found = items.findIndex(it => it.nom === giftItem);
        if (found !== -1) {
          this._spinPreSelected = found;
          imageUrl = items[found].image_url || '';
        }
      }
      // Pick any item with an image for box + zoom preview
      if (!imageUrl && items.length > 0) {
        const withImg = items.find(it => it.image_url);
        if (withImg) imageUrl = withImg.image_url;
      }
    }

    // Fallback — try to get any item name from the level's category even without stock
    if (items.length === 0 && stock?.cadeaux && stock.cadeaux[catIndex]) {
      const cat = stock.cadeaux[catIndex];
      items = (cat.items || []).map(it => ({ ...it }));
      if (items.length === 0) items = [{ nom: 'Cadeau', image_url: '' }];
    } else if (items.length === 0) {
      items = [{ nom: giftItem || giftType || 'Cadeau', image_url: imageUrl || '' }];
    }
    console.log('[GiftBox] final items:', items.map(i => i.nom));

    // Determine winner (pre-selected item or random)
    const winnerIndex = this._spinPreSelected !== undefined ? this._spinPreSelected : Math.floor(Math.random() * items.length);
    const winner = items[winnerIndex];
    if (!imageUrl) imageUrl = winner.image_url || '';
    this._spinWinnerIdx = winnerIndex;
    this._spinItems = items;
    this._spinImageUrl = imageUrl;
    console.log('[GiftBox] winner:', winner?.nom, 'imageUrl:', imageUrl?.substring(0, 60));

    const overlay = document.getElementById('giftBreakOverlay');
    overlay.classList.add('open');
    this._buildWheel(items, imageUrl, winner.nom);
    setTimeout(() => this._spinWheel(), 500);
  },

  _buildWheel(items, imageUrl, winnerName) {
    const wheel = document.getElementById('wheel');
    const n = items.length;
    const segAngle = 360 / n;
    const palette = [
      '#E37A5A','#A2D2DF','#27AE60','#F1C40F','#9B59B6',
      '#E74C3C','#2ECC71','#3498DB','#E67E22','#1ABC9C',
      '#F39C12','#2980B9','#D35400','#8E44AD','#16A085',
    ];

    // Reset wheel rotation
    wheel.style.transition = 'none';
    wheel.style.transform = 'rotate(0deg)';

    // Conic-gradient segments
    const stops = items.map((it, i) => {
      const s = i * segAngle;
      const e = (i + 1) * segAngle;
      return `${palette[i % palette.length]} ${s}deg ${e}deg`;
    }).join(', ');
    wheel.style.background = `conic-gradient(${stops})`;

    // Segment separators
    const oldSe = wheel.querySelectorAll('.wheel-sep, .wheel-label-wrap');
    oldSe.forEach(el => el.remove());

    for (let i = 0; i < n; i++) {
      const sep = document.createElement('div');
      sep.className = 'wheel-sep';
      sep.style.transform = `rotate(${i * segAngle}deg)`;
      wheel.appendChild(sep);
    }

    // Labels
    for (let i = 0; i < n; i++) {
      const angle = i * segAngle + segAngle / 2;
      const wrap = document.createElement('div');
      wrap.className = 'wheel-label-wrap';
      wrap.style.transform = `rotate(${angle}deg)`;
      const lbl = document.createElement('span');
      lbl.className = 'wheel-label';
      lbl.textContent = items[i].nom;
      // Counter-rotate so text is readable, push outward
      lbl.style.transform = `translate(-50%, -110px) rotate(${-angle + 180}deg)`;
      wrap.appendChild(lbl);
      wheel.appendChild(wrap);
    }

    // Pre-fill box inner
    const inner = document.getElementById('giftBoxInner');
    inner.innerHTML = imageUrl
      ? `<img src="${imageUrl}" alt="${winnerName}" onerror="this.outerHTML='<span class=gift-box-fallback>🎁</span>'">`
      : `<span class="gift-box-fallback">🎁</span>`;

    // Pre-fill zoom
    const zc = document.getElementById('zoomContainer');
    zc.innerHTML = imageUrl
      ? `<img src="${imageUrl}" alt="Cadeau gagné" onerror="this.outerHTML='<span class=gift-zoom-fallback>🎁</span>'">`
      : `<span class="gift-zoom-fallback">🎁</span>`;
  },

  _spinWheel() {
    const wheel = document.getElementById('wheel');
    const msg = document.getElementById('wheelMessage');
    const n = this._spinItems.length;
    const segAngle = 360 / n;
    const target = this._spinWinnerIdx * segAngle + segAngle / 2;
    const extra = (5 + Math.floor(Math.random() * 3)) * 360;
    const total = target + extra;

    msg.textContent = '🎰 ...';
    wheel.style.transition = 'transform 4s cubic-bezier(0.17, 0.67, 0.12, 0.99)';
    wheel.style.transform = `rotate(${total}deg)`;

    setTimeout(() => {
      const winner = this._spinItems[this._spinWinnerIdx];
      msg.textContent = `🏆 ${winner.nom} !`;
      msg.style.animation = 'none';
      msg.style.color = '#FFD700';
      msg.style.fontSize = '1.4rem';
      setTimeout(() => this._openGiftBox(), 900);
    }, 4200);
  },

  _openGiftBox() {
    document.getElementById('wheelStage').style.display = 'none';
    const bs = document.getElementById('boxStage');
    bs.style.display = 'flex';
    const msg = document.getElementById('boxMessage');
    msg.textContent = `🎉 ${this._spinItems[this._spinWinnerIdx].nom} !`;

    // Trigger lid animation
    requestAnimationFrame(() => {
      document.getElementById('giftBox3d').classList.add('open');
    });

    // After box opens, move to zoom + fireworks
    setTimeout(() => this._startZoomFireworks(), 2200);
  },

  _startZoomFireworks() {
    document.getElementById('boxStage').style.display = 'none';
    document.getElementById('zoomStage').style.display = 'flex';

    // Continuous fireworks
    this._fwActive = true;
    this._fireworkBurst();
    this._fwTimer = setInterval(() => {
      if (!this._fwActive) return;
      this._fireworkBurst();
    }, 700);

    this._triggerConfetti();

    // Keep re-triggering confetti (second layer)
    this._cfTimer = setInterval(() => {
      if (!this._fwActive) return;
      this._triggerConfetti();
    }, 4000);
  },

  _fireworkBurst() {
    const container = document.getElementById('giftBreakOverlay');
    const cx = 10 + Math.random() * 80;
    const cy = 5 + Math.random() * 70;
    const n = 30 + ~~(Math.random() * 20);
    const colors = ['#FF6B6B','#FFD700','#FF4500','#00FF88','#FF69B4','#00BFFF','#FFD700','#FFD700','#fff','#fff'];

    for (let i = 0; i < n; i++) {
      const p = document.createElement('div');
      p.className = 'gift-firework';
      const angle = (Math.PI * 2 / n) * i + (Math.random() - 0.5) * 0.4;
      const dist = 60 + Math.random() * 180;
      const sz = 2 + Math.random() * 6;
      const c = colors[~~(Math.random() * colors.length)];
      const shapes = ['50%','1px','3px','50%','2px'];
      p.style.cssText = `
        left:${cx}%; top:${cy}%;
        width:${sz}px; height:${sz}px;
        background:${c};
        border-radius:${shapes[~~(Math.random() * shapes.length)]};
        --sx:${Math.cos(angle) * dist}px;
        --sy:${Math.sin(angle) * dist}px;
        animation: sparkleBurst ${0.8 + Math.random() * 1.2}s ease-out forwards;
        animation-delay:${Math.random() * 0.15}s;
        box-shadow: 0 0 ${4 + Math.random() * 8}px ${c};
      `;
      container.appendChild(p);
      setTimeout(() => p.remove(), 3000);
    }
  },

  _cleanupBreakBox() {
    this._fwActive = false;
    if (this._fwTimer) { clearInterval(this._fwTimer); this._fwTimer = null; }
    if (this._cfTimer) { clearInterval(this._cfTimer); this._cfTimer = null; }
    const overlay = document.getElementById('giftBreakOverlay');
    overlay.classList.remove('open');
    document.querySelectorAll('.gift-firework, .gift-confetti').forEach(el => el.remove());
  },

  _renderResult(won, giftType) {
    let html = '';
    if (won && giftType) {
      const isSuper = giftType === 'Super Lot' || giftType?.toLowerCase().includes('super');
      if (isSuper) {
        this._triggerConfetti();
        html = `
          <span class="result-icon">💎</span>
          <h2 class="result-title" style="color:var(--primary);">SUPER LOT DÉCROCHÉ !</h2>
          <p class="result-subtitle">Performance extraordinaire — ${this.state.agent?.nom} est exceptionnel !</p>`;
      } else {
        html = `
          <span class="result-icon">🎁</span>
          <h2 class="result-title" style="color:var(--success);">Cadeau Gagné : ${giftType} !</h2>
          <p class="result-subtitle">${this.state.agent?.nom} a brillamment réussi le défi Avène</p>
          <div class="thermal-badge" style="margin:16px auto;display:inline-flex;">✅ Bilan enregistré</div>`;
      }
    } else {
      const correct = this.state.currentQuestion?.blocs_corrects || [];
      html = `
        <span class="result-icon">💧</span>
        <h2 class="result-title">À la prochaine !</h2>
        <p class="result-subtitle">La bonne réponse était :</p>
        <div style="display:flex;flex-wrap:wrap;gap:8px;justify-content:center;margin:16px 0;">
          ${correct.map(w => `<span class="chip-tag">${w}</span>`).join('')}
        </div>`;
    }

    html += `
      <hr class="divider">
      <div class="actions-bar" style="justify-content:center;flex-wrap:wrap;gap:12px;">
        <button class="btn btn-primary btn-lg" onclick="GameEngine.resetGame()">🎮 Nouvelle session</button>
        <a href="/reporting.html" class="btn btn-outline btn-lg">📊 Voir les bilans</a>
        <a href="/agents.html"    class="btn btn-outline btn-lg">👤 Retour agents</a>
      </div>`;

    document.getElementById('resultContent').innerHTML = html;
  },

  // ── Indicateur niveaux ────────────────────────────────────
  _updateLevelDots() {
    for (let i = 0; i <= 4; i++) {
      const dot = document.getElementById(`lvl${i}dot`);
      if (!dot) continue;
      dot.className = 'level-dot';
      if (i < this.state.level)  dot.classList.add('complete');
      if (i === this.state.level) dot.classList.add('active');
    }
  },

  // ── Animations ────────────────────────────────────────────
  _triggerSuccessBubbles() {
    const overlay = document.getElementById('bubbleOverlay');
    if (!overlay) return;
    overlay.innerHTML = '';
    overlay.classList.add('active');
    for (let i = 0; i < 20; i++) {
      const b   = document.createElement('div');
      b.className = 'bubble';
      const sz  = 20 + Math.random() * 70;
      const dur = 1.5 + Math.random() * 2;
      b.style.cssText = `width:${sz}px;height:${sz}px;left:${Math.random()*100}%;--dur:${dur}s;animation-delay:${Math.random()*1.2}s;opacity:${0.3+Math.random()*0.5};`;
      overlay.appendChild(b);
    }
    setTimeout(() => { overlay.classList.remove('active'); overlay.innerHTML = ''; }, 3500);
  },

  _triggerConfetti() {
    const tones = ['#FFD700', '#FFE55C', '#fff8dc', '#ffffff', '#f0e6d3', '#e8d5a3'];
    for (let i = 0; i < 40; i++) {
      const p = document.createElement('div');
      p.className = 'gift-confetti';
      const dur = 3 + Math.random() * 3;
      p.style.cssText = `
        left:${Math.random() * 100}vw; top:-12px;
        width:${4 + Math.random() * 6}px; height:${4 + Math.random() * 6}px;
        background:${tones[~~(Math.random() * tones.length)]};
        border-radius:${Math.random() > 0.5 ? '50%' : '2px'};
        animation: confettiFall ${dur}s cubic-bezier(0.25,0.1,0.25,1) forwards;
        animation-delay:${Math.random() * 2}s;
        transform: rotate(${Math.random() * 360}deg);
        box-shadow: 0 0 4px rgba(255,215,0,0.15);
      `;
      document.body.appendChild(p);
      setTimeout(() => p.remove(), (dur + 3) * 1000);
    }
  },

  _shuffle(arr) {
    for (let i = arr.length - 1; i > 0; i--) {
      const j = ~~(Math.random() * (i + 1));
      [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    return arr;
  },

  // ── Reset ─────────────────────────────────────────────────
  resetGame() {
    this.state = {
      phase:'setup', level:1, tournee:null, pharmacie:null,
      agent:null, stock:null, currentQuestion:null,
      usedQuestionIds:[], questionsData:[], answerWords:[], poolWords:[]
    };
    Modal.close('giftModal');
    this._cleanupBreakBox();
    document.getElementById('setupScreen').style.display  = 'block';
    document.getElementById('gameScreen').style.display   = 'none';
    document.getElementById('resultScreen').style.display = 'none';
    document.getElementById('gameSubtitle').textContent   = 'Configuration de la session';
    document.getElementById('agentStatutAlert').style.display = 'none';
    document.getElementById('stockPreview').style.display = 'none';

    // Reset selects
    const selP = document.getElementById('selPharmacie');
    const selA = document.getElementById('selAgent');
    const selT = document.getElementById('selTournee');
    selT.value = '';
    selP.innerHTML = '<option value="">— Choisir une pharmacie —</option>';
    selP.disabled  = true;
    selA.innerHTML = '<option value="">— Choisir un agent —</option>';
    selA.disabled  = true;
    document.getElementById('startGameBtn').disabled = true;

    // Recharger les tournées
    this.init();
  }
};

// ── Bridges HTML onchange/onclick ─────────────────────────────
function onTourneeChange()   { GameEngine.onTourneeChange(); }
function onPharmacieChange() { GameEngine.onPharmacieChange(); }
function onAgentChange()     { GameEngine._checkAgentStatus(); }
function startGame()         { GameEngine.startGame(); }
function resetGame()         { GameEngine.resetGame(); }
