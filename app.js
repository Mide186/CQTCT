(() => {
  'use strict';

  const QUESTIONS = window.CQTCT_QUESTIONS || [];
  const LESSONS = window.CQTCT_LESSONS || [];
  const LESSON_MAP = Object.fromEntries(LESSONS.map(l => [l.id, l]));
  const BKU_SECTIONS = window.BKU_CK15_SECTIONS || [];
  const BKU_QUESTIONS = window.BKU_CK15_QUESTIONS || [];
  const BKU_SECTION_MAP = Object.fromEntries(BKU_SECTIONS.map(s => [s.id, s]));
  const BKU_SECTION_TO_CHAPTER = {
    p1_casting: 'ch2',
    p1_glass_plastic: 'ch2',
    p1_pm_ceramic: 'ch8',
    p1_deform: 'ch3',
    p1_machining: 'ch5',
    p1_heat_surface: 'ch8',
    p1_welding: 'ch9',
    p2_cutting: 'ch5',
    p2_lathe_shaper: 'ch5',
    p2_milling: 'ch5',
    p2_grinding_edm: 'ch6',
    p2_metrology_welding: 'ch9',
    p2_forming_casting: 'ch3'
  };
  const LETTERS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];

  // Official proportional matrices from the 2 sample exams in the folder
  const MATRIX_SAMPLE_65 = { ch1: 3, ch2: 18, ch3: 13, ch4: 2, ch5: 19, ch6: 2, ch7: 2, ch8: 2, ch9: 4 }; // 65 câu (HK1 23-24 Mã đề 8964)
  const MATRIX_SAMPLE_50 = { ch2: 11, ch3: 6, ch5: 26, ch6: 5, ch7: 2 }; // 50 câu (HK202 cqtct-de-on)

  // Persistent state in localStorage
  const STORE_KEY = 'cqtct_exam_hub_v1';
  const defaultStore = {
    theme: 'light',
    attempts: {},     // qid -> { selected: [idx], correct: bool }
    bookmarks: {},    // qid -> true
    examHistory: []   // [{ date, title, score10, correct, total, durationSec }]
  };

  let store = loadStore();
  function loadStore() {
    try {
      const raw = localStorage.getItem(STORE_KEY);
      if (!raw) return structuredClone(defaultStore);
      return { ...structuredClone(defaultStore), ...JSON.parse(raw) };
    } catch {
      return structuredClone(defaultStore);
    }
  }
  function saveStore() {
    try { localStorage.setItem(STORE_KEY, JSON.stringify(store)); } catch {}
  }

  // App runtime state
  const state = {
    view: 'dashboard',
    bank: {
      chapter: 'all',
      source: 'all',
      status: 'all',
      search: '',
      revealAll: false,
      page: 1,
      pageSize: 20,
      multiDraft: {} // qid -> Set of selected indices before confirming
    },
    bku: {
      section: 'all',
      type: 'all',
      status: 'all',
      search: '',
      revealAll: false,
      page: 1,
      pageSize: 20,
      multiDraft: {}, // qid -> Set of selected indices
      qaRevealed: {}  // qid -> true (for Flashcard Q&A items)
    },
    study: {
      chapter: 'ch1',
      miniState: {} // qid -> { selected, checked }
    },
    exam: {
      preset: 'sample65',
      customChapters: new Set(LESSONS.map(l => l.id)),
      active: null,   // active exam object
      timerId: null,
      reviewFilter: 'all'
    }
  };

  // Helpers
  const $ = sel => document.querySelector(sel);
  const $$ = sel => Array.from(document.querySelectorAll(sel));
  function esc(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }
  function shuffle(arr) {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }
  function arraysEqual(a, b) {
    if (!a || !b || a.length !== b.length) return false;
    const sa = [...a].sort((x, y) => x - y);
    const sb = [...b].sort((x, y) => x - y);
    return sa.every((v, i) => v === sb[i]);
  }
  function fmtTime(sec) {
    const s = Math.max(0, Math.floor(sec));
    const m = Math.floor(s / 60);
    const r = s % 60;
    return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
  }
  function getChapterCounts() {
    const cnt = {};
    LESSONS.forEach(l => cnt[l.id] = 0);
    QUESTIONS.forEach(q => { cnt[q.chapter] = (cnt[q.chapter] || 0) + 1; });
    return cnt;
  }
  function getSourceCounts() {
    const cnt = {};
    QUESTIONS.forEach(q => { cnt[q.source] = (cnt[q.source] || 0) + 1; });
    return Object.entries(cnt).sort((a, b) => b[1] - a[1]);
  }

  // Theme
  function applyTheme(t) {
    document.documentElement.setAttribute('data-theme', t);
    $('#themeIcon').textContent = t === 'dark' ? '☀️' : '🌙';
    store.theme = t;
    saveStore();
  }

  // Navigation
  function navigate(viewName) {
    // Warn if leaving an active exam? Keep exam running in background timer, allow returning seamlessly!
    state.view = viewName;
    $$('.view').forEach(v => v.classList.toggle('active', v.id === `view-${viewName}`));
    $$('.nav-btn').forEach(b => b.classList.toggle('active', b.dataset.nav === viewName));
    window.scrollTo({ top: 0, behavior: 'instant' });
    if (viewName === 'dashboard') renderDashboard();
    if (viewName === 'bank') renderBank();
    if (viewName === 'bku') renderBku();
    if (viewName === 'study') renderStudy();
    if (viewName === 'exam') renderExamView();
  }

  // =========================================================================
  // VIEW 1: DASHBOARD
  // =========================================================================
  function renderDashboard() {
    const chCounts = getChapterCounts();
    const srcCounts = getSourceCounts();
    const attemptedIds = QUESTIONS.filter(q => store.attempts[q.id]).map(q => q.id);
    const correctCount = attemptedIds.filter(id => store.attempts[id].correct).length;
    const wrongCount = attemptedIds.length - correctCount;
    const bookmarkCount = QUESTIONS.filter(q => store.bookmarks[q.id]).length;

    $('#heroStats').innerHTML = `
      <div class="stat-tile">
        <div class="stat-num">${QUESTIONS.length.toLocaleString('vi-VN')}</div>
        <div class="stat-label">Tổng câu hỏi đã phân loại</div>
      </div>
      <div class="stat-tile">
        <div class="stat-num">${LESSONS.length} Chương</div>
        <div class="stat-label">Đầy đủ giáo trình CQTCT</div>
      </div>
      <div class="stat-tile">
        <div class="stat-num">65 / 50 câu</div>
        <div class="stat-label">Ma trận 2 đề thi cuối kỳ mẫu</div>
      </div>
      <div class="stat-tile">
        <div class="stat-num">70 phút</div>
        <div class="stat-label">Đếm ngược chuẩn phòng thi</div>
      </div>
    `;

    const acc = attemptedIds.length ? Math.round((correctCount / attemptedIds.length) * 100) : 0;
    $('#progressStrip').innerHTML = `
      <div class="pstrip-item">
        <div><div class="pstrip-lbl">Câu đã luyện</div><div class="pstrip-val">${attemptedIds.length} / ${QUESTIONS.length}</div></div>
        <span class="pill">${Math.round((attemptedIds.length / Math.max(1, QUESTIONS.length)) * 100)}%</span>
      </div>
      <div class="pstrip-item">
        <div><div class="pstrip-lbl">Tỷ lệ trả lời đúng</div><div class="pstrip-val" style="color:var(--success)">${acc}%</div></div>
        <span class="pill">${correctCount} đúng • ${wrongCount} sai</span>
      </div>
      <div class="pstrip-item">
        <div><div class="pstrip-lbl">Câu đã đánh dấu ⭐</div><div class="pstrip-val" style="color:var(--warning)">${bookmarkCount}</div></div>
        <button class="btn btn-xs btn-ghost" id="dashOpenBookmarks">Xem ngay</button>
      </div>
      <div class="pstrip-item">
        <div><div class="pstrip-lbl">Đề thi thử đã làm</div><div class="pstrip-val" style="color:var(--primary)">${store.examHistory.length}</div></div>
        <button class="btn btn-xs btn-primary" id="dashQuickExam">Thi ngay</button>
      </div>
    `;
    $('#dashOpenBookmarks')?.addEventListener('click', () => {
      state.bank.chapter = 'all';
      state.bank.status = 'bookmarked';
      state.bank.page = 1;
      navigate('bank');
    });
    $('#dashQuickExam')?.addEventListener('click', () => navigate('exam'));

    // Chapters grid
    $('#dashboardChapters').innerHTML = LESSONS.map(l => {
      const total = chCounts[l.id] || 0;
      const done = QUESTIONS.filter(q => q.chapter === l.id && store.attempts[q.id]).length;
      const pct = total ? Math.round((done / total) * 100) : 0;
      return `
        <div class="ch-card" style="--ch-accent:${l.accent}">
          <div class="ch-card-top">
            <span class="ch-code">${esc(l.code)} • ${esc(l.pages)}</span>
            <span class="pill">${total} câu</span>
          </div>
          <h3>${esc(l.title.replace(/^Chương \d+:\s*/, ''))}</h3>
          <p>${esc(l.summary)}</p>
          <div class="ch-progress-bar"><div class="ch-progress-fill" style="width:${pct}%"></div></div>
          <div class="ch-card-meta">
            <span>Đã luyện: ${done}/${total} (${pct}%)</span>
            <span>Tỷ trọng thi: ~${esc(l.examWeight)}</span>
          </div>
          <div class="ch-card-actions">
            <button class="btn btn-secondary btn-sm" data-open-study="${l.id}">📖 Ôn kiến thức</button>
            <button class="btn btn-primary btn-sm" data-open-bank="${l.id}">🗂 Luyện câu hỏi</button>
          </div>
        </div>
      `;
    }).join('');

    $$('[data-open-study]').forEach(btn => btn.addEventListener('click', () => {
      state.study.chapter = btn.dataset.openStudy;
      navigate('study');
    }));
    $$('[data-open-bank]').forEach(btn => btn.addEventListener('click', () => {
      state.bank.chapter = btn.dataset.openBank;
      state.bank.status = 'all';
      state.bank.page = 1;
      navigate('bank');
    }));

    // Sources breakdown
    $('#sourceTotalBadge').textContent = `${srcCounts.length} nhóm nguồn`;
    const maxSrc = srcCounts[0]?.[1] || 1;
    $('#sourceBreakdown').innerHTML = srcCounts.map(([name, cnt]) => `
      <div class="source-row">
        <span><strong>${esc(name)}</strong></span>
        <div class="source-bar-wrap"><div class="source-bar" style="width:${Math.max(4, Math.round(cnt / maxSrc * 100))}%"></div></div>
        <span class="mono" style="min-width:60px;text-align:right;font-size:0.84rem">${cnt} câu</span>
      </div>
    `).join('');

    // Recent exam history
    if (!store.examHistory.length) {
      $('#dashboardHistory').innerHTML = `<p class="muted">Bạn chưa hoàn thành bài thi thử nào. Hãy nhấn <strong>"Thi thử 70 phút"</strong> để bắt đầu!</p>`;
    } else {
      $('#dashboardHistory').innerHTML = store.examHistory.slice(0, 6).map(h => {
        const cls = h.score10 >= 7 ? 'score-good' : h.score10 >= 5 ? 'score-mid' : 'score-low';
        return `
          <div class="history-row">
            <div>
              <div style="font-weight:700;font-size:0.9rem">${esc(h.title)}</div>
              <div class="muted">${esc(h.date)} • ${h.correct}/${h.total} câu đúng • ${fmtTime(h.durationSec)}</div>
            </div>
            <div class="history-score mono ${cls}">${h.score10.toFixed(2)}đ</div>
          </div>
        `;
      }).join('');
    }
  }

  // =========================================================================
  // VIEW 2: QUESTION BANK
  // =========================================================================
  function initBankStatic() {
    const srcSel = $('#bankSourceFilter');
    getSourceCounts().forEach(([name, cnt]) => {
      const opt = document.createElement('option');
      opt.value = name;
      opt.textContent = `${name} (${cnt})`;
      srcSel.appendChild(opt);
    });

    $('#bankSearch').addEventListener('input', e => {
      state.bank.search = e.target.value;
      state.bank.page = 1;
      renderBankListOnly();
    });
    $('#bankSearchClear').addEventListener('click', () => {
      $('#bankSearch').value = '';
      state.bank.search = '';
      state.bank.page = 1;
      renderBankListOnly();
    });
    srcSel.addEventListener('change', e => {
      state.bank.source = e.target.value;
      state.bank.page = 1;
      renderBankListOnly();
    });
    $('#bankStatusFilter').addEventListener('change', e => {
      state.bank.status = e.target.value;
      state.bank.page = 1;
      renderBankListOnly();
    });
    $('#bankRevealAll').addEventListener('change', e => {
      state.bank.revealAll = e.target.checked;
      renderBankListOnly();
    });
    $('#bankResetProgress').addEventListener('click', () => {
      const filtered = getFilteredBankQuestions();
      filtered.forEach(q => delete store.attempts[q.id]);
      saveStore();
      renderBankListOnly();
    });
  }

  function renderQuestionImages(q) {
    const imgs = (q.images && q.images.length) ? q.images : (q.image ? [q.image] : []);
    if (!imgs.length) return '';
    return `
      <div class="q-images-wrap">
        ${imgs.map((src, i) => `
          <figure class="q-img-figure">
            <img src="${esc(src)}" alt="Hình minh họa ${i + 1}" class="q-image" data-zoom-img="${esc(src)}" loading="lazy" />
            <figcaption class="q-img-hint">🔍 Nhấn vào hình để phóng to</figcaption>
          </figure>
        `).join('')}
      </div>
    `;
  }

  function openLightbox(src) {
    $('#lightboxImg').src = src;
    $('#imgLightbox').classList.remove('hidden');
  }
  function closeLightbox() {
    $('#imgLightbox').classList.add('hidden');
    $('#lightboxImg').src = '';
  }

  function getFilteredBankQuestions() {
    const term = state.bank.search.trim().toLowerCase();
    return QUESTIONS.filter(q => {
      if (state.bank.chapter !== 'all' && q.chapter !== state.bank.chapter) return false;
      if (state.bank.source !== 'all' && q.source !== state.bank.source) return false;
      const att = store.attempts[q.id];
      if (state.bank.status === 'unanswered' && att) return false;
      if (state.bank.status === 'wrong' && (!att || att.correct)) return false;
      if (state.bank.status === 'correct' && (!att || !att.correct)) return false;
      if (state.bank.status === 'bookmarked' && !store.bookmarks[q.id]) return false;
      if (state.bank.status === 'hasimage' && !(q.images && q.images.length) && !q.image) return false;
      if (state.bank.status === 'sample' && !q.tags.includes('sample_exam_2324') && !q.tags.includes('sample_exam_hk202')) return false;
      if (term) {
        const hay = (q.id + ' ' + q.q + ' ' + q.options.join(' ') + ' ' + (q.explanation || '')).toLowerCase();
        if (!hay.includes(term)) return false;
      }
      return true;
    });
  }

  function renderBank() {
    const chCounts = getChapterCounts();
    $('#bankChapterTabs').innerHTML = [
      `<button class="pill-btn ${state.bank.chapter === 'all' ? 'active' : ''}" data-bch="all">Tất cả <span class="pill-cnt">(${QUESTIONS.length})</span></button>`,
      ...LESSONS.map(l => `
        <button class="pill-btn ${state.bank.chapter === l.id ? 'active' : ''}" data-bch="${l.id}">
          ${esc(l.code)}: ${esc(l.shortTitle)} <span class="pill-cnt">(${chCounts[l.id] || 0})</span>
        </button>
      `)
    ].join('');

    $$('[data-bch]').forEach(btn => btn.addEventListener('click', () => {
      state.bank.chapter = btn.dataset.bch;
      state.bank.page = 1;
      renderBank();
    }));

    $('#bankSourceFilter').value = state.bank.source;
    $('#bankStatusFilter').value = state.bank.status;
    $('#bankSearch').value = state.bank.search;
    $('#bankRevealAll').checked = state.bank.revealAll;
    renderBankListOnly();
  }

  function renderBankListOnly() {
    const filtered = getFilteredBankQuestions();
    const totalPages = Math.max(1, Math.ceil(filtered.length / state.bank.pageSize));
    if (state.bank.page > totalPages) state.bank.page = totalPages;
    const start = (state.bank.page - 1) * state.bank.pageSize;
    const slice = filtered.slice(start, start + state.bank.pageSize);

    $('#bankCountInfo').innerHTML = `Hiển thị <strong>${slice.length ? start + 1 : 0}–${start + slice.length}</strong> / <strong>${filtered.length.toLocaleString('vi-VN')}</strong> câu hỏi`;

    const pagHtml = buildPaginationHtml(state.bank.page, totalPages);
    $('#bankPaginationTop').innerHTML = pagHtml;
    $('#bankPaginationBottom').innerHTML = pagHtml;
    $$('#bankPaginationTop .pg-btn[data-page], #bankPaginationBottom .pg-btn[data-page]').forEach(btn => btn.addEventListener('click', () => {
      state.bank.page = Number(btn.dataset.page);
      renderBankListOnly();
      window.scrollTo({ top: 120, behavior: 'smooth' });
    }));

    if (!slice.length) {
      $('#bankQuestionList').innerHTML = `<div class="card"><p class="muted" style="text-align:center;margin:1rem 0">Không tìm thấy câu hỏi nào khớp với bộ lọc hiện tại.</p></div>`;
      return;
    }

    $('#bankQuestionList').innerHTML = slice.map((q, idx) => renderInteractiveQuestionCard(q, start + idx + 1, {
      attempt: store.attempts[q.id],
      revealAll: state.bank.revealAll,
      multiDraft: state.bank.multiDraft[q.id],
      context: 'bank'
    })).join('');

    attachBankCardEvents();
  }

  function buildPaginationHtml(cur, total) {
    if (total <= 1) return '';
    const pages = new Set([1, total, cur - 1, cur, cur + 1, cur - 2, cur + 2].filter(p => p >= 1 && p <= total));
    const sorted = [...pages].sort((a, b) => a - b);
    let html = `<button class="pg-btn" data-page="${cur - 1}" ${cur === 1 ? 'disabled' : ''}>‹</button>`;
    let prev = 0;
    for (const p of sorted) {
      if (prev && p - prev > 1) html += `<span class="muted">…</span>`;
      html += `<button class="pg-btn ${p === cur ? 'active' : ''}" data-page="${p}">${p}</button>`;
      prev = p;
    }
    html += `<button class="pg-btn" data-page="${cur + 1}" ${cur === total ? 'disabled' : ''}>›</button>`;
    return html;
  }

  function renderInteractiveQuestionCard(q, displayNum, { attempt, revealAll, multiDraft, context }) {
    const lesson = LESSON_MAP[q.chapter] || LESSONS[0];
    const isMulti = q.answer.length > 1;
    const isAnswered = Boolean(attempt);
    const showSolution = isAnswered || revealAll;
    const starred = Boolean(store.bookmarks[q.id]);
    const isSample = q.tags.includes('sample_exam_2324') || q.tags.includes('sample_exam_hk202');

    const optsHtml = q.options.map((opt, idx) => {
      let cls = 'opt-btn';
      const isRight = q.answer.includes(idx);
      const isChosen = isAnswered ? attempt.selected.includes(idx) : (multiDraft && multiDraft.has(idx));
      if (showSolution) {
        if (isRight) cls += ' correct';
        else if (isChosen && !isRight) cls += ' wrong';
      } else if (isChosen) {
        cls += ' selected';
      }
      return `
        <button type="button" class="${cls}" data-ctx="${context}" data-qid="${q.id}" data-oidx="${idx}" ${isAnswered ? 'disabled' : ''}>
          <span class="opt-letter">${LETTERS[idx] || idx + 1}</span>
          <span>${esc(opt)}</span>
        </button>
      `;
    }).join('');

    const ansLetters = q.answer.map(i => LETTERS[i]).join(', ');
    const explHtml = showSolution ? `
      <div class="q-expl">
        <strong>Đáp án đúng: ${ansLetters}</strong>
        ${q.explanation ? `<div style="margin-top:0.35rem">${esc(q.explanation)}</div>` : ''}
      </div>
    ` : '';

    return `
      <div class="q-card" data-card-qid="${q.id}">
        <div class="q-head">
          <div class="q-badges">
            <span class="q-id">#${displayNum} • ${q.id}</span>
            <span class="badge-ch" style="background:${lesson.accent}">${esc(lesson.code)}</span>
            <span class="badge-src">${esc(q.source)}</span>
            ${isSample ? `<span class="badge-sample">Đề thi mẫu</span>` : ''}
            ${((q.images && q.images.length) || q.image) ? `<span class="badge-img">🖼️ Có hình</span>` : ''}
            ${isMulti ? `<span class="badge-multi">Chọn ${q.answer.length} đáp án</span>` : ''}
          </div>
          <div class="q-actions">
            ${isAnswered ? `<button type="button" class="btn btn-xs btn-ghost" data-retry="${context}:${q.id}">↺ Làm lại</button>` : ''}
            <button type="button" class="star-btn ${starred ? 'starred' : ''}" data-star="${q.id}" title="Đánh dấu xem lại">
              ${starred ? '★ Đã lưu' : '☆ Lưu'}
            </button>
          </div>
        </div>
        <div class="q-text">${esc(q.q)}</div>
        ${renderQuestionImages(q)}
        <div class="options-grid">${optsHtml}</div>
        ${isMulti && !isAnswered ? `
          <div class="q-multi-submit">
            <button type="button" class="btn btn-primary btn-sm" data-confirm-multi="${context}:${q.id}">Kiểm tra đáp án</button>
          </div>
        ` : ''}
        ${explHtml}
      </div>
    `;
  }

  function attachBankCardEvents() {
    $$('[data-ctx="bank"]').forEach(btn => btn.addEventListener('click', () => {
      const qid = btn.dataset.qid;
      const oidx = Number(btn.dataset.oidx);
      const q = QUESTIONS.find(x => x.id === qid);
      if (!q || store.attempts[qid]) return;
      if (q.answer.length > 1) {
        if (!state.bank.multiDraft[qid]) state.bank.multiDraft[qid] = new Set();
        const set = state.bank.multiDraft[qid];
        if (set.has(oidx)) set.delete(oidx); else set.add(oidx);
        renderBankListOnly();
      } else {
        store.attempts[qid] = { selected: [oidx], correct: q.answer.includes(oidx) };
        saveStore();
        renderBankListOnly();
      }
    }));

    $$('[data-confirm-multi^="bank:"]').forEach(btn => btn.addEventListener('click', () => {
      const qid = btn.dataset.confirmMulti.split(':')[1];
      const q = QUESTIONS.find(x => x.id === qid);
      const draft = state.bank.multiDraft[qid];
      if (!q || !draft || !draft.size) return;
      const sel = [...draft];
      store.attempts[qid] = { selected: sel, correct: arraysEqual(sel, q.answer) };
      delete state.bank.multiDraft[qid];
      saveStore();
      renderBankListOnly();
    }));

    $$('[data-retry^="bank:"]').forEach(btn => btn.addEventListener('click', () => {
      const qid = btn.dataset.retry.split(':')[1];
      delete store.attempts[qid];
      saveStore();
      renderBankListOnly();
    }));

    $$('#bankQuestionList [data-star]').forEach(btn => btn.addEventListener('click', () => {
      const qid = btn.dataset.star;
      if (store.bookmarks[qid]) delete store.bookmarks[qid];
      else store.bookmarks[qid] = true;
      saveStore();
      btn.classList.toggle('starred', Boolean(store.bookmarks[qid]));
      btn.textContent = store.bookmarks[qid] ? '★ Đã lưu' : '☆ Lưu';
    }));
  }

  // =========================================================================
  // VIEW 2B: BKU_CK15 DEDICATED BANK (525 QUESTIONS)
  // =========================================================================
  function getBkuSectionCounts() {
    const cnt = {};
    BKU_SECTIONS.forEach(s => cnt[s.id] = 0);
    BKU_QUESTIONS.forEach(q => { cnt[q.section] = (cnt[q.section] || 0) + 1; });
    return cnt;
  }

  function initBkuStatic() {
    const mcqTotal = BKU_QUESTIONS.filter(q => q.type === 'mcq').length;
    const qaTotal = BKU_QUESTIONS.filter(q => q.type === 'qa').length;
    const typeSel = $('#bkuTypeFilter');
    if (typeSel && typeSel.options.length >= 3) {
      typeSel.options[0].textContent = `Tất cả dạng câu (${BKU_QUESTIONS.length})`;
      typeSel.options[1].textContent = `Trắc nghiệm chọn đáp án (${mcqTotal})`;
      typeSel.options[2].textContent = `Hỏi–Đáp nhanh / Flashcard (${qaTotal})`;
    }

    $('#bkuSearch')?.addEventListener('input', e => {
      state.bku.search = e.target.value;
      state.bku.page = 1;
      renderBkuListOnly();
    });
    $('#bkuSearchClear')?.addEventListener('click', () => {
      $('#bkuSearch').value = '';
      state.bku.search = '';
      state.bku.page = 1;
      renderBkuListOnly();
    });
    $('#bkuTypeFilter')?.addEventListener('change', e => {
      state.bku.type = e.target.value;
      state.bku.page = 1;
      renderBkuListOnly();
    });
    $('#bkuStatusFilter')?.addEventListener('change', e => {
      state.bku.status = e.target.value;
      state.bku.page = 1;
      renderBkuListOnly();
    });
    $('#bkuRevealAll')?.addEventListener('change', e => {
      state.bku.revealAll = e.target.checked;
      renderBkuListOnly();
    });
    $('#bkuResetProgress')?.addEventListener('click', () => {
      const filtered = getFilteredBkuQuestions();
      filtered.forEach(q => {
        delete store.attempts[q.id];
        delete state.bku.qaRevealed[q.id];
        delete state.bku.multiDraft[q.id];
      });
      saveStore();
      renderBkuStatsBar();
      renderBkuListOnly();
    });
    $('#bkuExamBtn')?.addEventListener('click', () => {
      const pool = getFilteredBkuQuestions().filter(q => q.type === 'mcq');
      const sourcePool = pool.length ? pool : BKU_QUESTIONS.filter(q => q.type === 'mcq');
      if (!sourcePool.length) {
        alert('Không có câu trắc nghiệm nào để tạo đề thi!');
        return;
      }
      const targetCount = Math.min(50, sourcePool.length);
      const picked = shuffle(sourcePool).slice(0, targetCount).map(q => ({
        ...q,
        chapter: BKU_SECTION_TO_CHAPTER[q.section] || 'ch5',
        source: `BKU_CK15 • ${BKU_SECTION_MAP[q.section]?.short || q.section}`,
        tags: ['bku_ck15']
      }));
      const secObj = state.bku.section !== 'all' ? BKU_SECTION_MAP[state.bku.section] : null;
      const examTitle = secObj
        ? `Thi thử BKU_CK15 — ${secObj.short} (${picked.length} câu)`
        : `Thi thử riêng Bộ BKU_CK15 (${picked.length} câu)`;
      const durationMin = picked.length >= 45 ? 70 : Math.max(15, Math.ceil(picked.length * 1.4));
      launchExam({
        title: examTitle,
        fixedQuestions: picked,
        durationMin,
        shuffleOpts: true,
        instantMode: false
      });
      navigate('exam');
    });
  }

  function getFilteredBkuQuestions() {
    const term = state.bku.search.trim().toLowerCase();
    return BKU_QUESTIONS.filter(q => {
      if (state.bku.section !== 'all' && q.section !== state.bku.section) return false;
      if (state.bku.type !== 'all' && q.type !== state.bku.type) return false;
      const att = store.attempts[q.id];
      if (state.bku.status === 'unanswered' && att) return false;
      if (state.bku.status === 'wrong' && (!att || att.correct)) return false;
      if (state.bku.status === 'correct' && (!att || !att.correct)) return false;
      if (state.bku.status === 'bookmarked' && !store.bookmarks[q.id]) return false;
      if (state.bku.status === 'hasimage' && !(q.images && q.images.length)) return false;
      if (term) {
        const ansText = q.type === 'qa' ? String(q.answer || '') : (q.options || []).join(' ');
        const hay = `${q.id} ${q.subtopic || ''} ${q.q} ${ansText} ${q.explanation || ''} tr.${q.page}`.toLowerCase();
        if (!hay.includes(term)) return false;
      }
      return true;
    });
  }

  function renderBkuStatsBar() {
    const total = BKU_QUESTIONS.length;
    const attempted = BKU_QUESTIONS.filter(q => store.attempts[q.id]);
    const ok = attempted.filter(q => store.attempts[q.id].correct).length;
    const wrong = attempted.length - ok;
    const imgCnt = BKU_QUESTIONS.filter(q => q.images && q.images.length).length;
    const pct = total ? Math.round((attempted.length / total) * 100) : 0;

    $('#bkuStatsBar').innerHTML = `
      <div class="bku-stat-pill">
        <div>
          <div class="bku-stat-lbl">Tiến độ bộ BKU_CK15</div>
          <div class="bku-stat-val">${attempted.length} / ${total}</div>
        </div>
        <span class="pill">${pct}%</span>
      </div>
      <div class="bku-stat-pill">
        <div>
          <div class="bku-stat-lbl">Đúng / Đã thuộc</div>
          <div class="bku-stat-val" style="color:var(--success)">${ok}</div>
        </div>
        <span class="pill" style="color:var(--success);border-color:var(--success-border);background:var(--success-soft)">✓</span>
      </div>
      <div class="bku-stat-pill">
        <div>
          <div class="bku-stat-lbl">Sai / Cần ôn lại</div>
          <div class="bku-stat-val" style="color:var(--danger)">${wrong}</div>
        </div>
        <span class="pill" style="color:var(--danger);border-color:var(--danger-border);background:var(--danger-soft)">✕</span>
      </div>
      <div class="bku-stat-pill">
        <div>
          <div class="bku-stat-lbl">Câu có hình vẽ gốc</div>
          <div class="bku-stat-val" style="color:var(--primary)">${imgCnt} câu</div>
        </div>
        <button type="button" class="btn btn-xs btn-ghost" id="bkuQuickImgFilter">Lọc hình</button>
      </div>
    `;
    $('#bkuQuickImgFilter')?.addEventListener('click', () => {
      state.bku.status = state.bku.status === 'hasimage' ? 'all' : 'hasimage';
      state.bku.page = 1;
      $('#bkuStatusFilter').value = state.bku.status;
      renderBkuListOnly();
    });
  }

  function renderBku() {
    renderBkuStatsBar();
    const secCounts = getBkuSectionCounts();
    $('#bkuSectionTabs').innerHTML = [
      `<button class="pill-btn ${state.bku.section === 'all' ? 'active' : ''}" data-bkusec="all">Tất cả <span class="pill-cnt">(${BKU_QUESTIONS.length})</span></button>`,
      ...BKU_SECTIONS.map(s => `
        <button class="pill-btn ${state.bku.section === s.id ? 'active' : ''}" data-bkusec="${s.id}" title="${esc(s.title)}">
          ${esc(s.short)} <span class="pill-cnt">(${secCounts[s.id] || 0})</span>
        </button>
      `)
    ].join('');

    $$('[data-bkusec]').forEach(btn => btn.addEventListener('click', () => {
      state.bku.section = btn.dataset.bkusec;
      state.bku.page = 1;
      renderBku();
    }));

    $('#bkuTypeFilter').value = state.bku.type;
    $('#bkuStatusFilter').value = state.bku.status;
    $('#bkuSearch').value = state.bku.search;
    $('#bkuRevealAll').checked = state.bku.revealAll;
    renderBkuListOnly();
  }

  function renderBkuListOnly() {
    const filtered = getFilteredBkuQuestions();
    const totalPages = Math.max(1, Math.ceil(filtered.length / state.bku.pageSize));
    if (state.bku.page > totalPages) state.bku.page = totalPages;
    const start = (state.bku.page - 1) * state.bku.pageSize;
    const slice = filtered.slice(start, start + state.bku.pageSize);

    const mcqCnt = filtered.filter(q => q.type === 'mcq').length;
    const qaCnt = filtered.length - mcqCnt;
    $('#bkuCountInfo').innerHTML = `Hiển thị <strong>${slice.length ? start + 1 : 0}–${start + slice.length}</strong> / <strong>${filtered.length}</strong> câu (${mcqCnt} trắc nghiệm • ${qaCnt} hỏi–đáp)`;

    const pagHtml = buildPaginationHtml(state.bku.page, totalPages);
    $('#bkuPaginationTop').innerHTML = pagHtml;
    $('#bkuPaginationBottom').innerHTML = pagHtml;
    $$('#bkuPaginationTop .pg-btn[data-page], #bkuPaginationBottom .pg-btn[data-page]').forEach(btn => btn.addEventListener('click', () => {
      state.bku.page = Number(btn.dataset.page);
      renderBkuListOnly();
      window.scrollTo({ top: 120, behavior: 'smooth' });
    }));

    if (!slice.length) {
      $('#bkuQuestionList').innerHTML = `<div class="card"><p class="muted" style="text-align:center;margin:1rem 0">Không tìm thấy câu hỏi nào trong bộ BKU_CK15 khớp với bộ lọc hiện tại.</p></div>`;
      return;
    }

    $('#bkuQuestionList').innerHTML = slice.map((q, idx) => renderBkuCard(q, start + idx + 1)).join('');
    attachBkuCardEvents();
  }

  function renderBkuCard(q, displayNum) {
    const sec = BKU_SECTION_MAP[q.section] || { short: q.section, accent: '#1d4ed8' };
    const attempt = store.attempts[q.id];
    const starred = Boolean(store.bookmarks[q.id]);
    const hasImg = Boolean(q.images && q.images.length);

    if (q.type === 'qa') {
      const revealed = Boolean(state.bku.revealAll || state.bku.qaRevealed[q.id] || attempt);
      const okActive = attempt && attempt.correct;
      const revActive = attempt && !attempt.correct;
      return `
        <div class="q-card" data-card-qid="${q.id}">
          <div class="q-head">
            <div class="q-badges">
              <span class="q-id">#${displayNum} • ${q.id}</span>
              <span class="badge-ch" style="background:${sec.accent}">${esc(sec.short)}</span>
              <span class="badge-qa">⚡ Hỏi–Đáp nhanh</span>
              ${q.subtopic ? `<span class="badge-src">${esc(q.subtopic)}</span>` : ''}
              ${q.page ? `<span class="badge-page">Tr. ${q.page}</span>` : ''}
              ${hasImg ? `<span class="badge-img">🖼️ Có hình</span>` : ''}
            </div>
            <div class="q-actions">
              ${attempt ? `<button type="button" class="btn btn-xs btn-ghost" data-bku-retry="${q.id}">↺ Làm lại</button>` : ''}
              <button type="button" class="star-btn ${starred ? 'starred' : ''}" data-star="${q.id}" title="Đánh dấu xem lại">
                ${starred ? '★ Đã lưu' : '☆ Lưu'}
              </button>
            </div>
          </div>
          <div class="q-text">${esc(q.q)}</div>
          ${renderQuestionImages(q)}
          ${!revealed ? `
            <div class="qa-reveal-box">
              <span class="muted">Tự nhẩm câu trả lời trước rồi nhấn để lật đáp án Flashcard</span>
              <button type="button" class="btn btn-primary btn-sm" data-qa-reveal="${q.id}">👁 Xem đáp án</button>
            </div>
          ` : `
            <div class="qa-answer-box">
              <div class="qa-answer-label">Đáp án chuẩn (File BKU_CK15)</div>
              <div class="qa-answer-text">${esc(q.answer)}</div>
              ${q.explanation ? `<div class="muted" style="margin-top:0.4rem">${esc(q.explanation)}</div>` : ''}
              <div class="qa-self-actions">
                <span class="muted">Tự đánh giá mức độ nhớ:</span>
                <div class="qa-self-btns">
                  <button type="button" class="btn btn-xs btn-qa-ok ${okActive ? 'active' : ''}" data-qa-mark="${q.id}:1">✓ Đã thuộc</button>
                  <button type="button" class="btn btn-xs btn-qa-review ${revActive ? 'active' : ''}" data-qa-mark="${q.id}:0">✕ Cần ôn lại</button>
                </div>
              </div>
            </div>
          `}
        </div>
      `;
    }

    // Standard MCQ card
    const isMulti = Array.isArray(q.answer) && q.answer.length > 1;
    const isAnswered = Boolean(attempt);
    const showSolution = isAnswered || state.bku.revealAll;
    const multiDraft = state.bku.multiDraft[q.id];

    const optsHtml = (q.options || []).map((opt, idx) => {
      let cls = 'opt-btn';
      const isRight = q.answer.includes(idx);
      const isChosen = isAnswered ? (attempt.selected || []).includes(idx) : (multiDraft && multiDraft.has(idx));
      if (showSolution) {
        if (isRight) cls += ' correct';
        else if (isChosen && !isRight) cls += ' wrong';
      } else if (isChosen) {
        cls += ' selected';
      }
      return `
        <button type="button" class="${cls}" data-bku-opt="${q.id}:${idx}" ${isAnswered ? 'disabled' : ''}>
          <span class="opt-letter">${LETTERS[idx] || idx + 1}</span>
          <span>${esc(opt)}</span>
        </button>
      `;
    }).join('');

    const ansLetters = q.answer.map(i => LETTERS[i] || (i + 1)).join(', ');
    const explHtml = showSolution ? `
      <div class="q-expl">
        <strong>Đáp án đúng: ${ansLetters}</strong>
        ${q.explanation ? `<div style="margin-top:0.35rem">${esc(q.explanation)}</div>` : ''}
      </div>
    ` : '';

    return `
      <div class="q-card" data-card-qid="${q.id}">
        <div class="q-head">
          <div class="q-badges">
            <span class="q-id">#${displayNum} • ${q.id}</span>
            <span class="badge-ch" style="background:${sec.accent}">${esc(sec.short)}</span>
            ${q.subtopic ? `<span class="badge-src">${esc(q.subtopic)}</span>` : ''}
            ${q.page ? `<span class="badge-page">Tr. ${q.page}</span>` : ''}
            ${hasImg ? `<span class="badge-img">🖼️ Có hình</span>` : ''}
            ${isMulti ? `<span class="badge-multi">Chọn ${q.answer.length} đáp án</span>` : ''}
          </div>
          <div class="q-actions">
            ${isAnswered ? `<button type="button" class="btn btn-xs btn-ghost" data-bku-retry="${q.id}">↺ Làm lại</button>` : ''}
            <button type="button" class="star-btn ${starred ? 'starred' : ''}" data-star="${q.id}" title="Đánh dấu xem lại">
              ${starred ? '★ Đã lưu' : '☆ Lưu'}
            </button>
          </div>
        </div>
        <div class="q-text">${esc(q.q)}</div>
        ${renderQuestionImages(q)}
        <div class="options-grid">${optsHtml}</div>
        ${isMulti && !isAnswered ? `
          <div class="q-multi-submit">
            <button type="button" class="btn btn-primary btn-sm" data-bku-confirm="${q.id}">Kiểm tra đáp án</button>
          </div>
        ` : ''}
        ${explHtml}
      </div>
    `;
  }

  function attachBkuCardEvents() {
    $$('[data-bku-opt]').forEach(btn => btn.addEventListener('click', () => {
      const [qid, idxStr] = btn.dataset.bkuOpt.split(':');
      const oidx = Number(idxStr);
      const q = BKU_QUESTIONS.find(x => x.id === qid);
      if (!q || store.attempts[qid]) return;
      if (q.answer.length > 1) {
        if (!state.bku.multiDraft[qid]) state.bku.multiDraft[qid] = new Set();
        const set = state.bku.multiDraft[qid];
        if (set.has(oidx)) set.delete(oidx); else set.add(oidx);
        renderBkuListOnly();
      } else {
        store.attempts[qid] = { selected: [oidx], correct: q.answer.includes(oidx) };
        saveStore();
        renderBkuStatsBar();
        renderBkuListOnly();
      }
    }));

    $$('[data-bku-confirm]').forEach(btn => btn.addEventListener('click', () => {
      const qid = btn.dataset.bkuConfirm;
      const q = BKU_QUESTIONS.find(x => x.id === qid);
      const draft = state.bku.multiDraft[qid];
      if (!q || !draft || !draft.size) return;
      const sel = [...draft];
      store.attempts[qid] = { selected: sel, correct: arraysEqual(sel, q.answer) };
      delete state.bku.multiDraft[qid];
      saveStore();
      renderBkuStatsBar();
      renderBkuListOnly();
    }));

    $$('[data-qa-reveal]').forEach(btn => btn.addEventListener('click', () => {
      const qid = btn.dataset.qaReveal;
      state.bku.qaRevealed[qid] = true;
      renderBkuListOnly();
    }));

    $$('[data-qa-mark]').forEach(btn => btn.addEventListener('click', () => {
      const [qid, okFlag] = btn.dataset.qaMark.split(':');
      state.bku.qaRevealed[qid] = true;
      store.attempts[qid] = { selected: ['qa'], correct: okFlag === '1' };
      saveStore();
      renderBkuStatsBar();
      renderBkuListOnly();
    }));

    $$('[data-bku-retry]').forEach(btn => btn.addEventListener('click', () => {
      const qid = btn.dataset.bkuRetry;
      delete store.attempts[qid];
      delete state.bku.qaRevealed[qid];
      delete state.bku.multiDraft[qid];
      saveStore();
      renderBkuStatsBar();
      renderBkuListOnly();
    }));

    $$('#bkuQuestionList [data-star]').forEach(btn => btn.addEventListener('click', () => {
      const qid = btn.dataset.star;
      if (store.bookmarks[qid]) delete store.bookmarks[qid];
      else store.bookmarks[qid] = true;
      saveStore();
      btn.classList.toggle('starred', Boolean(store.bookmarks[qid]));
      btn.textContent = store.bookmarks[qid] ? '★ Đã lưu' : '☆ Lưu';
    }));
  }

  // =========================================================================
  // VIEW 3: STUDY GUIDE (ÔN KIẾN THỨC THEO BÀI)
  // =========================================================================
  function renderStudy() {
    const chCounts = getChapterCounts();
    $('#studyNavList').innerHTML = LESSONS.map(l => `
      <button class="study-nav-item ${state.study.chapter === l.id ? 'active' : ''}" data-sch="${l.id}">
        <span class="study-nav-code" style="color:${l.accent}">${esc(l.code)} • ${esc(l.pages)}</span>
        <span class="study-nav-title">${esc(l.shortTitle)}</span>
        <span class="study-nav-meta">${chCounts[l.id] || 0} câu trắc nghiệm</span>
      </button>
    `).join('');

    $$('[data-sch]').forEach(btn => btn.addEventListener('click', () => {
      state.study.chapter = btn.dataset.sch;
      renderStudy();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }));

    const idx = LESSONS.findIndex(l => l.id === state.study.chapter);
    const l = LESSONS[idx >= 0 ? idx : 0];
    const prevL = idx > 0 ? LESSONS[idx - 1] : null;
    const nextL = idx < LESSONS.length - 1 ? LESSONS[idx + 1] : null;
    const chTotal = chCounts[l.id] || 0;

    // Pick 5 representative high-priority questions for Quick Check
    const chPool = QUESTIONS.filter(q => q.chapter === l.id);
    const miniQs = chPool.slice(0, 5);

    $('#studyContent').innerHTML = `
      <div class="lesson-hero" style="--lesson-accent:${l.accent}">
        <div class="lesson-hero-top">
          <span class="badge-ch" style="background:${l.accent}">${esc(l.code)}</span>
          <span class="pill">Giáo trình: ${esc(l.pages)}</span>
          <span class="pill">${chTotal} câu trong ngân hàng</span>
          <span class="pill">Tỷ trọng đề thi: ~${esc(l.examWeight)}</span>
        </div>
        <h2>${esc(l.title)}</h2>
        <p class="lesson-subtitle">${esc(l.subtitle)}</p>
        <p class="lesson-summary">${esc(l.summary)}</p>
        <div class="lesson-hero-actions">
          <button class="btn btn-primary btn-sm" id="studyGoBank">🗂 Luyện ${chTotal} câu chương này</button>
          <button class="btn btn-secondary btn-sm" id="studyQuickQuiz">⏱ Thi nhanh 15 câu chương này</button>
        </div>
      </div>

      ${l.sections.map(s => `
        <div class="card lesson-section">
          <h3>${esc(s.heading)}</h3>
          <ul class="lesson-points">
            ${s.points.map(pt => `<li>${pt}</li>`).join('')}
          </ul>
        </div>
      `).join('')}

      ${l.formulas && l.formulas.length ? `
        <div class="card">
          <div class="card-head"><h3>📐 Công thức &amp; Quy tắc cốt lõi</h3></div>
          <div class="formula-grid">
            ${l.formulas.map(f => `
              <div class="formula-card">
                <div class="formula-name">${esc(f.name)}</div>
                <div class="formula-expr">${esc(f.expr)}</div>
                <div class="formula-note">${esc(f.note)}</div>
              </div>
            `).join('')}
          </div>
        </div>
      ` : ''}

      ${l.tables && l.tables.length ? l.tables.map(t => `
        <div class="card">
          <div class="card-head"><h3>📊 ${esc(t.title)}</h3></div>
          <div class="table-wrap">
            <table class="study-table">
              <thead><tr>${t.headers.map(h => `<th>${esc(h)}</th>`).join('')}</tr></thead>
              <tbody>
                ${t.rows.map(r => `<tr>${r.map(c => `<td>${esc(c)}</td>`).join('')}</tr>`).join('')}
              </tbody>
            </table>
          </div>
        </div>
      `).join('') : ''}

      ${l.examTips && l.examTips.length ? `
        <div class="tips-card">
          <h3>💡 Điểm hay ra thi &amp; Bẫy trắc nghiệm cần nhớ</h3>
          <ul>${l.examTips.map(t => `<li>${t}</li>`).join('')}</ul>
        </div>
      ` : ''}

      ${l.reviewQuestions && l.reviewQuestions.length ? `
        <div class="card">
          <div class="card-head"><h3>📝 Câu hỏi ôn tập cuối chương (Giáo trình)</h3></div>
          <ol class="lesson-points">
            ${l.reviewQuestions.map(rq => `<li>${esc(rq)}</li>`).join('')}
          </ol>
        </div>
      ` : ''}

      <div class="card">
        <div class="card-head">
          <h3>⚡ Kiểm tra nhanh 5 câu trọng tâm ${esc(l.code)}</h3>
          <button class="btn btn-xs btn-secondary" id="studyAllQsBtn">Xem toàn bộ ${chTotal} câu →</button>
        </div>
        <div class="question-list" id="studyMiniList">
          ${miniQs.map((q, i) => renderInteractiveQuestionCard(q, i + 1, {
            attempt: state.study.miniState[q.id],
            revealAll: false,
            context: 'study'
          })).join('')}
        </div>
      </div>

      <div class="lesson-footer-nav">
        <div>${prevL ? `<button class="btn btn-secondary" id="studyPrevBtn">← ${esc(prevL.code)}: ${esc(prevL.shortTitle)}</button>` : ''}</div>
        <div>${nextL ? `<button class="btn btn-primary" id="studyNextBtn">${esc(nextL.code)}: ${esc(nextL.shortTitle)} →</button>` : ''}</div>
      </div>
    `;

    $('#studyGoBank')?.addEventListener('click', () => {
      state.bank.chapter = l.id;
      state.bank.status = 'all';
      state.bank.page = 1;
      navigate('bank');
    });
    $('#studyAllQsBtn')?.addEventListener('click', () => {
      state.bank.chapter = l.id;
      state.bank.status = 'all';
      state.bank.page = 1;
      navigate('bank');
    });
    $('#studyQuickQuiz')?.addEventListener('click', () => {
      launchExam({
        title: `Kiểm tra nhanh ${l.code}: ${l.shortTitle}`,
        count: Math.min(15, chTotal),
        durationMin: 20,
        chapters: [l.id],
        poolMode: 'all',
        shuffleOpts: true,
        instantMode: false
      });
      navigate('exam');
    });
    $('#studyPrevBtn')?.addEventListener('click', () => { state.study.chapter = prevL.id; renderStudy(); window.scrollTo({ top: 0, behavior: 'smooth' }); });
    $('#studyNextBtn')?.addEventListener('click', () => { state.study.chapter = nextL.id; renderStudy(); window.scrollTo({ top: 0, behavior: 'smooth' }); });

    // Mini quiz interactions
    $$('[data-ctx="study"]').forEach(btn => btn.addEventListener('click', () => {
      const qid = btn.dataset.qid;
      const oidx = Number(btn.dataset.oidx);
      const q = QUESTIONS.find(x => x.id === qid);
      if (!q || state.study.miniState[qid]) return;
      state.study.miniState[qid] = { selected: [oidx], correct: q.answer.includes(oidx) };
      store.attempts[qid] = state.study.miniState[qid];
      saveStore();
      renderStudy();
    }));
    $$('[data-retry^="study:"]').forEach(btn => btn.addEventListener('click', () => {
      const qid = btn.dataset.retry.split(':')[1];
      delete state.study.miniState[qid];
      renderStudy();
    }));
    $$('#studyMiniList [data-star]').forEach(btn => btn.addEventListener('click', () => {
      const qid = btn.dataset.star;
      if (store.bookmarks[qid]) delete store.bookmarks[qid];
      else store.bookmarks[qid] = true;
      saveStore();
      renderStudy();
    }));
  }

  // =========================================================================
  // VIEW 4: MOCK EXAM (70 MINUTES)
  // =========================================================================
  function initExamStatic() {
    const chCounts = getChapterCounts();
    $('#customChaptersGrid').innerHTML = LESSONS.map(l => `
      <label class="ch-check-item">
        <input type="checkbox" class="exam-ch-cb" value="${l.id}" checked />
        <span><strong>${esc(l.code)}</strong>: ${esc(l.shortTitle)} (${chCounts[l.id]})</span>
      </label>
    `).join('');

    $$('.exam-ch-cb').forEach(cb => cb.addEventListener('change', () => {
      if (cb.checked) state.exam.customChapters.add(cb.value);
      else state.exam.customChapters.delete(cb.value);
      updateMatrixPreview();
    }));

    $('#selectAllChBtn').addEventListener('click', () => {
      $$('.exam-ch-cb').forEach(cb => { cb.checked = true; state.exam.customChapters.add(cb.value); });
      updateMatrixPreview();
    });
    $('#clearAllChBtn').addEventListener('click', () => {
      $$('.exam-ch-cb').forEach(cb => { cb.checked = false; });
      state.exam.customChapters.clear();
      updateMatrixPreview();
    });

    $$('.preset-card').forEach(card => card.addEventListener('click', () => {
      $$('.preset-card').forEach(c => c.classList.remove('selected'));
      card.classList.add('selected');
      state.exam.preset = card.dataset.preset;
      const countInp = $('#examCountInput');
      const durInp = $('#examDurationInput');
      const customWrap = $('#customChaptersWrap');
      if (state.exam.preset === 'sample65') {
        countInp.value = 65; durInp.value = 70; customWrap.classList.add('hidden');
      } else if (state.exam.preset === 'sample50') {
        countInp.value = 50; durInp.value = 70; customWrap.classList.add('hidden');
      } else if (state.exam.preset === 'exact50') {
        countInp.value = 50; durInp.value = 70; customWrap.classList.add('hidden');
      } else {
        customWrap.classList.remove('hidden');
      }
      updateMatrixPreview();
    }));

    $('#examCountInput').addEventListener('input', updateMatrixPreview);
    $('#examPoolSelect').addEventListener('change', updateMatrixPreview);

    $('#startExamBtn').addEventListener('click', () => {
      const preset = state.exam.preset;
      const count = Math.max(5, Math.min(150, Number($('#examCountInput').value) || 65));
      const durationMin = Math.max(5, Math.min(180, Number($('#examDurationInput').value) || 70));
      const poolMode = $('#examPoolSelect').value;
      const shuffleOpts = $('#examShuffleOpts').checked;
      const instantMode = $('#examInstantMode').checked;

      if (preset === 'exact50') {
        const exactQs = QUESTIONS.filter(q => q.tags.includes('sample_exam_hk202'));
        launchExam({
          title: 'Đề thi mẫu HK202 (50 câu gốc)',
          fixedQuestions: exactQs,
          durationMin,
          shuffleOpts,
          instantMode
        });
      } else if (preset === 'sample65') {
        launchExam({
          title: 'Đề thi thử theo mẫu HK1 23–24 (65 câu)',
          count,
          matrix: count === 65 ? MATRIX_SAMPLE_65 : scaleMatrix(MATRIX_SAMPLE_65, count),
          durationMin,
          poolMode,
          shuffleOpts,
          instantMode
        });
      } else if (preset === 'sample50') {
        launchExam({
          title: 'Đề thi thử theo mẫu HK202 (50 câu)',
          count,
          matrix: count === 50 ? MATRIX_SAMPLE_50 : scaleMatrix(MATRIX_SAMPLE_50, count),
          durationMin,
          poolMode,
          shuffleOpts,
          instantMode
        });
      } else {
        const chs = [...state.exam.customChapters];
        if (!chs.length) {
          alert('Vui lòng chọn ít nhất 1 chương để tạo đề thi!');
          return;
        }
        launchExam({
          title: `Đề thi tùy chỉnh (${count} câu)`,
          count,
          chapters: chs,
          durationMin,
          poolMode,
          shuffleOpts,
          instantMode
        });
      }
    });

    $('#examViewToggle').addEventListener('click', () => {
      if (!state.exam.active) return;
      state.exam.active.scrollAll = !state.exam.active.scrollAll;
      $('#examViewToggle').textContent = state.exam.active.scrollAll ? '▢ Xem từng câu' : '☰ Xem cả đề';
      renderActiveExamQuestionArea();
    });

    $('#submitExamBtn').addEventListener('click', requestSubmitExam);
    $('#submitExamBtnSide').addEventListener('click', requestSubmitExam);
    $('#modalCancel').addEventListener('click', () => $('#confirmModal').classList.add('hidden'));
    $('#modalConfirm').addEventListener('click', () => {
      $('#confirmModal').classList.add('hidden');
      finalizeExam();
    });

    $('#newExamBtn').addEventListener('click', () => {
      state.exam.active = null;
      renderExamView();
    });
    $('#retryWrongExamBtn').addEventListener('click', () => {
      const ex = state.exam.active;
      if (!ex) return;
      const wrongQs = ex.questions.filter((q, idx) => !arraysEqual(ex.userAnswers[idx], q.answer));
      if (!wrongQs.length) {
        alert('Tuyệt vời! Bạn không có câu sai nào trong bài thi này.');
        return;
      }
      launchExam({
        title: `Ôn lại ${wrongQs.length} câu làm sai`,
        fixedQuestions: wrongQs.map(x => QUESTIONS.find(o => o.id === x.id) || BKU_QUESTIONS.find(o => o.id === x.id) || x),
        durationMin: Math.max(10, Math.ceil(wrongQs.length * 1.2)),
        shuffleOpts: true,
        instantMode: false
      });
    });

    $$('#resultFilterPills .pill-btn').forEach(btn => btn.addEventListener('click', () => {
      $$('#resultFilterPills .pill-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      state.exam.reviewFilter = btn.dataset.rfilter;
      renderExamResultReview();
    }));

    // Keyboard shortcuts inside active exam
    document.addEventListener('keydown', e => {
      const ex = state.exam.active;
      if (state.view !== 'exam' || !ex || ex.finished || ex.scrollAll) return;
      if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') return;
      if (e.key === 'ArrowRight' && ex.currentIdx < ex.questions.length - 1) {
        ex.currentIdx++;
        renderActiveExam();
      } else if (e.key === 'ArrowLeft' && ex.currentIdx > 0) {
        ex.currentIdx--;
        renderActiveExam();
      } else if (['1', '2', '3', '4'].includes(e.key)) {
        const idx = Number(e.key) - 1;
        const q = ex.questions[ex.currentIdx];
        if (q && idx < q.options.length) selectExamOption(ex.currentIdx, idx);
      }
    });
  }

  function scaleMatrix(baseMatrix, targetTotal) {
    const entries = Object.entries(baseMatrix);
    const sum = entries.reduce((s, [, v]) => s + v, 0);
    const scaled = {};
    let acc = 0;
    entries.forEach(([k, v], i) => {
      const val = i === entries.length - 1 ? Math.max(1, targetTotal - acc) : Math.max(1, Math.round((v / sum) * targetTotal));
      scaled[k] = val;
      acc += val;
    });
    return scaled;
  }

  function updateMatrixPreview() {
    const preset = state.exam.preset;
    const count = Math.max(5, Math.min(150, Number($('#examCountInput').value) || 65));
    const el = $('#matrixPreview');
    if (preset === 'exact50') {
      el.innerHTML = `<strong>Cấu trúc đề gốc HK202:</strong> 50 câu hỏi trích nguyên bản từ đề ôn cuối kỳ HK202 (đã chuẩn hóa đáp án BK-LMS).`;
      return;
    }
    if (preset === 'sample65' || preset === 'sample50') {
      const base = preset === 'sample65' ? MATRIX_SAMPLE_65 : MATRIX_SAMPLE_50;
      const m = scaleMatrix(base, count);
      el.innerHTML = `
        <strong>Ma trận phân bổ dự kiến (${Object.values(m).reduce((a, b) => a + b, 0)} câu):</strong>
        <div class="matrix-chips">
          ${Object.entries(m).map(([ch, n]) => `<span class="pill"><strong>${LESSON_MAP[ch].code}</strong>: ${n} câu</span>`).join('')}
        </div>
      `;
    } else {
      const chs = [...state.exam.customChapters];
      const poolCount = filterPoolByMode($('#examPoolSelect').value).filter(q => chs.includes(q.chapter)).length;
      el.innerHTML = `<strong>Kho câu hỏi khả dụng:</strong> ${poolCount.toLocaleString('vi-VN')} câu thuộc ${chs.length} chương đã chọn (sẽ bốc ngẫu nhiên ${Math.min(count, poolCount)} câu).`;
    }
  }

  function filterPoolByMode(mode) {
    if (mode === 'wrong') {
      return QUESTIONS.filter(q => store.attempts[q.id] && !store.attempts[q.id].correct);
    }
    if (mode === 'core_only') {
      return QUESTIONS.filter(q => !q.tags.includes('sanfoundry'));
    }
    return QUESTIONS.slice();
  }

  function pickQuestionsWeighted(pool, n, prioritizeCore) {
    if (!prioritizeCore) return shuffle(pool).slice(0, n);
    // Prioritize Teacher + BK-LMS + Sample Exams + Đề ôn CQTCT (about 70% if available) + mix of Sanfoundry (30%)
    const core = shuffle(pool.filter(q => !q.tags.includes('sanfoundry')));
    const sf = shuffle(pool.filter(q => q.tags.includes('sanfoundry')));
    const targetCore = Math.min(core.length, Math.ceil(n * 0.72));
    const chosen = core.slice(0, targetCore);
    const rem = n - chosen.length;
    chosen.push(...sf.slice(0, rem));
    if (chosen.length < n) {
      chosen.push(...core.slice(targetCore, targetCore + (n - chosen.length)));
    }
    return shuffle(chosen).slice(0, n);
  }

  function prepareExamQuestion(q, shuffleOpts) {
    if (!shuffleOpts) return { ...q, options: q.options.slice(), answer: q.answer.slice() };
    const indexed = q.options.map((text, origIdx) => ({ text, isRight: q.answer.includes(origIdx) }));
    const mixed = shuffle(indexed);
    const newAns = [];
    mixed.forEach((item, i) => { if (item.isRight) newAns.push(i); });
    return {
      ...q,
      options: mixed.map(x => x.text),
      answer: newAns
    };
  }

  function launchExam({ title, count = 65, matrix = null, chapters = null, fixedQuestions = null, durationMin = 70, poolMode = 'priority', shuffleOpts = true, instantMode = false }) {
    if (state.exam.timerId) { clearInterval(state.exam.timerId); state.exam.timerId = null; }

    let selected = [];
    if (fixedQuestions) {
      selected = shuffle(fixedQuestions);
    } else {
      const pool = filterPoolByMode(poolMode);
      const prioritizeCore = poolMode === 'priority';
      if (matrix) {
        const usedIds = new Set();
        for (const [ch, need] of Object.entries(matrix)) {
          const chPool = pool.filter(q => q.chapter === ch && !usedIds.has(q.id));
          const picked = pickQuestionsWeighted(chPool, need, prioritizeCore);
          picked.forEach(q => { usedIds.add(q.id); selected.push(q); });
        }
        // Top up if any chapter had fewer questions in e.g. "wrong" mode
        if (selected.length < count) {
          const rest = shuffle(pool.filter(q => !usedIds.has(q.id)));
          selected.push(...rest.slice(0, count - selected.length));
        }
        selected = shuffle(selected);
      } else {
        const chSet = new Set(chapters || LESSONS.map(l => l.id));
        const subPool = pool.filter(q => chSet.has(q.chapter));
        selected = pickQuestionsWeighted(subPool, Math.min(count, subPool.length), prioritizeCore);
      }
    }

    if (!selected.length) {
      alert('Không đủ câu hỏi phù hợp trong bộ lọc (ví dụ: bạn chưa có câu làm sai nào). Hãy chọn nguồn câu hỏi khác!');
      return;
    }

    const prepared = selected.map(q => prepareExamQuestion(q, shuffleOpts));
    state.exam.active = {
      title,
      questions: prepared,
      userAnswers: prepared.map(() => []),
      flags: new Set(),
      currentIdx: 0,
      scrollAll: false,
      instantMode,
      durationSec: durationMin * 60,
      remainingSec: durationMin * 60,
      startedAt: Date.now(),
      finished: false
    };
    state.exam.reviewFilter = 'all';

    $('#examViewToggle').textContent = '☰ Xem cả đề';
    renderExamView();
    startExamTimer();
  }

  function startExamTimer() {
    updateTimerDisplay();
    state.exam.timerId = setInterval(() => {
      const ex = state.exam.active;
      if (!ex || ex.finished) { clearInterval(state.exam.timerId); return; }
      ex.remainingSec--;
      updateTimerDisplay();
      if (ex.remainingSec <= 0) {
        clearInterval(state.exam.timerId);
        finalizeExam();
      }
    }, 1000);
  }

  function updateTimerDisplay() {
    const ex = state.exam.active;
    if (!ex) return;
    $('#examTimerText').textContent = fmtTime(ex.remainingSec);
    const box = $('#examTimerBox');
    box.classList.remove('warn', 'danger');
    if (ex.remainingSec <= 180) box.classList.add('danger');
    else if (ex.remainingSec <= 600) box.classList.add('warn');
  }

  function renderExamView() {
    const ex = state.exam.active;
    $('#exam-setup').classList.toggle('hidden', Boolean(ex));
    $('#exam-room').classList.toggle('hidden', !ex || ex.finished);
    $('#exam-result').classList.toggle('hidden', !ex || !ex.finished);
    if (!ex) {
      updateMatrixPreview();
    } else if (!ex.finished) {
      renderActiveExam();
    } else {
      renderExamResult();
    }
  }

  function renderActiveExam() {
    const ex = state.exam.active;
    const answeredCount = ex.userAnswers.filter(a => a.length > 0).length;
    $('#examTitleLive').textContent = ex.title;
    $('#examProgressPill').textContent = `${answeredCount} / ${ex.questions.length} câu`;
    $('#examFlagCount').textContent = `${ex.flags.size} gắn cờ`;

    // Palette
    $('#examPalette').innerHTML = ex.questions.map((_, i) => {
      const cls = [
        'pal-btn',
        ex.userAnswers[i].length > 0 ? 'answered' : '',
        ex.flags.has(i) ? 'flagged' : '',
        (!ex.scrollAll && i === ex.currentIdx) ? 'current' : ''
      ].filter(Boolean).join(' ');
      return `<button type="button" class="${cls}" data-pal="${i}">${i + 1}</button>`;
    }).join('');

    $$('[data-pal]').forEach(btn => btn.addEventListener('click', () => {
      const i = Number(btn.dataset.pal);
      ex.currentIdx = i;
      if (ex.scrollAll) {
        const el = document.getElementById(`exam-q-${i}`);
        if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      } else {
        renderActiveExam();
      }
    }));

    renderActiveExamQuestionArea();
  }

  function renderActiveExamQuestionArea() {
    const ex = state.exam.active;
    const indices = ex.scrollAll ? ex.questions.map((_, i) => i) : [ex.currentIdx];

    $('#examQuestionArea').innerHTML = indices.map(i => {
      const q = ex.questions[i];
      const lesson = LESSON_MAP[q.chapter] || LESSONS[0];
      const chosen = ex.userAnswers[i];
      const isMulti = q.answer.length > 1;
      const flagged = ex.flags.has(i);
      const showInstant = ex.instantMode && chosen.length > 0 && (!isMulti || chosen.length >= q.answer.length);

      const optsHtml = q.options.map((opt, oi) => {
        let cls = 'opt-btn';
        const isSel = chosen.includes(oi);
        if (showInstant) {
          if (q.answer.includes(oi)) cls += ' correct';
          else if (isSel) cls += ' wrong';
        } else if (isSel) {
          cls += ' selected';
        }
        return `
          <button type="button" class="${cls}" data-eopt="${i}:${oi}">
            <span class="opt-letter">${LETTERS[oi] || oi + 1}</span>
            <span>${esc(opt)}</span>
          </button>
        `;
      }).join('');

      return `
        <div class="q-card" id="exam-q-${i}" style="margin-bottom:1rem">
          <div class="q-head">
            <div class="q-badges">
              <span class="q-id">Câu ${i + 1} / ${ex.questions.length}</span>
              <span class="badge-ch" style="background:${lesson.accent}">${esc(lesson.code)}</span>
              ${isMulti ? `<span class="badge-multi">Chọn ${q.answer.length} đáp án</span>` : ''}
            </div>
            <button type="button" class="star-btn ${flagged ? 'starred' : ''}" data-eflag="${i}">
              ${flagged ? '🚩 Đã gắn cờ' : '⚑ Xem lại'}
            </button>
          </div>
          <div class="q-text">${esc(q.q)}</div>
          ${renderQuestionImages(q)}
          <div class="options-grid">${optsHtml}</div>
          ${showInstant ? `
            <div class="q-expl">
              <strong>Đáp án đúng: ${q.answer.map(x => LETTERS[x]).join(', ')}</strong>
              ${q.explanation ? `<div style="margin-top:0.35rem">${esc(q.explanation)}</div>` : ''}
            </div>
          ` : ''}
          ${!ex.scrollAll ? `
            <div class="exam-q-footer">
              <button type="button" class="btn btn-secondary btn-sm" id="examPrevQ" ${i === 0 ? 'disabled' : ''}>← Câu trước</button>
              <span class="muted">Mẹo: Dùng phím ← → và 1–4 để làm nhanh</span>
              <button type="button" class="btn btn-primary btn-sm" id="examNextQ" ${i === ex.questions.length - 1 ? 'disabled' : ''}>Câu tiếp theo →</button>
            </div>
          ` : ''}
        </div>
      `;
    }).join('');

    $$('[data-eopt]').forEach(btn => btn.addEventListener('click', () => {
      const [qi, oi] = btn.dataset.eopt.split(':').map(Number);
      selectExamOption(qi, oi);
    }));
    $$('[data-eflag]').forEach(btn => btn.addEventListener('click', () => {
      const qi = Number(btn.dataset.eflag);
      if (ex.flags.has(qi)) ex.flags.delete(qi); else ex.flags.add(qi);
      renderActiveExam();
    }));
    $('#examPrevQ')?.addEventListener('click', () => { if (ex.currentIdx > 0) { ex.currentIdx--; renderActiveExam(); } });
    $('#examNextQ')?.addEventListener('click', () => { if (ex.currentIdx < ex.questions.length - 1) { ex.currentIdx++; renderActiveExam(); } });
  }

  function selectExamOption(qi, oi) {
    const ex = state.exam.active;
    if (!ex || ex.finished) return;
    const q = ex.questions[qi];
    if (q.answer.length > 1) {
      const arr = ex.userAnswers[qi];
      const pos = arr.indexOf(oi);
      if (pos >= 0) arr.splice(pos, 1); else arr.push(oi);
    } else {
      ex.userAnswers[qi] = [oi];
    }
    renderActiveExam();
  }

  function requestSubmitExam() {
    const ex = state.exam.active;
    if (!ex || ex.finished) return;
    const unanswered = ex.userAnswers.filter(a => a.length === 0).length;
    $('#modalTitle').textContent = 'Xác nhận nộp bài thi?';
    $('#modalBody').innerHTML = unanswered > 0
      ? `Bạn còn <strong>${unanswered} câu chưa trả lời</strong> (thời gian còn lại: <strong>${fmtTime(ex.remainingSec)}</strong>). Bạn có chắc chắn muốn nộp bài ngay không?`
      : `Bạn đã hoàn thành toàn bộ <strong>${ex.questions.length} câu hỏi</strong>. Nộp bài để xem điểm và phân tích chi tiết ngay!`;
    $('#confirmModal').classList.remove('hidden');
  }

  function finalizeExam() {
    const ex = state.exam.active;
    if (!ex || ex.finished) return;
    ex.finished = true;
    if (state.exam.timerId) { clearInterval(state.exam.timerId); state.exam.timerId = null; }
    ex.elapsedSec = Math.max(1, ex.durationSec - ex.remainingSec);

    let correct = 0;
    ex.questions.forEach((q, idx) => {
      const sel = ex.userAnswers[idx];
      const ok = arraysEqual(sel, q.answer);
      if (ok) correct++;
      // Sync wrong/correct back into user study progress (mapped to original options if not shuffled, or just record bool)
      if (sel.length > 0) {
        const orig = QUESTIONS.find(o => o.id === q.id) || BKU_QUESTIONS.find(o => o.id === q.id);
        if (orig) {
          store.attempts[q.id] = { selected: ok ? orig.answer : [0], correct: ok };
        }
      }
    });

    ex.correctCount = correct;
    ex.score10 = (correct / ex.questions.length) * 10;

    store.examHistory.unshift({
      date: new Date().toLocaleString('vi-VN', { hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit' }),
      title: ex.title,
      score10: ex.score10,
      correct,
      total: ex.questions.length,
      durationSec: ex.elapsedSec
    });
    store.examHistory = store.examHistory.slice(0, 20);
    saveStore();

    renderExamView();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function renderExamResult() {
    const ex = state.exam.active;
    const total = ex.questions.length;
    const wrong = ex.questions.filter((q, i) => ex.userAnswers[i].length > 0 && !arraysEqual(ex.userAnswers[i], q.answer)).length;
    const blank = ex.userAnswers.filter(a => a.length === 0).length;
    const pass = ex.score10 >= 5;
    const gradeText = ex.score10 >= 8.5 ? 'Xuất sắc (A)' : ex.score10 >= 7 ? 'Khá – Giỏi (B)' : ex.score10 >= 5 ? 'Đạt yêu cầu (C/D)' : 'Cần ôn tập thêm';

    $('#resultHero').innerHTML = `
      <div class="score-ring ${pass ? 'pass' : 'fail'}">
        <div>
          <div class="score-big mono">${ex.score10.toFixed(2)}</div>
          <div class="score-sub">thang 10 điểm</div>
        </div>
      </div>
      <div>
        <div class="pill" style="margin-bottom:0.45rem">${esc(ex.title)}</div>
        <h2 style="margin:0 0 0.35rem">${gradeText}</h2>
        <p class="muted" style="margin:0">Hoàn thành trong <strong>${fmtTime(ex.elapsedSec)}</strong> / ${fmtTime(ex.durationSec)}.</p>
        <div class="result-stats-row">
          <span class="pill" style="color:var(--success);border-color:var(--success-border);background:var(--success-soft)">✓ Đúng: ${ex.correctCount}/${total}</span>
          <span class="pill" style="color:var(--danger);border-color:var(--danger-border);background:var(--danger-soft)">✕ Sai: ${wrong}</span>
          <span class="pill">○ Bỏ trống: ${blank}</span>
        </div>
      </div>
    `;

    // Chapter breakdown
    const byCh = {};
    ex.questions.forEach((q, i) => {
      if (!byCh[q.chapter]) byCh[q.chapter] = { total: 0, ok: 0 };
      byCh[q.chapter].total++;
      if (arraysEqual(ex.userAnswers[i], q.answer)) byCh[q.chapter].ok++;
    });

    $('#resultChapterBars').innerHTML = LESSONS.filter(l => byCh[l.id]).map(l => {
      const st = byCh[l.id];
      const pct = Math.round((st.ok / st.total) * 100);
      const color = pct >= 75 ? 'var(--success)' : pct >= 50 ? 'var(--warning)' : 'var(--danger)';
      return `
        <div class="cbar-row">
          <strong>${esc(l.code)}: ${esc(l.shortTitle)}</strong>
          <div class="cbar-track"><div class="cbar-fill" style="width:${pct}%;background:${color}"></div></div>
          <span class="mono" style="text-align:right">${st.ok}/${st.total} (${pct}%)</span>
          <button class="btn btn-xs btn-secondary" data-res-study="${l.id}">Ôn chương này</button>
        </div>
      `;
    }).join('');

    $$('[data-res-study]').forEach(btn => btn.addEventListener('click', () => {
      state.study.chapter = btn.dataset.resStudy;
      navigate('study');
    }));

    renderExamResultReview();
  }

  function renderExamResultReview() {
    const ex = state.exam.active;
    const f = state.exam.reviewFilter;
    const items = ex.questions.map((q, i) => {
      const sel = ex.userAnswers[i];
      const ok = arraysEqual(sel, q.answer);
      const blank = sel.length === 0;
      return { q, i, sel, ok, blank };
    }).filter(it => {
      if (f === 'wrong') return !it.ok && !it.blank;
      if (f === 'unanswered') return it.blank;
      if (f === 'correct') return it.ok;
      return true;
    });

    if (!items.length) {
      $('#resultReviewList').innerHTML = `<div class="card"><p class="muted" style="text-align:center">Không có câu hỏi nào trong mục này.</p></div>`;
      return;
    }

    $('#resultReviewList').innerHTML = items.map(({ q, i, sel, ok, blank }) => {
      const lesson = LESSON_MAP[q.chapter] || LESSONS[0];
      const statusBadge = ok
        ? `<span class="pill" style="color:var(--success);background:var(--success-soft);border-color:var(--success-border)">✓ Đúng</span>`
        : blank
          ? `<span class="pill">○ Chưa chọn</span>`
          : `<span class="pill" style="color:var(--danger);background:var(--danger-soft);border-color:var(--danger-border)">✕ Sai</span>`;

      const optsHtml = q.options.map((opt, oi) => {
        let cls = 'opt-btn';
        if (q.answer.includes(oi)) cls += ' correct';
        else if (sel.includes(oi)) cls += ' wrong';
        return `
          <div class="${cls}" style="cursor:default">
            <span class="opt-letter">${LETTERS[oi] || oi + 1}</span>
            <span>${esc(opt)}</span>
          </div>
        `;
      }).join('');

      return `
        <div class="q-card">
          <div class="q-head">
            <div class="q-badges">
              <span class="q-id">Câu ${i + 1} • ${q.id}</span>
              <span class="badge-ch" style="background:${lesson.accent}">${esc(lesson.code)}</span>
              ${statusBadge}
            </div>
            <span class="badge-src">${esc(q.source)}</span>
          </div>
          <div class="q-text">${esc(q.q)}</div>
          ${renderQuestionImages(q)}
          <div class="options-grid">${optsHtml}</div>
          <div class="q-expl">
            <strong>Đáp án đúng: ${q.answer.map(x => LETTERS[x]).join(', ')}</strong>
            ${q.explanation ? `<div style="margin-top:0.35rem">${esc(q.explanation)}</div>` : ''}
          </div>
        </div>
      `;
    }).join('');
  }

  // =========================================================================
  // BOOTSTRAP
  // =========================================================================
  function init() {
    applyTheme(store.theme || 'light');
    $('#themeToggle').addEventListener('click', () => applyTheme(store.theme === 'dark' ? 'light' : 'dark'));

    $$('[data-nav]').forEach(el => el.addEventListener('click', e => {
      e.preventDefault();
      navigate(el.dataset.nav);
    }));
    $('#heroStartExam').addEventListener('click', () => navigate('exam'));
    $('#clearHistoryBtn').addEventListener('click', () => {
      store.examHistory = [];
      saveStore();
      renderDashboard();
    });

    // Global image click-to-zoom lightbox
    document.addEventListener('click', e => {
      const img = e.target.closest('[data-zoom-img]');
      if (img) openLightbox(img.dataset.zoomImg);
    });
    $('#lightboxClose').addEventListener('click', closeLightbox);
    $('#imgLightbox').addEventListener('click', e => {
      if (e.target.id === 'imgLightbox') closeLightbox();
    });
    document.addEventListener('keydown', e => {
      if (e.key === 'Escape') closeLightbox();
    });

    initBankStatic();
    initBkuStatic();
    initExamStatic();
    renderDashboard();
  }

  document.addEventListener('DOMContentLoaded', init);
})();
