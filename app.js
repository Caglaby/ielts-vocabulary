// firstapp · IELTS Academic Band 8+ Kelime Uygulaması
(() => {
  'use strict';

  const STORAGE_KEY = 'firstapp_ielts_state_v2';

  const DEFAULT_STATE = {
    theme: 'dark',
    langMode: 'en-tr', // 'en-tr' | 'en-only'
    accent: 'en-GB',   // 'en-GB' | 'en-US'
    rate: 1,
    voiceByAccent: { 'en-GB': '', 'en-US': '' },
    currentSetId: FIRSTAPP_SETS[0].id,
    currentWordId: FIRSTAPP_WORDS[0].id,
    learnedIds: [],
    reviewIds: [],
    savedIds: [],
    studiedToday: 0,
    lastStudyDate: new Date().toISOString().slice(0, 10)
  };

  let state = loadState();
  let isFlipped = false;
  let trRevealedInEnOnly = false;
  let activeView = 'cards';
  let activeAudioBtn = null;
  let toastTimer = null;

  // Helpers
  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return { ...DEFAULT_STATE, voiceByAccent: { ...DEFAULT_STATE.voiceByAccent } };
      const parsed = JSON.parse(raw);
      const today = new Date().toISOString().slice(0, 10);
      return {
        ...DEFAULT_STATE,
        ...parsed,
        rate: normalizeRate(parsed.rate),
        voiceByAccent: {
          'en-GB': '',
          'en-US': '',
          ...(parsed.voiceByAccent || {})
        },
        studiedToday: parsed.lastStudyDate === today ? (parsed.studiedToday || 0) : 0,
        lastStudyDate: today
      };
    } catch {
      return { ...DEFAULT_STATE, voiceByAccent: { ...DEFAULT_STATE.voiceByAccent } };
    }
  }

  function saveState() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {
      // Storage unavailable
    }
  }

  function getSetWords(setId) {
    return FIRSTAPP_WORDS.filter(w => w.setId === setId);
  }

  function getCurrentSet() {
    return FIRSTAPP_SETS.find(s => s.id === state.currentSetId) || FIRSTAPP_SETS[0];
  }

  function getCurrentWord() {
    return FIRSTAPP_WORDS.find(w => w.id === state.currentWordId) || getSetWords(getCurrentSet().id)[0] || FIRSTAPP_WORDS[0];
  }

  function formatHighlighted(sentence, target) {
    if (!target) return escapeHtml(sentence);
    const start = sentence.toLowerCase().indexOf(target.toLowerCase());
    if (start === -1) return escapeHtml(sentence);
    const end = start + target.length;
    return (
      escapeHtml(sentence.slice(0, start)) +
      '<mark class="highlight-word">' + escapeHtml(sentence.slice(start, end)) + '</mark>' +
      escapeHtml(sentence.slice(end))
    );
  }

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function pad2(n) {
    return String(n).padStart(2, '0');
  }

  function showToast(msg) {
    const el = document.getElementById('toast');
    if (!el) return;
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('show'), 2200);
  }

  // =========================================================================
  // Theme & Icon Sync (exact Figma SVG assets per theme)
  // =========================================================================
  function applyTheme(theme) {
    state.theme = theme;
    document.documentElement.setAttribute('data-theme', theme);
    const folder = theme === 'dark' ? 'dark' : 'light';

    document.querySelectorAll('img[data-icon]').forEach(img => {
      const name = img.getAttribute('data-icon');
      img.src = `assets/${folder}/${name}.svg`;
    });

    const themeIcon = document.getElementById('themeToggleIcon');
    const themeLabel = document.getElementById('themeToggleLabel');
    if (themeIcon) {
      themeIcon.src = theme === 'dark' ? 'assets/dark/sun.svg' : 'assets/light/moon.svg';
    }
    if (themeLabel) {
      themeLabel.textContent = theme === 'dark' ? 'Açık tema' : 'Koyu tema';
    }
    saveState();
  }

  // =========================================================================
  // Speech Synthesis (Web Speech API)
  // =========================================================================
  let speechSession = 0;
  let speechUtterances = [];
  let speechKeepAliveTimer = null;

  function clearPlayingState() {
    if (activeAudioBtn) {
      activeAudioBtn.classList.remove('is-playing');
      activeAudioBtn = null;
    }
  }

  function normalizeLang(lang) {
    return String(lang || '').replace('_', '-').toLowerCase();
  }

  function normalizeRate(value) {
    const n = Number(value);
    if (n === 0.85) return 0.85;
    if (n === 1) return 1;
    return n < 0.9 ? 0.85 : 1;
  }

  function stopSpeech() {
    speechSession += 1;
    speechUtterances = [];
    if (speechKeepAliveTimer) {
      clearInterval(speechKeepAliveTimer);
      speechKeepAliveTimer = null;
    }
    if ('speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // ignore
      }
    }
    clearPlayingState();
  }

  function voiceQualityScore(voice) {
    const meta = `${voice.name || ''} ${voice.voiceURI || ''}`.toLowerCase();
    let score = 0;
    if (meta.includes('premium')) score += 120;
    if (meta.includes('enhanced')) score += 100;
    if (meta.includes('natural') || meta.includes('neural')) score += 90;
    if (meta.includes('siri')) score += 80;
    if (meta.includes('google')) score += 70;
    if (meta.includes('compact')) score -= 40;
    if (meta.includes('eloquence') || meta.includes('espeak')) score -= 60;
    if (voice.default) score += 5;
    if (voice.localService) score += 2;
    return score;
  }

  function getVoicesForAccent(accent) {
    if (!('speechSynthesis' in window)) return [];
    const all = window.speechSynthesis.getVoices() || [];
    const target = normalizeLang(accent);
    let matches = all.filter(v => normalizeLang(v.lang).startsWith(target));
    if (!matches.length) matches = all.filter(v => normalizeLang(v.lang).startsWith('en'));
    return matches.sort(
      (a, b) => voiceQualityScore(b) - voiceQualityScore(a) || String(a.name).localeCompare(String(b.name))
    );
  }

  function pickVoiceForAccent(accent) {
    const matches = getVoicesForAccent(accent);
    const saved = (state.voiceByAccent && state.voiceByAccent[accent]) || '';
    if (saved) {
      const exact = matches.find(v => (v.voiceURI || v.name) === saved || v.name === saved);
      if (exact) return exact;
    }
    return matches[0] || null;
  }

  function syncVoiceSelect(force) {
    const select = document.getElementById('voiceSelect');
    if (!select) return;
    if (!('speechSynthesis' in window)) {
      select.innerHTML = '<option value="">Desteklenmiyor</option>';
      select.disabled = true;
      return;
    }
    const voices = getVoicesForAccent(state.accent);
    const selected = pickVoiceForAccent(state.accent);
    const signature = state.accent + '|' + voices.map(v => v.voiceURI || v.name).join('|');
    if (force || select.dataset.signature !== signature) {
      select.dataset.signature = signature;
      if (!voices.length) {
        select.innerHTML = '<option value="">Ses bulunamadı</option>';
      } else {
        select.innerHTML = voices.map(v => {
          const value = v.voiceURI || v.name;
          return `<option value="${escapeHtml(value)}">${escapeHtml(v.name)}</option>`;
        }).join('');
      }
    }
    if (selected) select.value = selected.voiceURI || selected.name;
    select.disabled = voices.length === 0;
  }

  function refreshVoices() {
    if (!('speechSynthesis' in window)) return;
    window.speechSynthesis.getVoices();
    syncVoiceSelect(true);
  }

  function splitTextForSpeech(text, maxLen = 140) {
    const clean = String(text || '').replace(/\s+/g, ' ').trim();
    if (!clean) return [];
    if (clean.length <= maxLen) return [clean];

    const pushWrapped = (piece, out) => {
      piece = piece.trim();
      if (!piece) return;
      if (piece.length <= maxLen) {
        out.push(piece);
        return;
      }
      const clauses = piece.match(/[^,;:]+[,;:]*/g) || [piece];
      let current = '';
      const flush = () => {
        if (current.trim()) out.push(current.trim());
        current = '';
      };
      clauses.forEach(rawClause => {
        const clause = rawClause.trim();
        if (!clause) return;
        if ((current + ' ' + clause).trim().length <= maxLen) {
          current = (current + ' ' + clause).trim();
          return;
        }
        flush();
        if (clause.length <= maxLen) {
          current = clause;
          return;
        }
        const words = clause.split(' ');
        let line = '';
        words.forEach(word => {
          if ((line + ' ' + word).trim().length <= maxLen) {
            line = (line + ' ' + word).trim();
          } else {
            if (line) out.push(line);
            line = word;
          }
        });
        if (line) current = line;
      });
      flush();
    };

    const sentences = clean.match(/[^.!?]+[.!?]+["'”’)]*|[^.!?]+$/g) || [clean];
    const chunks = [];
    sentences.forEach(sentence => pushWrapped(sentence, chunks));
    return chunks.filter(Boolean);
  }

  function speakText(text, btnEl) {
    if (!('speechSynthesis' in window)) {
      showToast('Tarayıcınız sesli okuma özelliğini desteklemiyor.');
      return;
    }

    stopSpeech();
    const chunks = splitTextForSpeech(text);
    if (!chunks.length) return;

    const session = speechSession;
    const voice = pickVoiceForAccent(state.accent);
    const rate = normalizeRate(state.rate);
    const utterances = [];
    speechUtterances = utterances;
    let idx = 0;

    if (btnEl) {
      activeAudioBtn = btnEl;
      btnEl.classList.add('is-playing');
    }

    const finish = () => {
      if (session !== speechSession) return;
      if (speechKeepAliveTimer) {
        clearInterval(speechKeepAliveTimer);
        speechKeepAliveTimer = null;
      }
      clearPlayingState();
    };

    speechKeepAliveTimer = setInterval(() => {
      if (session !== speechSession) return;
      if (window.speechSynthesis.paused && window.speechSynthesis.speaking) {
        window.speechSynthesis.resume();
      }
    }, 4000);

    const playNext = () => {
      if (session !== speechSession) return;
      if (idx >= chunks.length) {
        finish();
        return;
      }
      const utter = new SpeechSynthesisUtterance(chunks[idx++]);
      utterances.push(utter);
      utter.lang = state.accent;
      utter.rate = rate;
      utter.volume = 1;
      utter.pitch = 1;
      if (voice) utter.voice = voice;

      let advanced = false;
      const advance = () => {
        if (advanced) return;
        advanced = true;
        if (session !== speechSession) return;
        setTimeout(playNext, 70);
      };

      utter.onend = advance;
      utter.onerror = ev => {
        if (session !== speechSession) return;
        if (ev && (ev.error === 'canceled' || ev.error === 'interrupted')) {
          advance();
          return;
        }
        finish();
        showToast('Ses oynatılamadı. Farklı bir ses seçmeyi deneyebilirsin.');
      };

      window.speechSynthesis.speak(utter);
      if (window.speechSynthesis.paused) window.speechSynthesis.resume();
    };

    // Chrome bazen cancel() hemen ardından gelen ilk speak() çağrısını yutar.
    setTimeout(() => {
      if (session !== speechSession) return;
      playNext();
    }, 50);
  }

  // Warm up voices list on browsers that load lazily
  function warmUpVoices() {
    refreshVoices();
    [250, 800, 1800].forEach(ms => setTimeout(() => {
      if ('speechSynthesis' in window) refreshVoices();
    }, ms));
  }

  if ('speechSynthesis' in window) {
    window.speechSynthesis.onvoiceschanged = refreshVoices;
    warmUpVoices();
  }

  // =========================================================================
  // View Navigation
  // =========================================================================
  const VIEW_LABELS = {
    cards: 'Kelime kartları',
    sets: 'Kelime setleri',
    saved: 'Kaydedilenler',
    progress: 'İlerleme'
  };

  function switchView(viewName) {
    activeView = viewName;
    if (viewName !== 'cards') stopSpeech();
    document.querySelectorAll('.view').forEach(v => v.classList.toggle('active', v.id === `view-${viewName}`));
    document.querySelectorAll('.nav-item, .bottom-nav-item').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.view === viewName);
    });
    const bc = document.getElementById('breadcrumbCurrent');
    if (bc) bc.textContent = VIEW_LABELS[viewName] || 'Kelime kartları';

    if (viewName === 'sets') renderSetsView();
    if (viewName === 'saved') renderSavedView();
    if (viewName === 'progress') renderProgressView();
    if (viewName === 'cards') renderFlashcard();

    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  // =========================================================================
  // Render Flashcard (Front + Back)
  // =========================================================================
  function renderFlashcard() {
    const set = getCurrentSet();
    const setWords = getSetWords(set.id);
    let word = getCurrentWord();
    if (word.setId !== set.id) {
      word = setWords[0];
      state.currentWordId = word.id;
    }

    const idx = setWords.findIndex(w => w.id === word.id);
    const total = setWords.length;

    // Progress header
    document.getElementById('currentSetTitle').textContent = set.title;
    document.getElementById('cardCounter').textContent = `${pad2(idx + 1)} / ${pad2(total)}`;
    document.getElementById('setProgressFill').style.width = `${Math.round(((idx + 1) / total) * 100)}%`;

    // Bookmark state
    const isSaved = state.savedIds.includes(word.id);
    const saveBtn = document.getElementById('saveCardBtn');
    saveBtn.classList.toggle('is-saved', isSaved);
    saveBtn.setAttribute('aria-pressed', String(isSaved));
    saveBtn.title = isSaved ? 'Kaydedilenlerden çıkar' : 'Kaydedilenlere ekle';

    // Front Face
    document.getElementById('frontPos').textContent = word.cefr ? `${word.pos}  •  ${word.cefr}` : word.pos;
    document.getElementById('frontWord').textContent = word.word;

    // Turkish Explanation + English Definition (respects EN / TR vs EN-only mode)
    const showTr = state.langMode === 'en-tr' || trRevealedInEnOnly;
    document.getElementById('frontTrBlock').hidden = !showTr;
    document.getElementById('revealTrBtn').hidden = showTr;
    document.getElementById('frontTrMeaning').textContent = word.trMeaning;
    document.getElementById('frontTrDesc').textContent = word.trExplanation;
    const enDefWrap = document.getElementById('frontEnDefWrap');
    const enDefEl = document.getElementById('frontEnDef');
    if (enDefWrap) enDefWrap.hidden = !word.enDefinition;
    if (enDefEl) enDefEl.textContent = word.enDefinition || '';

    // Example English Sentence + Turkish translation on Front
    const frontExample = document.getElementById('frontExample');
    const hasExample = Boolean(word.example && word.example.en);
    if (frontExample) frontExample.hidden = !hasExample;
    if (hasExample) {
      document.getElementById('frontExampleEn').innerHTML = formatHighlighted(word.example.en, word.example.highlight || word.word);
      const frontExTr = document.getElementById('frontExampleTr');
      frontExTr.textContent = word.example.tr || '';
      frontExTr.hidden = !showTr || !word.example.tr;
    }

    // Back Face
    document.getElementById('backBandTag').textContent = `BAND ${word.band}`;
    document.getElementById('backMiniWord').textContent = word.word;

    // Usage
    const usageNoteEl = document.getElementById('backUsageNote');
    const usageNote = word.usageNote || '';
    usageNoteEl.textContent = usageNote;
    usageNoteEl.hidden = !usageNote;
    const usageExamplesEl = document.getElementById('backUsageExamples');
    const usageExamples = Array.isArray(word.usageExamples) ? word.usageExamples.filter(Boolean) : [];
    if (usageExamples.length) {
      usageExamplesEl.innerHTML =
        '<span class="usage-examples-label">Ör.:</span> <em>' +
        usageExamples.map(escapeHtml).join(' / ') +
        '</em>';
    } else {
      usageExamplesEl.innerHTML = '';
    }
    usageExamplesEl.hidden = usageExamples.length === 0;
    const usagePanel = document.getElementById('backUsagePanel');
    if (usagePanel) usagePanel.hidden = !usageNote && usageExamples.length === 0;

    // Synonyms
    const synList = document.getElementById('backSynonyms');
    const synonyms = Array.isArray(word.synonyms) ? word.synonyms.filter(s => s && s.word) : [];
    synList.innerHTML = synonyms
      .map(s => `
        <li class="synonym-item">
          <span class="synonym-word">${escapeHtml(s.word)}</span>
          <span class="synonym-sep">:</span>
          <span class="synonym-tr">${escapeHtml(s.tr || '')}</span>
        </li>
      `)
      .join('');
    const synPanel = document.getElementById('backSynonymsPanel');
    if (synPanel) synPanel.hidden = synonyms.length === 0;

    // Caution / Nuance
    const cautionEl = document.getElementById('backCaution');
    const caution = word.caution || '';
    cautionEl.textContent = caution;
    cautionEl.hidden = !caution;
    const cautionPanel = document.getElementById('backCautionPanel');
    if (cautionPanel) cautionPanel.hidden = !caution;

    // IELTS Why / How / Example
    const ieltsPanel = document.getElementById('backIeltsPanel');
    const hasIelts = Boolean(word.ieltsWhy) || Boolean(word.ieltsHow) || Boolean(word.ieltsExample);
    if (ieltsPanel) ieltsPanel.hidden = !hasIelts;
    const ieltsWhyEl = document.getElementById('backIeltsWhy');
    ieltsWhyEl.textContent = word.ieltsWhy || '';
    ieltsWhyEl.hidden = !word.ieltsWhy;
    const ieltsHowEl = document.getElementById('backIeltsHow');
    ieltsHowEl.textContent = word.ieltsHow || '';
    ieltsHowEl.hidden = !word.ieltsHow;
    const ieltsExampleEl = document.getElementById('backIeltsExample');
    const ieltsExample = word.ieltsExample || '';
    ieltsExampleEl.textContent = ieltsExample ? `“${ieltsExample}”` : '';
    ieltsExampleEl.hidden = !ieltsExample;

    // Update recall button styling for current card
    const knowBtn = document.getElementById('knowBtn');
    const reviewBtn = document.getElementById('reviewBtn');
    knowBtn.querySelector('span').textContent = state.learnedIds.includes(word.id) ? 'Öğrenildi ✓' : 'Hatırladım';
    reviewBtn.querySelector('span').textContent = state.reviewIds.includes(word.id) ? 'Tekrarda' : 'Tekrar et';

    updateGlobalCounters();
    syncAudioPrefButtons();
  }

  function updateGlobalCounters() {
    const learnedCount = state.learnedIds.length;
    const totalCount = FIRSTAPP_WORDS.length;
    const pct = Math.round((learnedCount / totalCount) * 100);

    const savedCount = document.getElementById('savedNavCount');
    if (savedCount) savedCount.textContent = String(state.savedIds.length);

    const fill = document.getElementById('sidebarGoalFill');
    const text = document.getElementById('sidebarGoalText');
    if (fill) fill.style.width = `${pct}%`;
    if (text) text.textContent = `${learnedCount} / ${totalCount} kelime tamamlandı`;
  }

  function syncAudioPrefButtons() {
    document.querySelectorAll('[data-accent]').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.accent === state.accent);
    });
    document.querySelectorAll('[data-rate]').forEach(btn => {
      btn.classList.toggle('active', Number(btn.dataset.rate) === Number(state.rate));
    });
    const langLabel = document.getElementById('langModeLabel');
    if (langLabel) langLabel.textContent = state.langMode === 'en-tr' ? 'EN / TR' : 'Sadece EN';
    syncVoiceSelect(false);
  }

  function setFlipped(next) {
    isFlipped = next;
    const front = document.getElementById('cardFront');
    const back = document.getElementById('cardBack');
    if (front) front.hidden = isFlipped;
    if (back) back.hidden = !isFlipped;
  }

  function selectWord(wordId) {
    const word = FIRSTAPP_WORDS.find(w => w.id === wordId);
    if (!word) return;
    stopSpeech();
    state.currentSetId = word.setId;
    state.currentWordId = word.id;
    trRevealedInEnOnly = false;
    setFlipped(false);
    saveState();
    renderFlashcard();
  }

  function stepCard(delta) {
    const setWords = getSetWords(state.currentSetId);
    const idx = setWords.findIndex(w => w.id === state.currentWordId);
    const nextIdx = (idx + delta + setWords.length) % setWords.length;
    selectWord(setWords[nextIdx].id);
  }

  function markCard(type) {
    const word = getCurrentWord();
    state.studiedToday += 1;
    state.lastStudyDate = new Date().toISOString().slice(0, 10);

    if (type === 'learned') {
      if (!state.learnedIds.includes(word.id)) state.learnedIds.push(word.id);
      state.reviewIds = state.reviewIds.filter(id => id !== word.id);
      showToast(`«${word.word}» öğrenildi olarak işaretlendi`);
    } else {
      if (!state.reviewIds.includes(word.id)) state.reviewIds.push(word.id);
      state.learnedIds = state.learnedIds.filter(id => id !== word.id);
      showToast(`«${word.word}» tekrar listesine eklendi`);
    }

    saveState();
    setTimeout(() => stepCard(1), 180);
  }

  // =========================================================================
  // Render SETS View
  // =========================================================================
  function renderSetsView() {
    const grid = document.getElementById('setsGrid');
    grid.innerHTML = FIRSTAPP_SETS.map(set => {
      const words = getSetWords(set.id);
      const learned = words.filter(w => state.learnedIds.includes(w.id)).length;
      const pct = Math.round((learned / words.length) * 100);
      return `
        <button type="button" class="set-card" data-set-id="${set.id}">
          <div class="set-card-body">
            <div class="set-card-head">
              <h2 class="set-card-title">${escapeHtml(set.title)}</h2>
              <span class="set-card-band-inline">${escapeHtml(set.bandTarget)}</span>
            </div>
            <p class="set-card-desc">${escapeHtml(set.description || '')}</p>
            <div class="set-card-footer">
              <div class="set-card-meta">
                <span>${words.length} kelime</span>
                <span>${learned} / ${words.length} öğrenildi</span>
              </div>
              <div class="progress-track">
                <div class="progress-fill" style="width: ${pct}%"></div>
              </div>
            </div>
          </div>
        </button>
      `;
    }).join('');

    grid.querySelectorAll('.set-card').forEach(btn => {
      btn.addEventListener('click', () => {
        const setId = btn.dataset.setId;
        const words = getSetWords(setId);
        state.currentSetId = setId;
        state.currentWordId = words[0].id;
        trRevealedInEnOnly = false;
        setFlipped(false);
        saveState();
        switchView('cards');
      });
    });
  }

  // =========================================================================
  // Render SAVED View
  // =========================================================================
  function renderSavedView() {
    const container = document.getElementById('savedListContainer');
    const savedWords = FIRSTAPP_WORDS.filter(w => state.savedIds.includes(w.id));

    if (!savedWords.length) {
      container.innerHTML = `
        <div class="empty-state">
          <h3>Henüz kaydedilmiş kelime yok</h3>
          <p>Kelime kartının sağ üst köşesindeki yer imi simgesine dokunarak önemli kelimeleri burada toplayabilirsin.</p>
          <button type="button" class="action-btn primary" style="flex:0 0 auto; margin-top:6px" id="goToCardsEmpty">Kartlara dön</button>
        </div>
      `;
      document.getElementById('goToCardsEmpty').addEventListener('click', () => switchView('cards'));
      return;
    }

    const folder = state.theme === 'dark' ? 'dark' : 'light';
    container.innerHTML = `<div class="saved-grid">${savedWords.map(w => `
      <div class="saved-card">
        <div class="saved-card-head">
          <div>
            <h3 class="saved-word">${escapeHtml(w.word)}</h3>
            <span class="saved-ipa">${escapeHtml(w.pos)}${w.cefr ? ` • ${escapeHtml(w.cefr)}` : ''}</span>
          </div>
          <button type="button" class="audio-square-btn" data-speak-saved="${escapeHtml(w.word)}" title="Dinle" aria-label="Dinle">
            <img data-icon="volume-sm" src="assets/${folder}/volume-sm.svg" width="16" height="16" alt="" />
          </button>
        </div>
        <div class="saved-tr">${escapeHtml(w.trMeaning)}</div>
        <p class="example-en sm">${formatHighlighted(w.example.en, w.example.highlight)}</p>
        <div class="saved-actions">
          <button type="button" class="action-btn secondary" data-open-word="${w.id}">Kartı aç</button>
          <button type="button" class="action-btn secondary" data-unsave-word="${w.id}" style="flex:0 0 auto">Çıkar</button>
        </div>
      </div>
    `).join('')}</div>`;

    container.querySelectorAll('[data-speak-saved]').forEach(btn => {
      btn.addEventListener('click', () => speakText(btn.dataset.speakSaved, btn));
    });
    container.querySelectorAll('[data-open-word]').forEach(btn => {
      btn.addEventListener('click', () => {
        selectWord(btn.dataset.openWord);
        switchView('cards');
      });
    });
    container.querySelectorAll('[data-unsave-word]').forEach(btn => {
      btn.addEventListener('click', () => {
        state.savedIds = state.savedIds.filter(id => id !== btn.dataset.unsaveWord);
        saveState();
        updateGlobalCounters();
        renderSavedView();
        showToast('Kelime kaydedilenlerden çıkarıldı');
      });
    });
  }

  // =========================================================================
  // Render PROGRESS View
  // =========================================================================
  function renderProgressView() {
    const total = FIRSTAPP_WORDS.length;
    const learned = state.learnedIds.length;
    const review = state.reviewIds.length;
    const pct = Math.round((learned / total) * 100);

    document.getElementById('statsGrid').innerHTML = `
      <div class="stat-card">
        <span class="stat-label">ÖĞRENİLEN KELİME</span>
        <span class="stat-value">${learned}</span>
        <span class="stat-sub">Toplam ${total} kelime içinden</span>
      </div>
      <div class="stat-card">
        <span class="stat-label">TEKRAR LİSTESİ</span>
        <span class="stat-value">${review}</span>
        <span class="stat-sub">Pekiştirilmesi gerekenler</span>
      </div>
      <div class="stat-card">
        <span class="stat-label">TAMAMLANMA ORANI</span>
        <span class="stat-value">%${pct}</span>
        <span class="stat-sub">Band 8.0+ hedefi</span>
      </div>
      <div class="stat-card">
        <span class="stat-label">BUGÜNKÜ ÇALIŞMA</span>
        <span class="stat-value">${state.studiedToday}</span>
        <span class="stat-sub">Değerlendirilen kart</span>
      </div>
    `;

    document.getElementById('progressSetsPanel').innerHTML = `
      <h3 style="margin:0; font-size:15px;">Set bazında ilerleme</h3>
      ${FIRSTAPP_SETS.map(set => {
        const words = getSetWords(set.id);
        const setLearned = words.filter(w => state.learnedIds.includes(w.id)).length;
        const setPct = Math.round((setLearned / words.length) * 100);
        return `
          <div class="progress-set-row">
            <div class="progress-set-top">
              <span>${escapeHtml(set.title)}</span>
              <span style="color:var(--accent)">${setLearned} / ${words.length} (%${setPct})</span>
            </div>
            <div class="progress-track">
              <div class="progress-fill" style="width:${setPct}%"></div>
            </div>
          </div>
        `;
      }).join('')}
    `;
  }

  // =========================================================================
  // Set Picker Modal
  // =========================================================================
  function openSetPicker() {
    const modal = document.getElementById('setPickerModal');
    const list = document.getElementById('pickerList');
    list.innerHTML = FIRSTAPP_SETS.map(set => {
      const words = getSetWords(set.id);
      const learned = words.filter(w => state.learnedIds.includes(w.id)).length;
      return `
        <button type="button" class="picker-item ${set.id === state.currentSetId ? 'active' : ''}" data-pick-set="${set.id}">
          <div>
            <div class="picker-item-title">${escapeHtml(set.title)}</div>
            <div class="picker-item-meta">${escapeHtml(set.bandTarget)} · ${learned}/${words.length} öğrenildi</div>
          </div>
          <span style="color:var(--accent); font-weight:700">${words.length}</span>
        </button>
      `;
    }).join('');
    list.querySelectorAll('[data-pick-set]').forEach(btn => {
      btn.addEventListener('click', () => {
        const words = getSetWords(btn.dataset.pickSet);
        state.currentSetId = btn.dataset.pickSet;
        state.currentWordId = words[0].id;
        trRevealedInEnOnly = false;
        setFlipped(false);
        saveState();
        renderFlashcard();
        modal.hidden = true;
      });
    });
    modal.hidden = false;
  }

  // =========================================================================
  // Event Binding
  // =========================================================================
  function bindEvents() {
    // Theme toggle
    document.getElementById('themeToggleBtn').addEventListener('click', () => {
      applyTheme(state.theme === 'dark' ? 'light' : 'dark');
    });

    // Language mode toggle
    document.getElementById('langModeBtn').addEventListener('click', () => {
      state.langMode = state.langMode === 'en-tr' ? 'en-only' : 'en-tr';
      trRevealedInEnOnly = false;
      saveState();
      renderFlashcard();
      showToast(state.langMode === 'en-tr' ? 'EN / TR çift dilli mod aktif' : 'Sadece EN hatırlama modu aktif');
    });

    // Reveal Turkish in EN-only mode
    document.getElementById('revealTrBtn').addEventListener('click', () => {
      trRevealedInEnOnly = true;
      renderFlashcard();
    });

    // Sidebar / Bottom nav
    document.querySelectorAll('.nav-item, .bottom-nav-item').forEach(btn => {
      btn.addEventListener('click', () => switchView(btn.dataset.view));
    });

    // Brand click -> cards
    ['brandHome', 'mobileBrandHome'].forEach(id => {
      const el = document.getElementById(id);
      if (el) el.addEventListener('click', () => switchView('cards'));
    });

    // Flip buttons
    document.getElementById('flipToBackBtn').addEventListener('click', () => setFlipped(true));
    document.getElementById('flipToFrontBtn').addEventListener('click', () => setFlipped(false));

    // Audio buttons
    document.getElementById('speakWordBtn').addEventListener('click', e => {
      speakText(getCurrentWord().word, e.currentTarget);
    });
    document.getElementById('speakWordBackBtn').addEventListener('click', e => {
      speakText(getCurrentWord().word, e.currentTarget);
    });
    document.getElementById('speakExampleBtn').addEventListener('click', e => {
      speakText(getCurrentWord().example.en, e.currentTarget);
    });

    // Save / Bookmark
    document.getElementById('saveCardBtn').addEventListener('click', () => {
      const word = getCurrentWord();
      if (state.savedIds.includes(word.id)) {
        state.savedIds = state.savedIds.filter(id => id !== word.id);
        showToast(`«${word.word}» kaydedilenlerden çıkarıldı`);
      } else {
        state.savedIds.push(word.id);
        showToast(`«${word.word}» kaydedildi`);
      }
      saveState();
      renderFlashcard();
    });

    // Recall & Navigation buttons
    document.getElementById('knowBtn').addEventListener('click', () => markCard('learned'));
    document.getElementById('reviewBtn').addEventListener('click', () => markCard('review'));
    document.getElementById('prevCardBtn').addEventListener('click', () => stepCard(-1));
    document.getElementById('nextCardBtn').addEventListener('click', () => stepCard(1));

    // Audio Accent, Voice & Rate preferences
    document.querySelectorAll('[data-accent]').forEach(btn => {
      btn.addEventListener('click', () => {
        if (state.accent !== btn.dataset.accent) stopSpeech();
        state.accent = btn.dataset.accent;
        saveState();
        syncAudioPrefButtons();
        showToast(state.accent === 'en-GB' ? 'İngiliz (UK) aksanı seçildi' : 'Amerikan (US) aksanı seçildi');
      });
    });

    const voiceSelect = document.getElementById('voiceSelect');
    if (voiceSelect) {
      voiceSelect.addEventListener('change', () => {
        if (!state.voiceByAccent) state.voiceByAccent = {};
        state.voiceByAccent[state.accent] = voiceSelect.value;
        saveState();
        const chosen = getVoicesForAccent(state.accent).find(
          v => (v.voiceURI || v.name) === voiceSelect.value
        );
        if (chosen) showToast(`Ses seçildi: ${chosen.name}`);
      });
    }

    document.querySelectorAll('[data-rate]').forEach(btn => {
      btn.addEventListener('click', () => {
        state.rate = normalizeRate(btn.dataset.rate);
        saveState();
        syncAudioPrefButtons();
        showToast(state.rate < 0.9 ? 'Yavaş okuma hızı aktif' : 'Normal okuma hızı aktif');
      });
    });

    // Set Picker Modal
    document.getElementById('setSwitcherBtn').addEventListener('click', openSetPicker);
    document.getElementById('closePickerBtn').addEventListener('click', () => {
      document.getElementById('setPickerModal').hidden = true;
    });
    document.getElementById('setPickerModal').addEventListener('click', e => {
      if (e.target.id === 'setPickerModal') e.currentTarget.hidden = true;
    });

    // Reset progress
    document.getElementById('resetProgressBtn').addEventListener('click', () => {
      if (!confirm('Tüm öğrenme ve tekrar ilerlemeni sıfırlamak istiyor musun?')) return;
      state.learnedIds = [];
      state.reviewIds = [];
      state.studiedToday = 0;
      saveState();
      renderProgressView();
      updateGlobalCounters();
      showToast('İlerleme sıfırlandı');
    });

    // Keyboard shortcuts (Escape & Left/Right arrows only — card flips only via bottom button)
    document.addEventListener('keydown', e => {
      if (e.key === 'Escape') {
        document.getElementById('setPickerModal').hidden = true;
        return;
      }
      if (activeView !== 'cards') return;
      if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') return;

      if (e.key === 'ArrowRight') {
        stepCard(1);
      } else if (e.key === 'ArrowLeft') {
        stepCard(-1);
      }
    });
  }

  // Boot
  applyTheme(state.theme);
  bindEvents();
  renderFlashcard();
})();
