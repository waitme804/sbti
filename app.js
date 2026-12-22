/* SBTI · 大脑使用说明书 —— 交互与计分 */

(function () {
  'use strict';

  const TYPES = window.SBTI_TYPES;
  const QUESTIONS = window.SBTI_QUESTIONS;
  const META = window.SBTI_META;
  const STORAGE_DRAFT = 'sbti_draft_v1';
  const STORAGE_LAST = 'sbti_last_v1';
  const QUIZ_COUNT = QUESTIONS.filter((q) => q.kind === 'quiz').length;
  const STYLE_COUNT = QUESTIONS.filter((q) => q.kind === 'style').length;
  const RADAR_KEYS = ['logic', 'number', 'verbal', 'pattern', 'imagination'];
  const CAT_LABELS = {
    logic: '逻辑推理',
    number: '数字敏感',
    verbal: '语言理解',
    pattern: '模式识别',
    style: '脑回路'
  };

  const app = document.getElementById('app');
  const toastEl = document.getElementById('toast');
  const state = {
    view: 'home',
    draft: null,
    result: null,
    questionStartedAt: 0,
    advancing: false,
    advanceTimer: null,
    analysisTimer: null,
    analysisEndTimer: null,
    posterBlobUrl: null,
    lastFocused: null,
    toastTimer: null
  };

  // ---------- 基础工具 ----------

  function escapeHTML(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function clamp(num, min, max) {
    return Math.max(min, Math.min(max, num));
  }

  function sanitizeName(raw) {
    return String(raw == null ? '' : raw)
      .replace(/[\u0000-\u001f\u007f]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 16);
  }

  function readJSON(key) {
    try {
      const raw = window.localStorage.getItem(key);
      return raw ? JSON.parse(raw) : null;
    } catch (err) {
      return null;
    }
  }

  function writeJSON(key, value) {
    try {
      window.localStorage.setItem(key, JSON.stringify(value));
    } catch (err) {
      // 无痕模式或存储已满时，测试照常进行。
    }
  }

  function removeKey(key) {
    try {
      window.localStorage.removeItem(key);
    } catch (err) {
      // 忽略存储异常。
    }
  }

  function loadDraft() {
    const draft = readJSON(STORAGE_DRAFT);
    if (!draft || typeof draft !== 'object' || !draft.answers || typeof draft.answers !== 'object') {
      return null;
    }
    draft.nickname = sanitizeName(draft.nickname);
    draft.index = clamp(Number(draft.index) || 0, 0, QUESTIONS.length - 1);
    draft.times = draft.times && typeof draft.times === 'object' ? draft.times : {};
    draft.startedAt = Number(draft.startedAt) || Date.now();
    return draft;
  }

  function saveDraft() {
    if (state.draft) {
      writeJSON(STORAGE_DRAFT, state.draft);
    }
  }

  function loadLastResult() {
    const result = readJSON(STORAGE_LAST);
    if (!result || typeof result !== 'object' || !TYPES[result.typeId]) {
      return null;
    }
    const clean = normalizeResult(result);
    return clean;
  }

  function saveLastResult(result) {
    writeJSON(STORAGE_LAST, result);
  }

  function normalizeResult(raw) {
    const type = TYPES[raw.typeId];
    const radarRaw = raw.radar && typeof raw.radar === 'object' ? raw.radar : {};
    const radar = {};
    RADAR_KEYS.forEach((key) => {
      radar[key] = clamp(Math.round(Number(radarRaw[key]) || 50), 0, 100);
    });
    const score = clamp(Math.round(Number(raw.score) || 0), 0, 200);
    return {
      typeId: type.id,
      score: score,
      tier: tierForScore(score),
      radar: radar,
      correctCount: clamp(Math.round(Number(raw.correctCount) || 0), 0, QUIZ_COUNT),
      speedBonus: clamp(Math.round(Number(raw.speedBonus) || 0), 0, META.maxSpeedBonus),
      durationSec: clamp(Math.round(Number(raw.durationSec) || 0), 0, 86400),
      name: sanitizeName(raw.name),
      shared: Boolean(raw.shared),
      mistakes: Array.isArray(raw.mistakes) ? raw.mistakes : [],
      createdAt: Number(raw.createdAt) || Date.now()
    };
  }

  function tierForScore(score) {
    if (score >= 140) return '脑力溢出，建议加装散热器';
    if (score >= 128) return '建议查查是不是偷偷装了插件';
    if (score >= 115) return '逻辑在线，适合当群军师';
    if (score >= 102) return '正常人，偶尔灵光一闪';
    if (score >= 88) return '大脑今天有点想休假';
    return '大脑可能正在后台更新';
  }

  function formatDuration(seconds) {
    const s = Math.max(0, Math.round(Number(seconds) || 0));
    const mm = Math.floor(s / 60);
    const ss = s % 60;
    return mm > 0 ? `${mm} 分 ${String(ss).padStart(2, '0')} 秒` : `${ss} 秒`;
  }

  function showToast(message) {
    if (!toastEl) return;
    toastEl.textContent = message;
    toastEl.classList.add('show');
    window.clearTimeout(state.toastTimer);
    state.toastTimer = window.setTimeout(() => toastEl.classList.remove('show'), 2200);
  }

  function clearTransientTimers() {
    window.clearTimeout(state.advanceTimer);
    state.advanceTimer = null;
    window.clearInterval(state.analysisTimer);
    state.analysisTimer = null;
    window.clearTimeout(state.analysisEndTimer);
    state.analysisEndTimer = null;
    state.advancing = false;
  }

  function setURL(url) {
    try {
      window.history.replaceState(null, '', url);
    } catch (err) {
      // 某些本地文件环境会限制 history API。
    }
  }

  // ---------- 首页 ----------

  function homeTemplate() {
    const draft = loadDraft();
    const last = loadLastResult();
    const draftCount = draft ? Object.keys(draft.answers).length : 0;
    const lastType = last ? TYPES[last.typeId] : null;
    const typeChips = Object.values(TYPES)
      .map(
        (t) =>
          `<span class="type-chip" style="--chip:${t.accent}"><span class="type-chip-emoji">${t.emoji}</span>${
            t.hidden ? `隐藏款 · ${escapeHTML(t.name)}` : escapeHTML(t.name)
          }</span>`
      )
      .join('');

    return `
      <header class="site-header">
        <button type="button" class="brand" data-action="home" aria-label="返回首页">
          <span class="brand-mark">SBTI</span>
          <span class="brand-sub">大脑使用说明书</span>
        </button>
        <span class="top-pill">朋友局 · 娱乐版</span>
      </header>

      <main class="home-main">
        <section class="hero" aria-labelledby="hero-title">
          <div class="hero-copy">
            <p class="eyebrow"><span class="eyebrow-dot"></span>SILLY BRAIN TYPE INDICATOR · EST. 2026</p>
            <h1 id="hero-title">你的脑子<br><span class="marker">到底怎么转</span>？</h1>
            <p class="hero-lead">20 道题，约 5 分钟。测出你的脑型、脑力值，还有你在群里的精准定位。</p>

            <div class="start-box">
              <label class="input-label" for="nickname">先报个名 <span>（选填，最多 16 字）</span></label>
              <div class="start-row">
                <input id="nickname" class="nickname-input" type="text" maxlength="16" autocomplete="nickname"
                  placeholder="比如：群草小李" value="${escapeHTML(draft ? draft.nickname : '')}" aria-label="群昵称，选填">
                <button type="button" id="startBtn" class="btn btn-primary btn-start">
                  <span>${draftCount > 0 ? '重新开始' : '开始测测'}</span>
                  <span class="btn-arrow" aria-hidden="true">→</span>
                </button>
              </div>
              ${
                draftCount > 0
                  ? `<div class="draft-bar">
                      <span class="draft-text">上次做到第 <strong>${Math.min(draftCount + 1, QUESTIONS.length)}</strong> / ${QUESTIONS.length} 题，还没交卷</span>
                      <span class="draft-actions">
                        <button type="button" id="resumeBtn" class="mini-btn dark">继续做</button>
                        <button type="button" id="restartBtn" class="mini-btn">重新来</button>
                      </span>
                    </div>`
                  : ''
              }
            </div>

            <div class="meta-row" aria-label="测试特点">
              <span><strong>20</strong> 道题</span>
              <span><strong>5</strong> 分钟左右</span>
              <span><strong>8+2</strong> 种脑型</span>
              <span>不用登录</span>
            </div>

            ${
              lastType
                ? `<button type="button" id="lastResultBtn" class="last-result-link">
                    <span class="last-result-icon">${lastType.emoji}</span>
                    <span>查看上次结果：<strong>${escapeHTML(lastType.name)}</strong></span>
                    <span class="last-result-score">${last.score} 分</span>
                    <span aria-hidden="true">↗</span>
                  </button>`
                : ''
            }

            <p class="hero-quip">MBTI 看你是谁，<strong>SBTI 看你的脑子怎么转。</strong></p>
          </div>
          <div class="hero-art-wrap">${heroArt()}</div>
        </section>

        <section class="ticker-section" aria-label="可能测出的脑型">
          <div class="section-mini-title"><span>10 种脑型，总有一款像你朋友</span><span class="tiny-stars" aria-hidden="true">✦ ✦ ✦</span></div>
          <div class="type-ticker">
            <div class="type-ticker-track">${typeChips}${typeChips}</div>
          </div>
        </section>

        <section class="steps-section" aria-labelledby="steps-title">
          <div class="section-heading">
            <p class="eyebrow"><span class="eyebrow-dot"></span>HOW IT WORKS</p>
            <h2 id="steps-title">三步，把你的脑子<br>送进群聊显微镜</h2>
          </div>
          <div class="steps-grid">
            <article class="step-card step-one">
              <span class="step-no">01</span>
              <div class="step-icon" aria-hidden="true">⚡</div>
              <h3>凭第一反应选</h3>
              <p>别想太久，第一反应通常最像你。遇到标准题就认真算，遇到脑回路题就选最顺眼的。</p>
            </article>
            <article class="step-card step-two">
              <span class="step-no">02</span>
              <div class="step-icon" aria-hidden="true">🧠</div>
              <h3>算出脑力和脑型</h3>
              <p>13 道轻量题加 7 道灵魂选择题，最后给你一份脑力值、五维雷达和专属脑型报告。</p>
            </article>
            <article class="step-card step-three">
              <span class="step-no">03</span>
              <div class="step-icon" aria-hidden="true">📸</div>
              <h3>生成结果图发群里</h3>
              <p>一张适合晒群的结果海报，再加一段现成分享文案。到底谁最像“厕所里的沉思者”，一目了然。</p>
            </article>
          </div>
        </section>

        <section class="play-note">
          <span class="play-note-sticker">PLAY<br>FAIR</span>
          <div>
            <h2>先叠个甲：图一乐，别较真</h2>
            <p>脑力值只是个游戏化的趣味分数，脑型也不是科学人格分类。它适合用来互相吐槽、找共同点、选出群里的首席显眼包；真要测智商或者做学业、招聘判断，请去找专业测评。</p>
          </div>
        </section>
      </main>

      <footer class="site-footer">
        <p><strong>SBTI</strong> · 大脑使用说明书 <span>v${META.version}</span></p>
        <p>答案只存在你的浏览器里，不会上传给任何人。</p>
      </footer>
    `;
  }

  function heroArt() {
    return `
      <div class="hero-art" aria-hidden="true">
        <div class="hero-sun"></div>
        <div class="hero-blob"></div>
        <svg class="brain-illustration" viewBox="0 0 360 320" fill="none" xmlns="http://www.w3.org/2000/svg">
          <path d="M180 79C157 47 105 50 92 93C57 98 45 139 66 165C39 194 55 243 99 242C112 278 160 280 180 252C200 280 248 278 261 242C305 243 321 194 294 165C315 139 303 98 268 93C255 50 203 47 180 79Z" fill="#D7FF3F" stroke="#181818" stroke-width="7" stroke-linejoin="round"/>
          <path d="M180 80V252" stroke="#181818" stroke-width="6" stroke-linecap="round"/>
          <path d="M123 114C145 104 158 117 151 134C143 152 165 159 174 146" stroke="#181818" stroke-width="5.5" stroke-linecap="round"/>
          <path d="M237 114C215 104 202 117 209 134C217 152 195 159 186 146" stroke="#181818" stroke-width="5.5" stroke-linecap="round"/>
          <path d="M91 178C111 164 128 184 119 203C113 216 103 214 98 205" stroke="#181818" stroke-width="5.5" stroke-linecap="round"/>
          <path d="M269 178C249 164 232 184 241 203C247 216 257 214 262 205" stroke="#181818" stroke-width="5.5" stroke-linecap="round"/>
          <ellipse cx="143" cy="190" rx="10" ry="14" fill="#181818"/>
          <ellipse cx="217" cy="190" rx="10" ry="14" fill="#181818"/>
          <circle cx="147" cy="185" r="4" fill="#fff"/>
          <circle cx="221" cy="185" r="4" fill="#fff"/>
          <path d="M160 222C170 234 190 234 200 222" stroke="#181818" stroke-width="6" stroke-linecap="round"/>
          <path d="M180 79C179 60 190 48 207 42" stroke="#181818" stroke-width="6" stroke-linecap="round"/>
          <path d="M207 42L215 27L223 42L239 43L227 54L231 70L215 62L200 70L205 54Z" fill="#FF8FA3" stroke="#181818" stroke-width="4.5" stroke-linejoin="round"/>
          <path d="M62 97C42 85 34 107 48 115C62 123 75 113 69 99" fill="#7CC8FF" stroke="#181818" stroke-width="5" stroke-linejoin="round"/>
          <path d="M298 142C318 133 329 155 314 163C300 170 287 159 294 145" fill="#FF9BDB" stroke="#181818" stroke-width="5" stroke-linejoin="round"/>
        </svg>
        <div class="float-tag tag-a">逻辑 +1</div>
        <div class="float-tag tag-b">脑洞 ↑↑</div>
        <div class="float-tag tag-c">请勿当真</div>
        <div class="float-tag tag-d">?</div>
      </div>
    `;
  }

  function renderHome() {
    clearTransientTimers();
    closePoster(true);
    state.view = 'home';
    state.draft = loadDraft();
    state.result = null;
    document.body.className = 'view-home';
    document.title = META.title;
    setURL(window.location.pathname);
    app.innerHTML = homeTemplate();

    const startBtn = document.getElementById('startBtn');
    const nicknameInput = document.getElementById('nickname');
    const resumeBtn = document.getElementById('resumeBtn');
    const restartBtn = document.getElementById('restartBtn');
    const lastResultBtn = document.getElementById('lastResultBtn');

    startBtn.addEventListener('click', () => {
      const nickname = sanitizeName(nicknameInput.value);
      const existing = loadDraft();
      if (existing && Object.keys(existing.answers).length > 0) {
        const ok = window.confirm('上次还没做完，重新开始会清空已有进度，继续吗？');
        if (!ok) return;
      }
      beginNewTest(nickname);
    });

    nicknameInput.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        startBtn.click();
      }
    });

    if (resumeBtn) {
      resumeBtn.addEventListener('click', () => {
        const draft = loadDraft();
        if (!draft) {
          beginNewTest('');
          return;
        }
        if (nicknameInput.value.trim()) {
          draft.nickname = sanitizeName(nicknameInput.value);
          state.draft = draft;
          saveDraft();
        }
        state.draft = draft;
        renderQuestion(true);
      });
    }

    if (restartBtn) {
      restartBtn.addEventListener('click', () => {
        const ok = window.confirm('清空上次进度，从第一题重新开始？');
        if (ok) beginNewTest(sanitizeName(nicknameInput.value));
      });
    }

    if (lastResultBtn) {
      lastResultBtn.addEventListener('click', () => {
        const last = loadLastResult();
        if (last) {
          last.shared = false;
          renderResult(last);
        }
      });
    }

    window.scrollTo(0, 0);
  }

  function beginNewTest(nickname) {
    clearTransientTimers();
    state.draft = {
      nickname: sanitizeName(nickname),
      answers: {},
      times: {},
      index: 0,
      startedAt: Date.now()
    };
    saveDraft();
    setURL(window.location.pathname);
    renderQuestion(true);
  }

  // ---------- 答题 ----------

  function currentQuestion() {
    return QUESTIONS[state.draft.index];
  }

  function renderQuestion(isNewQuestion) {
    if (!state.draft) {
      renderHome();
      return;
    }
    closePoster(true);
    if (isNewQuestion) {
      clearTransientTimers();
      state.advancing = false;
    }
    state.view = 'quiz';
    document.body.className = 'view-quiz';
    document.title = `${state.draft.index + 1} / ${QUESTIONS.length} · SBTI`;
    const q = currentQuestion();
    const selected = state.draft.answers[q.id];
    const isStyle = q.kind === 'style';
    const tag = isStyle ? '脑回路题' : CAT_LABELS[q.cat];
    const percent = Math.round(((state.draft.index + 1) / QUESTIONS.length) * 100);
    const optionsHTML = q.options
      .map((option, i) => {
        const text = isStyle ? option.text : option;
        let cls = 'option';
        if (selected === i) cls += ' is-selected';
        if (!isStyle && selected !== undefined) {
          if (i === q.answer) cls += ' is-correct';
          if (selected === i && selected !== q.answer) cls += ' is-wrong';
          if (selected === i && selected === q.answer) cls += ' is-right';
        }
        const mark =
          !isStyle && selected !== undefined && i === q.answer
            ? '<span class="option-result" aria-label="正确答案">✓</span>'
            : selected === i && !isStyle
              ? '<span class="option-result" aria-label="你的选择">✕</span>'
              : isStyle && selected === i
                ? '<span class="option-result">●</span>'
                : '';
        return `
          <button type="button" class="${cls}" data-option="${i}" ${selected !== undefined ? 'aria-pressed="true"' : ''}>
            <span class="option-key">${'ABCD'[i]}</span>
            <span class="option-text">${escapeHTML(text)}</span>
            ${mark}
          </button>
        `;
      })
      .join('');

    app.innerHTML = `
      <header class="site-header site-header-quiz">
        <button type="button" class="brand brand-small" data-action="home" aria-label="保存进度并返回首页">
          <span class="brand-mark">SBTI</span>
          <span class="brand-sub">大脑使用说明书</span>
        </button>
        <span class="top-pill">${state.draft.index + 1} / ${QUESTIONS.length}</span>
      </header>
      <main class="quiz-main">
        <div class="progress-row">
          <div class="progress-track" role="progressbar" aria-valuemin="0" aria-valuemax="${QUESTIONS.length}" aria-valuenow="${state.draft.index + 1}" aria-label="答题进度">
            <div class="progress-fill" style="width:${percent}%"></div>
          </div>
          <span class="progress-percent">${percent}%</span>
        </div>

        <section class="quiz-card ${isStyle ? 'quiz-card-style' : 'quiz-card-quiz'}" aria-labelledby="question-title">
          <div class="quiz-meta">
            <span class="question-tag ${isStyle ? 'tag-style' : ''}">${tag}</span>
            ${isStyle ? '<span class="no-wrong-note">没有标准答案，选最像你的</span>' : '<span class="score-note">答对能加脑力值</span>'}
          </div>
          <h1 class="question-title" id="question-title">${escapeHTML(q.prompt)}</h1>
          ${q.display ? `<div class="sequence-display" aria-label="题目序列">${escapeHTML(q.display)}</div>` : ''}
          <div class="options" role="group" aria-label="选项">
            ${optionsHTML}
          </div>
          <div class="quiz-feedback" id="quizFeedback" aria-live="polite"></div>
        </section>

        <div class="quiz-footer">
          <button type="button" id="backBtn" class="btn-text" ${state.draft.index === 0 ? 'hidden' : ''}>← 上一题</button>
          <span class="quiz-foot-hint">${isStyle ? '别想太久，第一反应最像你' : '选错了也没关系，后面有错题本'}</span>
        </div>
      </main>
    `;

    if (isNewQuestion) {
      state.questionStartedAt = performance.now();
    }

    const optionButtons = Array.prototype.slice.call(app.querySelectorAll('[data-option]'));
    optionButtons.forEach((btn) => {
      btn.addEventListener('click', () => selectOption(Number(btn.getAttribute('data-option'))));
    });

    const backBtn = document.getElementById('backBtn');
    if (backBtn) {
      backBtn.addEventListener('click', goBackQuestion);
    }
    const brandBtn = app.querySelector('[data-action="home"]');
    if (brandBtn) brandBtn.addEventListener('click', leaveQuizToHome);

    window.scrollTo(0, 0);
  }

  function selectOption(optionIndex) {
    if (state.advancing || state.view !== 'quiz' || !state.draft) return;
    const q = currentQuestion();
    if (!q || optionIndex < 0 || optionIndex >= q.options.length) return;

    const elapsed = clamp((performance.now() - state.questionStartedAt) / 1000, 0.1, 180);
    state.draft.answers[q.id] = optionIndex;
    state.draft.times[q.id] = Math.round(elapsed * 10) / 10;
    saveDraft();
    state.advancing = true;
    renderQuestion(false);

    const isCorrect = q.kind === 'quiz' && optionIndex === q.answer;
    const delay = q.kind === 'style' ? 260 : isCorrect ? 620 : 880;

    if (q.kind === 'quiz') {
      const feedback = document.getElementById('quizFeedback');
      if (feedback) {
        feedback.textContent = isCorrect ? '✓ 命中！脑力值正在到账' : `✕ 差一点，正确答案是 ${'ABCD'[q.answer]}`;
        feedback.className = `quiz-feedback show ${isCorrect ? 'feedback-good' : 'feedback-bad'}`;
      }
    }

    state.advanceTimer = window.setTimeout(() => {
      state.advanceTimer = null;
      if (!state.draft || state.view !== 'quiz') return;
      state.advancing = false;
      if (state.draft.index >= QUESTIONS.length - 1) {
        finishTest();
      } else {
        state.draft.index += 1;
        saveDraft();
        renderQuestion(true);
      }
    }, delay);
  }

  function goBackQuestion() {
    if (state.advancing || !state.draft) return;
    if (state.draft.index <= 0) return;
    clearTransientTimers();
    state.draft.index -= 1;
    saveDraft();
    renderQuestion(true);
  }

  function leaveQuizToHome() {
    if (!state.draft) {
      renderHome();
      return;
    }
    clearTransientTimers();
    const q = currentQuestion();
    if (q && state.draft.answers[q.id] !== undefined && state.draft.index < QUESTIONS.length - 1) {
      state.draft.index += 1;
    }
    saveDraft();
    renderHome();
  }

  // ---------- 计分与结果 ----------

  function computeResult(draft) {
    let weightedCorrect = 0;
    let totalWeight = 0;
    let correctCount = 0;
    const catTotals = { logic: 0, number: 0, verbal: 0, pattern: 0 };
    const catCorrect = { logic: 0, number: 0, verbal: 0, pattern: 0 };
    const quizTimes = [];
    const mistakes = [];

    QUESTIONS.forEach((q) => {
      const chosen = draft.answers[q.id];
      if (q.kind === 'quiz') {
        totalWeight += q.weight;
        catTotals[q.cat] += q.weight;
        quizTimes.push(Number(draft.times[q.id]) || 0);
        if (chosen === q.answer) {
          weightedCorrect += q.weight;
          correctCount += 1;
          catCorrect[q.cat] += q.weight;
        } else {
          mistakes.push({ questionId: q.id, chosen: chosen === undefined ? -1 : chosen });
        }
      }
    });

    let mind = 0;
    let pace = 0;
    let mode = 0;
    let divergent = 0;
    let toilet = 0;
    let sophist = 0;
    const styleQuestions = QUESTIONS.filter((q) => q.kind === 'style');

    styleQuestions.forEach((q) => {
      const chosen = draft.answers[q.id];
      const opt = q.options[chosen];
      if (!opt) return;
      mind += opt.v[0];
      pace += opt.v[1];
      mode += opt.v[2];
      if (opt.v[2] < 0) divergent += 1;
      toilet += Number(opt.toilet) || 0;
      sophist += Number(opt.sophist) || 0;
    });

    const accuracy = totalWeight > 0 ? weightedCorrect / totalWeight : 0;
    let typeId;
    if (sophist >= 5 && accuracy >= 0.45) {
      typeId = 'sophist';
    } else if (toilet >= 4) {
      typeId = 'toiletThinker';
    } else {
      const mindKey = mind > 0 ? 'R' : 'I';
      const paceKey = pace > 0 ? 'F' : 'D';
      const modeKey = mode > 0 ? 'C' : 'V';
      const code = mindKey + paceKey + modeKey;
      const map = {
        RFC: 'calculator',
        RDC: 'microscope',
        RFV: 'mouthKing',
        RDV: 'slackerStrategist',
        IFC: 'intuitionSniper',
        IDC: 'nightPhilosopher',
        IFV: 'happyCenterpiece',
        IDV: 'ideaEngine'
      };
      typeId = map[code];
    }

    const positiveQuizTimes = quizTimes.filter((t) => t > 0);
    const avgQuizTime = positiveQuizTimes.length
      ? positiveQuizTimes.reduce((a, b) => a + b, 0) / positiveQuizTimes.length
      : 8;
    const speedBonus = clamp(
      Math.round(META.maxSpeedBonus * (1 - avgQuizTime / 15)),
      0,
      META.maxSpeedBonus
    );
    const accuracyPoints = Math.round(META.accuracyPoints * accuracy);
    const score = clamp(META.baseScore + accuracyPoints + speedBonus, 60, 150);

    const norm = (ratio) => clamp(Math.round(25 + 75 * clamp(ratio, 0, 1)), 0, 100);
    const radar = {
      logic: norm(catTotals.logic ? catCorrect.logic / catTotals.logic : 0),
      number: norm(catTotals.number ? catCorrect.number / catTotals.number : 0),
      verbal: norm(catTotals.verbal ? catCorrect.verbal / catTotals.verbal : 0),
      pattern: norm(catTotals.pattern ? catCorrect.pattern / catTotals.pattern : 0),
      imagination: norm(styleQuestions.length ? divergent / styleQuestions.length : 0)
    };

    const durationSec = Math.round(
      QUESTIONS.reduce((sum, q) => sum + (Number(draft.times[q.id]) || 0), 0)
    );

    return {
      typeId: typeId,
      score: score,
      tier: tierForScore(score),
      radar: radar,
      correctCount: correctCount,
      speedBonus: speedBonus,
      durationSec: Math.max(1, durationSec),
      name: sanitizeName(draft.nickname),
      shared: false,
      mistakes: mistakes,
      createdAt: Date.now(),
      // 仅用于调试与复盘，不放进分享链接。
      _debug: { mind: mind, pace: pace, mode: mode, toilet: toilet, sophist: sophist, accuracy: accuracy }
    };
  }

  function finishTest() {
    if (!state.draft) return;
    clearTransientTimers();
    const result = computeResult(state.draft);
    saveLastResult(result);
    removeKey(STORAGE_DRAFT);
    state.draft = null;
    renderAnalysis(result);
  }

  function renderAnalysis(result) {
    state.view = 'analysis';
    document.body.className = 'view-analysis';
    document.title = '正在扫描脑回路… · SBTI';
    const steps = ['读取脑电波', '检查逻辑漏洞', '定位群内人设', '生成脑型报告'];
    app.innerHTML = `
      <header class="site-header site-header-quiz">
        <span class="brand brand-small">
          <span class="brand-mark">SBTI</span>
          <span class="brand-sub">大脑使用说明书</span>
        </span>
      </header>
      <main class="analysis-main">
        <div class="analysis-orb-wrap" aria-hidden="true">
          <div class="analysis-ring ring-one"></div>
          <div class="analysis-ring ring-two"></div>
          <div class="analysis-orb">🧠</div>
        </div>
        <p class="eyebrow analysis-eyebrow"><span class="eyebrow-dot"></span>SCANNING YOUR BRAIN</p>
        <h1 class="analysis-title">正在扫描<br>你的脑回路…</h1>
        <p class="analysis-sub">别动，它好像发现了什么不得了的东西。</p>
        <div class="analysis-steps" id="analysisSteps">
          ${steps.map((s, i) => `<div class="analysis-step" data-step="${i}"><span class="step-dot"></span>${s}</div>`).join('')}
        </div>
      </main>
    `;
    window.scrollTo(0, 0);

    let current = 0;
    const stepEls = Array.prototype.slice.call(document.querySelectorAll('.analysis-step'));
    function activateStep(index) {
      stepEls.forEach((el, i) => {
        el.classList.toggle('active', i === index);
        el.classList.toggle('done', i < index);
      });
    }
    activateStep(0);

    state.analysisTimer = window.setInterval(() => {
      current += 1;
      if (current < steps.length) {
        activateStep(current);
      }
    }, 420);

    state.analysisEndTimer = window.setTimeout(() => {
      window.clearInterval(state.analysisTimer);
      state.analysisTimer = null;
      state.analysisEndTimer = null;
      state.result = result;
      renderResult(result);
    }, 1900);
  }

  function buildRadarSVG(radar, accent) {
    const cx = 180;
    const cy = 178;
    const R = 104;
    const keys = RADAR_KEYS;
    const labels = keys.map((k) => META.categories[k]);
    const point = (index, radius) => {
      const angle = -Math.PI / 2 + (index * Math.PI * 2) / keys.length;
      return [cx + Math.cos(angle) * radius, cy + Math.sin(angle) * radius];
    };
    const polygon = (radius) =>
      keys.map((_, i) => point(i, radius).map((n) => n.toFixed(1)).join(',')).join(' ');

    const grids = [0.25, 0.5, 0.75, 1]
      .map(
        (level) =>
          `<polygon points="${polygon(R * level)}" fill="${
            level === 1 ? 'rgba(255,255,255,.45)' : 'none'
          }" stroke="rgba(24,24,24,${level === 1 ? 0.28 : 0.14})" stroke-width="${level === 1 ? 2 : 1.2}"/>`
      )
      .join('');

    const axes = keys
      .map((_, i) => {
        const [x, y] = point(i, R);
        return `<line x1="${cx}" y1="${cy}" x2="${x.toFixed(1)}" y2="${y.toFixed(1)}" stroke="rgba(24,24,24,.22)" stroke-width="1.4"/>`;
      })
      .join('');

    const dataPoints = keys.map((key, i) => point(i, (R * clamp(radar[key], 0, 100)) / 100));
    const dataPolygon = dataPoints.map((p) => p.map((n) => n.toFixed(1)).join(',')).join(' ');
    const dots = dataPoints
      .map((p) => `<circle cx="${p[0].toFixed(1)}" cy="${p[1].toFixed(1)}" r="4.4" fill="#181818" stroke="#fff" stroke-width="2"/>`)
      .join('');

    const labelEls = labels
      .map((label, i) => {
        const angle = -Math.PI / 2 + (i * Math.PI * 2) / keys.length;
        const cos = Math.cos(angle);
        const sin = Math.sin(angle);
        const dist = R + 30;
        const x = cx + cos * dist;
        const y = cy + sin * dist;
        let anchor = 'middle';
        if (cos > 0.35) anchor = 'start';
        if (cos < -0.35) anchor = 'end';
        const value = radar[keys[i]];
        let yOffset = 0;
        if (sin < -0.7) yOffset = -10;
        if (sin > 0.7) yOffset = 14;
        return `
          <text x="${x.toFixed(1)}" y="${(y + yOffset).toFixed(1)}" text-anchor="${anchor}" class="radar-label">${escapeHTML(label)}</text>
          <text x="${x.toFixed(1)}" y="${(y + yOffset + 18).toFixed(1)}" text-anchor="${anchor}" class="radar-value">${value}</text>
        `;
      })
      .join('');

    return `
      <svg class="radar-svg" viewBox="0 0 360 356" role="img" aria-label="五维脑回路雷达：${labels
        .map((l, i) => `${l}${radar[keys[i]]}`)
        .join('，')}">
        ${grids}
        ${axes}
        <polygon points="${dataPolygon}" fill="${accent}" fill-opacity=".7" stroke="#181818" stroke-width="4.5" stroke-linejoin="round"/>
        ${dots}
        ${labelEls}
      </svg>
    `;
  }

  function mistakeListHTML(mistakes) {
    if (!Array.isArray(mistakes) || mistakes.length === 0) return '';
    const items = mistakes
      .map((m, index) => {
        const q = QUESTIONS.find((x) => x.id === m.questionId);
        if (!q || q.kind !== 'quiz') return '';
        const chosenText =
          m.chosen >= 0 && q.options[m.chosen] ? escapeHTML(q.options[m.chosen]) : '当时没选出来';
        return `
          <li>
            <div class="mistake-head"><span class="mistake-no">${index + 1}</span><span>${escapeHTML(CAT_LABELS[q.cat])}</span></div>
            <p class="mistake-question">${escapeHTML(q.prompt)}</p>
            ${q.display ? `<p class="mistake-display">${escapeHTML(q.display)}</p>` : ''}
            <p class="mistake-answer wrong">你选的：${chosenText}</p>
            <p class="mistake-answer right">正确答案：${escapeHTML(q.options[q.answer])}</p>
            <p class="mistake-explain">${escapeHTML(q.explain)}</p>
          </li>
        `;
      })
      .join('');
    return items;
  }

  function resultTemplate(result) {
    const type = TYPES[result.typeId];
    const best = TYPES[type.bestMatch];
    const friction = TYPES[type.friction];
    const radar = result.radar;
    const fullMask = type.hidden ? '隐藏款脑型' : '主脑型';
    const sharedName = result.name ? `${escapeHTML(result.name)} 的脑子报告` : '这位朋友的脑子报告';
    const mistakeItems = mistakeListHTML(result.mistakes);
    const showMistakes = !result.shared && Array.isArray(result.mistakes);
    const hasMistakes = showMistakes && result.mistakes.length > 0;
    const perfect = showMistakes && result.mistakes.length === 0;
    const durationText = formatDuration(result.durationSec);
    const shareLine =
      result.shared && result.name
        ? `${result.name} 的脑型是「${type.name}」，SBTI 脑力值 ${result.score}。${type.tagline}`
        : `我的脑型是「${type.name}」，SBTI 脑力值 ${result.score}。${type.tagline}`;

    return `
      <style>:root{--accent:${type.accent};--soft:${type.soft}}</style>
      <header class="site-header site-header-result">
        <button type="button" class="brand" data-action="home" aria-label="返回首页">
          <span class="brand-mark">SBTI</span>
          <span class="brand-sub">大脑使用说明书</span>
        </button>
        <span class="top-pill">${sharedName}</span>
      </header>

      <main class="result-main" style="--accent:${type.accent};--soft:${type.soft}">
        ${
          result.shared
            ? `<section class="shared-banner" aria-label="好友分享">
                <div>
                  <p class="eyebrow"><span class="eyebrow-dot"></span>好友分享的脑子报告</p>
                  <h2>${sharedName}</h2>
                </div>
                <button type="button" id="takeTestBtn" class="btn btn-primary btn-small">我也测一下 <span aria-hidden="true">→</span></button>
              </section>`
            : ''
        }

        <section class="result-hero" aria-labelledby="result-name">
          <div class="result-hero-top">
            <div class="result-heading">
              <p class="result-kicker">${result.shared ? 'THIS FRIEND IS' : 'YOUR BRAIN TYPE IS'}</p>
              <h1 class="result-name" id="result-name">${escapeHTML(type.name)}</h1>
              <p class="result-en">${type.en} <span>·</span> ${type.code}</p>
              <p class="result-tagline">${type.tagline}</p>
            </div>
            <div class="type-stamp ${type.hidden ? 'stamp-hidden' : ''}" aria-hidden="true">
              <span class="stamp-emoji">${type.emoji}</span>
              <span class="stamp-label">${fullMask}</span>
            </div>
          </div>

          <div class="score-panel">
            <div class="score-main">
              <span class="score-label">SBTI 脑力值</span>
              <strong class="score-number">${result.score}</strong>
            </div>
            <div class="score-side">
              <span class="score-tier">${escapeHTML(result.tier)}</span>
              <div class="score-chips">
                <span>答对 <strong>${result.correctCount}</strong> / ${QUIZ_COUNT}</span>
                <span>手速加成 <strong>+${result.speedBonus}</strong></span>
                <span>用时 <strong>${durationText}</strong></span>
              </div>
            </div>
          </div>
        </section>

        <section class="result-grid">
          <article class="paper-card radar-card">
            <div class="card-heading">
              <h2>脑回路雷达</h2>
              <span class="scribble-note">你的五维脑内地形</span>
            </div>
            <div class="radar-wrap">${buildRadarSVG(radar, type.accent)}</div>
            <p class="card-note">雷达图是这次答题的趣味表现，不是体检报告，更不是给你贴终身标签。</p>
          </article>

          <article class="paper-card manual-card">
            <div class="card-heading">
              <h2>你的脑子说明书</h2>
              <span class="sticker-mini">请对号入座</span>
            </div>
            <p class="type-intro">${escapeHTML(type.intro)}</p>
            <div class="traits-grid">
              <div class="trait trait-good">
                <h3><span aria-hidden="true">✨</span> 强项</h3>
                <ul>${type.strengths.map((s) => `<li>${escapeHTML(s)}</li>`).join('')}</ul>
              </div>
              <div class="trait trait-warn">
                <h3><span aria-hidden="true">🧨</span> 副作用</h3>
                <ul>${type.blindSpots.map((s) => `<li>${escapeHTML(s)}</li>`).join('')}</ul>
              </div>
            </div>
            <div class="role-box">
              <span class="role-label">群内定位</span>
              <p>${escapeHTML(type.role)}</p>
            </div>
          </article>
        </section>

        <section class="relations" aria-label="脑型关系">
          <div class="section-inline-heading">
            <p class="eyebrow"><span class="eyebrow-dot"></span>BRAIN CHEMISTRY</p>
            <h2>群聊里的脑型化学反应</h2>
          </div>
          <div class="relations-grid">
            <article class="relation-card relation-best">
              <div class="relation-top">
                <span class="relation-label">最合拍脑型</span>
                <div class="relation-avatars"><span>${type.emoji}</span><span class="relation-plus">+</span><span>${best.emoji}</span></div>
              </div>
              <h3>${escapeHTML(best.name)}</h3>
              <p>${escapeHTML(type.bestReason)}</p>
              <div class="relation-meter"><span>默契值</span><i style="--fill:92%"></i><strong>92</strong></div>
            </article>
            <article class="relation-card relation-friction">
              <div class="relation-top">
                <span class="relation-label">最容易互相急死</span>
                <div class="relation-avatars"><span>${type.emoji}</span><span class="relation-plus">×</span><span>${friction.emoji}</span></div>
              </div>
              <h3>${escapeHTML(friction.name)}</h3>
              <p>${escapeHTML(type.frictionReason)}</p>
              <div class="relation-meter"><span>血压指数</span><i style="--fill:88%"></i><strong>88</strong></div>
            </article>
          </div>
        </section>

        ${
          hasMistakes
            ? `<details class="paper-card review-card">
                <summary>
                  <span><span class="review-icon" aria-hidden="true">📝</span> 错题本 · 这 ${result.mistakes.length} 道题差点意思</span>
                  <span class="summary-hint">展开看解析</span>
                </summary>
                <ol class="mistake-list">${mistakeItems}</ol>
              </details>`
            : ''
        }
        ${
          perfect
            ? `<div class="paper-card perfect-card"><span aria-hidden="true">🎉</span><div><strong>13 道标准题全对！</strong><p>错题本今天失业了，建议给自己加个鸡腿。</p></div></div>`
            : ''
        }

        <section class="share-panel" aria-labelledby="share-title">
          <div class="share-copy">
            <p class="eyebrow"><span class="eyebrow-dot"></span>PASS IT ON</p>
            <h2 id="share-title">把这颗脑子<br>晒到群里去</h2>
            <p>结果图已经替你排版好了。发出去，然后等着看谁最先破防。</p>
            <p class="share-preview-text">“${escapeHTML(shareLine)}”</p>
          </div>
          <div class="share-actions">
            <button type="button" id="posterBtn" class="btn btn-primary btn-wide"><span aria-hidden="true">🖼️</span> 生成结果图</button>
            <button type="button" id="copyBtn" class="btn btn-secondary btn-wide"><span aria-hidden="true">🔗</span> 复制分享文案</button>
            ${typeof navigator.share === 'function' ? `<button type="button" id="nativeShareBtn" class="btn btn-secondary btn-wide"><span aria-hidden="true">📮</span> 直接分享给朋友</button>` : ''}
            ${
              result.shared
                ? ''
                : `<button type="button" id="retakeBtn" class="btn btn-ghost btn-wide">再测一次 <span aria-hidden="true">↻</span></button>`
            }
          </div>
        </section>

        <details class="paper-card method-card">
          <summary><span>这分是怎么算的？</span><span class="summary-hint">给较真的朋友</span></summary>
          <div class="method-body">
            <p><strong>脑力值</strong> = ${META.baseScore} + 标准题加权正确率 × ${META.accuracyPoints} + 手速加成（最多 ${META.maxSpeedBonus} 分）。一共 ${QUIZ_COUNT} 道标准题，按难度赋 1–3 分权重。</p>
            <p><strong>脑型</strong>由 ${STYLE_COUNT} 道没有标准答案的脑回路题决定：偏理性还是直觉、偏快速还是深思、偏收敛还是发散。三种倾向组合出 8 种主脑型，特定答题模式还会触发 2 种隐藏款。</p>
            <p><strong>脑回路雷达</strong>把四类标准题的表现和脑洞倾向换算成 0–100 的趣味维度，只反映这次作答，和你真实人生没有终身绑定关系。</p>
            <p class="method-fine">本测试为朋友局娱乐项目，不是标准化智力测验，也不用于医学、教育或招聘决策。</p>
          </div>
        </details>
      </main>

      <footer class="site-footer">
        <p><strong>SBTI</strong> · 大脑使用说明书 <span>v${META.version}</span></p>
        <p>纯属娱乐 · 图一乐 · 别拿分数去和老板吵架</p>
      </footer>

      <div class="poster-modal" id="posterModal" hidden>
        <div class="poster-backdrop" data-close-poster></div>
        <div class="poster-dialog" role="dialog" aria-modal="true" aria-labelledby="posterModalTitle">
          <div class="poster-modal-head">
            <div>
              <p class="eyebrow"><span class="eyebrow-dot"></span>READY TO SHARE</p>
              <h2 id="posterModalTitle">你的脑型结果图</h2>
            </div>
            <button type="button" class="icon-btn" data-close-poster aria-label="关闭结果图弹窗">✕</button>
          </div>
          <div class="poster-preview"><img id="posterImg" alt="SBTI 脑型结果图"></div>
          <p class="poster-tip">手机：长按图片保存到相册 · 电脑：点下面按钮保存</p>
          <div class="poster-modal-actions">
            <button type="button" id="downloadPosterBtn" class="btn btn-primary btn-small">保存图片</button>
            <button type="button" class="btn btn-secondary btn-small" data-close-poster>关闭</button>
          </div>
        </div>
      </div>
    `;
  }

  function renderResult(result) {
    clearTransientTimers();
    closePoster(true);
    state.result = result;
    state.view = 'result';
    const type = TYPES[result.typeId];
    document.body.className = 'view-result';
    document.title = `${result.name ? result.name + '的' : ''}SBTI 报告：${type.name}`;
    setURL(window.location.pathname);
    app.innerHTML = resultTemplate(result);

    const homeBtn = app.querySelector('[data-action="home"]');
    if (homeBtn) homeBtn.addEventListener('click', renderHome);
    const takeTestBtn = document.getElementById('takeTestBtn');
    if (takeTestBtn) takeTestBtn.addEventListener('click', () => beginNewTest(''));
    const posterBtn = document.getElementById('posterBtn');
    if (posterBtn) posterBtn.addEventListener('click', openPoster);
    const copyBtn = document.getElementById('copyBtn');
    if (copyBtn) copyBtn.addEventListener('click', handleCopyShare);
    const nativeShareBtn = document.getElementById('nativeShareBtn');
    if (nativeShareBtn) nativeShareBtn.addEventListener('click', handleNativeShare);
    const retakeBtn = document.getElementById('retakeBtn');
    if (retakeBtn) retakeBtn.addEventListener('click', () => beginNewTest(result.name || ''));
    const modal = document.getElementById('posterModal');
    if (modal) {
      modal.querySelectorAll('[data-close-poster]').forEach((el) => {
        el.addEventListener('click', () => closePoster());
      });
      const downloadBtn = document.getElementById('downloadPosterBtn');
      if (downloadBtn) downloadBtn.addEventListener('click', downloadPoster);
    }

    window.scrollTo(0, 0);
    if (!result.shared) spawnConfetti(type.accent);
  }

  function resultShareURL(result) {
    const params = new URLSearchParams();
    params.set('type', result.typeId);
    params.set('score', String(result.score));
    if (result.name) params.set('name', result.name);
    params.set('radar', RADAR_KEYS.map((k) => result.radar[k]).join(','));
    params.set('correct', String(result.correctCount));
    params.set('bonus', String(result.speedBonus));
    params.set('time', String(result.durationSec));
    const base = window.location.href.split(/[?#]/)[0];
    return `${base}?${params.toString()}`;
  }

  function buildShareText(result) {
    const type = TYPES[result.typeId];
    const prefix = result.name ? `${result.name} 的脑型` : '我的脑型';
    return `${prefix}是「${type.name}」，SBTI 脑力值 ${result.score}。${type.tagline} 你是哪种脑？来测测：${resultShareURL(result)}`;
  }

  async function copyText(text) {
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch (err) {
      // 继续走降级复制。
    }
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.left = '-9999px';
      ta.style.top = '0';
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      ta.remove();
      return ok;
    } catch (err) {
      return false;
    }
  }

  async function handleCopyShare() {
    if (!state.result) return;
    const ok = await copyText(buildShareText(state.result));
    showToast(ok ? '已复制分享文案，去群里粘贴吧' : '当前浏览器不让自动复制，请手动复制地址栏链接');
  }

  async function handleNativeShare() {
    if (!state.result || typeof navigator.share !== 'function') return;
    const type = TYPES[state.result.typeId];
    try {
      await navigator.share({
        title: `SBTI 脑型报告｜${type.name}`,
        text: buildShareText(state.result)
      });
    } catch (err) {
      if (err && err.name === 'AbortError') return;
      showToast('系统分享没有打开，可以用复制分享文案');
    }
  }

  function parseSharedResult() {
    const params = new URLSearchParams(window.location.search);
    const typeId = params.get('type');
    if (!typeId || !TYPES[typeId]) return null;
    const scoreNum = Number(params.get('score'));
    if (!Number.isFinite(scoreNum) || scoreNum < 0 || scoreNum > 200) return null;
    const radarParts = String(params.get('radar') || '')
      .split(',')
      .map((n) => Number(n));
    const fallback = [60, 60, 60, 60, 60];
    const radar = {};
    RADAR_KEYS.forEach((key, i) => {
      radar[key] = clamp(Math.round(Number.isFinite(radarParts[i]) ? radarParts[i] : fallback[i]), 0, 100);
    });
    return normalizeResult({
      typeId: typeId,
      score: scoreNum,
      radar: radar,
      correctCount: Number(params.get('correct')) || 0,
      speedBonus: Number(params.get('bonus')) || 0,
      durationSec: Number(params.get('time')) || 0,
      name: sanitizeName(params.get('name') || ''),
      shared: true,
      mistakes: []
    });
  }

  // ---------- 结果海报 ----------

  function roundRectPath(ctx, x, y, w, h, r) {
    const radius = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + radius, y);
    ctx.arcTo(x + w, y, x + w, y + h, radius);
    ctx.arcTo(x + w, y + h, x, y + h, radius);
    ctx.arcTo(x, y + h, x, y, radius);
    ctx.arcTo(x, y, x + w, y, radius);
    ctx.closePath();
  }

  function wrapCanvasText(ctx, text, maxWidth) {
    const lines = [];
    let line = '';
    for (const ch of String(text)) {
      if (ch === '\n') {
        lines.push(line);
        line = '';
        continue;
      }
      if (line && ctx.measureText(line + ch).width > maxWidth) {
        lines.push(line);
        line = ch;
      } else {
        line += ch;
      }
    }
    if (line) lines.push(line);
    return lines;
  }

  function drawPosterRadar(ctx, cx, cy, radius, radar, accent, ink) {
    const keys = RADAR_KEYS;
    const point = (index, r) => {
      const angle = -Math.PI / 2 + (index * Math.PI * 2) / keys.length;
      return [cx + Math.cos(angle) * r, cy + Math.sin(angle) * r];
    };
    const drawPoly = (r, fill, stroke, lineWidth) => {
      ctx.beginPath();
      keys.forEach((_, i) => {
        const [x, y] = point(i, r);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      ctx.closePath();
      if (fill) {
        ctx.fillStyle = fill;
        ctx.fill();
      }
      if (stroke) {
        ctx.strokeStyle = stroke;
        ctx.lineWidth = lineWidth;
        ctx.stroke();
      }
    };

    [0.25, 0.5, 0.75, 1].forEach((level, idx) => {
      drawPoly(
        radius * level,
        idx === 3 ? 'rgba(255,255,255,.5)' : null,
        idx === 3 ? 'rgba(24,24,24,.28)' : 'rgba(24,24,24,.13)',
        idx === 3 ? 2.4 : 1.4
      );
    });

    ctx.strokeStyle = 'rgba(24,24,24,.2)';
    ctx.lineWidth = 1.5;
    keys.forEach((_, i) => {
      const [x, y] = point(i, radius);
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(x, y);
      ctx.stroke();
    });

    ctx.beginPath();
    keys.forEach((key, i) => {
      const [x, y] = point(i, (radius * clamp(radar[key], 0, 100)) / 100);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.closePath();
    ctx.save();
    ctx.globalAlpha = 0.78;
    ctx.fillStyle = accent;
    ctx.fill();
    ctx.restore();
    ctx.strokeStyle = ink;
    ctx.lineWidth = 5;
    ctx.lineJoin = 'round';
    ctx.stroke();

    keys.forEach((key, i) => {
      const [x, y] = point(i, (radius * clamp(radar[key], 0, 100)) / 100);
      ctx.beginPath();
      ctx.arc(x, y, 5.4, 0, Math.PI * 2);
      ctx.fillStyle = ink;
      ctx.fill();
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 2;
      ctx.stroke();
    });

    const labelOffset = radius + 28;
    ctx.textBaseline = 'middle';
    keys.forEach((key, i) => {
      const angle = -Math.PI / 2 + (i * Math.PI * 2) / keys.length;
      const cos = Math.cos(angle);
      const sin = Math.sin(angle);
      const x = cx + cos * labelOffset;
      const y = cy + sin * labelOffset;
      ctx.textAlign = cos > 0.35 ? 'left' : cos < -0.35 ? 'right' : 'center';
      ctx.fillStyle = ink;
      ctx.font = '800 22px "Microsoft YaHei","PingFang SC","Noto Sans SC",sans-serif';
      ctx.fillText(META.categories[key], x, y - 11);
      ctx.fillStyle = 'rgba(24,24,24,.66)';
      ctx.font = '700 19px "Cascadia Mono","SFMono-Regular",Consolas,monospace';
      ctx.fillText(String(radar[key]), x, y + 14);
    });
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
  }

  function buildPoster(result) {
    const type = TYPES[result.typeId];
    const W = 1080;
    const H = 1440;
    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext('2d');
    const ink = '#181818';
    const paper = '#fff8e8';
    const accent = type.accent;
    const soft = type.soft;

    const sans = '"Microsoft YaHei","PingFang SC","Noto Sans SC","Helvetica Neue",sans-serif';
    const mono = '"Cascadia Mono","SFMono-Regular",Consolas,monospace';
    const emojiFont = '"Segoe UI Emoji","Apple Color Emoji","Noto Color Emoji",sans-serif';

    // 背景与纸面装饰
    ctx.fillStyle = soft;
    ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = paper;
    roundRectPath(ctx, 32, 32, W - 64, H - 64, 38);
    ctx.fill();
    ctx.strokeStyle = ink;
    ctx.lineWidth = 5;
    ctx.stroke();

    // 背景小点
    ctx.fillStyle = 'rgba(24,24,24,.08)';
    for (let row = 0; row < 8; row += 1) {
      for (let col = 0; col < 10; col += 1) {
        ctx.beginPath();
        ctx.arc(76 + col * 36, 76 + row * 36, 2.3, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // 顶部品牌
    ctx.fillStyle = ink;
    roundRectPath(ctx, 64, 56, 170, 62, 31);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.font = `900 36px ${mono}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('SBTI', 149, 88);

    ctx.fillStyle = ink;
    ctx.font = `800 30px ${sans}`;
    ctx.textAlign = 'left';
    ctx.fillText('大脑使用说明书', 254, 89);
    ctx.textBaseline = 'alphabetic';

    ctx.fillStyle = ink;
    roundRectPath(ctx, 804, 58, 212, 58, 29);
    ctx.fill();
    ctx.fillStyle = accent;
    ctx.font = `800 25px ${sans}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('朋友局 · 娱乐版', 910, 88);
    ctx.textBaseline = 'alphabetic';

    // 主视觉色块（带硬阴影）
    ctx.fillStyle = ink;
    roundRectPath(ctx, 66, 170, 968, 550, 42);
    ctx.fill();
    ctx.fillStyle = accent;
    roundRectPath(ctx, 56, 160, 968, 550, 42);
    ctx.fill();
    ctx.strokeStyle = ink;
    ctx.lineWidth = 5;
    ctx.stroke();

    // 色块里的装饰小点
    ctx.fillStyle = 'rgba(24,24,24,.12)';
    for (let row = 0; row < 4; row += 1) {
      for (let col = 0; col < 8; col += 1) {
        ctx.beginPath();
        ctx.arc(640 + col * 46, 208 + row * 46, 3.2, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // 类型标题
    ctx.textAlign = 'left';
    ctx.fillStyle = 'rgba(24,24,24,.72)';
    ctx.font = `800 25px ${mono}`;
    ctx.fillText('MY BRAIN TYPE IS', 104, 224);

    ctx.fillStyle = ink;
    let nameSize = 104;
    ctx.font = `900 ${nameSize}px ${sans}`;
    if (ctx.measureText(type.name).width > 860) nameSize = 92;
    ctx.font = `900 ${nameSize}px ${sans}`;
    ctx.fillText(type.name, 100, 342);

    ctx.fillStyle = 'rgba(24,24,24,.62)';
    ctx.font = `800 22px ${mono}`;
    ctx.fillText(`${type.en}  ·  ${type.code}`, 106, 390);

    // 表情贴纸
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(884, 568, 108, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = ink;
    ctx.lineWidth = 6;
    ctx.stroke();
    ctx.font = `112px ${emojiFont}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(type.emoji, 884, 576);
    ctx.textBaseline = 'alphabetic';

    // 标语
    ctx.fillStyle = ink;
    ctx.font = `800 42px ${sans}`;
    const taglineLines = wrapCanvasText(ctx, type.tagline, 650);
    ctx.textAlign = 'left';
    taglineLines.slice(0, 2).forEach((line, i) => {
      ctx.fillText(line, 104, 492 + i * 56);
    });

    // 隐藏款小贴纸 / 主脑型编号
    ctx.save();
    ctx.translate(116, 638);
    ctx.rotate(-0.045);
    ctx.fillStyle = ink;
    roundRectPath(ctx, 0, 0, 256, 54, 27);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.font = `800 25px ${sans}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(type.hidden ? '✦ 隐藏款脑型 ✦' : `主脑型 · NO.${type.no}`, 128, 28);
    ctx.restore();
    ctx.textBaseline = 'alphabetic';
    ctx.textAlign = 'left';

    // 分数面板
    ctx.fillStyle = ink;
    roundRectPath(ctx, 56, 752, 968, 214, 36);
    ctx.fill();

    ctx.fillStyle = 'rgba(255,255,255,.72)';
    ctx.font = `700 26px ${sans}`;
    ctx.fillText('SBTI 脑力值', 104, 812);

    ctx.fillStyle = accent;
    ctx.font = `900 128px ${mono}`;
    ctx.fillText(String(result.score), 98, 932);

    const scoreWidth = ctx.measureText(String(result.score)).width;
    const rightX = Math.max(420, 144 + scoreWidth);
    const rightWidth = 1024 - rightX - 36;
    ctx.fillStyle = '#ffffff';
    ctx.font = `800 37px ${sans}`;
    const tierLines = wrapCanvasText(ctx, result.tier, rightWidth).slice(0, 2);
    tierLines.forEach((line, i) => ctx.fillText(line, rightX, 842 + i * 48));

    ctx.fillStyle = 'rgba(255,255,255,.68)';
    ctx.font = `700 25px ${sans}`;
    const statLine = `答对 ${result.correctCount}/${QUIZ_COUNT}  ·  手速 +${result.speedBonus}  ·  ${formatDuration(result.durationSec)}`;
    ctx.fillText(statLine, rightX, 926);

    // 底部信息卡
    ctx.fillStyle = '#ffffff';
    roundRectPath(ctx, 56, 1008, 968, 316, 36);
    ctx.fill();
    ctx.strokeStyle = 'rgba(24,24,24,.26)';
    ctx.lineWidth = 3;
    ctx.stroke();

    // 雷达
    drawPosterRadar(ctx, 268, 1168, 88, result.radar, accent, ink);

    // 右侧信息
    const xRight = 486;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = 'rgba(24,24,24,.62)';
    ctx.font = `800 22px ${mono}`;
    ctx.fillText('脑内高频弹幕', xRight, 1066);

    ctx.fillStyle = ink;
    ctx.font = `800 34px ${sans}`;
    const quipLines = wrapCanvasText(ctx, type.shareLine, 510).slice(0, 3);
    quipLines.forEach((line, i) => ctx.fillText(line, xRight, 1120 + i * 47));

    let bottomY = 1120 + quipLines.length * 47 + 6;
    if (bottomY > 1272) bottomY = 1272;
    ctx.fillStyle = 'rgba(24,24,24,.68)';
    ctx.font = `700 25px ${sans}`;
    const owner = result.name ? `${result.name} 的脑子报告` : '一位神秘群友的脑子报告';
    ctx.fillText(owner, xRight, bottomY);

    // 页脚
    ctx.fillStyle = ink;
    ctx.font = `900 31px ${sans}`;
    ctx.fillText('来测测你是哪种脑型', 72, 1384);

    ctx.textAlign = 'right';
    ctx.fillStyle = 'rgba(24,24,24,.64)';
    ctx.font = `700 22px ${mono}`;
    const hostText = window.location.host + window.location.pathname;
    ctx.fillText(hostText.length > 48 ? hostText.slice(0, 45) + '…' : hostText, 1008, 1383);

    return canvas;
  }

  function openPoster() {
    if (!state.result) return;
    const modal = document.getElementById('posterModal');
    const img = document.getElementById('posterImg');
    const posterBtn = document.getElementById('posterBtn');
    if (!modal || !img) return;
    if (posterBtn) posterBtn.disabled = true;
    try {
      const canvas = buildPoster(state.result);
      canvas.toBlob((blob) => {
        if (posterBtn) posterBtn.disabled = false;
        if (!blob) {
          showToast('这次图片没生成出来，再点一次试试');
          return;
        }
        if (state.posterBlobUrl) {
          URL.revokeObjectURL(state.posterBlobUrl);
        }
        state.posterBlobUrl = URL.createObjectURL(blob);
        img.src = state.posterBlobUrl;
        state.lastFocused = document.activeElement;
        modal.hidden = false;
        document.body.classList.add('modal-open');
        const closeBtn = modal.querySelector('.icon-btn[data-close-poster]');
        if (closeBtn) closeBtn.focus();
      }, 'image/png');
    } catch (err) {
      if (posterBtn) posterBtn.disabled = false;
      showToast('图片生成遇到一点问题，换成复制分享文案试试');
    }
  }

  function closePoster(silent) {
    const modal = document.getElementById('posterModal');
    if (!modal) return;
    const wasOpen = !modal.hidden;
    modal.hidden = true;
    document.body.classList.remove('modal-open');
    if (state.posterBlobUrl) {
      URL.revokeObjectURL(state.posterBlobUrl);
      state.posterBlobUrl = null;
    }
    const img = document.getElementById('posterImg');
    if (img) img.removeAttribute('src');
    if (!silent && wasOpen && state.lastFocused && typeof state.lastFocused.focus === 'function') {
      state.lastFocused.focus();
    }
    state.lastFocused = null;
  }

  function downloadPoster() {
    if (!state.posterBlobUrl || !state.result) return;
    const type = TYPES[state.result.typeId];
    const a = document.createElement('a');
    a.href = state.posterBlobUrl;
    a.download = `SBTI-${type.name}-${state.result.score}.png`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    showToast('已触发保存，相册或下载里见');
  }

  function spawnConfetti(accent) {
    if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const old = document.querySelector('.confetti-layer');
    if (old) old.remove();
    const layer = document.createElement('div');
    layer.className = 'confetti-layer';
    layer.setAttribute('aria-hidden', 'true');
    const colors = [accent, '#d7ff3f', '#ff8fae', '#7cc8ff', '#181818'];
    for (let i = 0; i < 28; i += 1) {
      const piece = document.createElement('i');
      piece.style.left = `${Math.random() * 100}%`;
      piece.style.background = colors[i % colors.length];
      piece.style.animationDelay = `${Math.random() * 0.55}s`;
      piece.style.animationDuration = `${2.6 + Math.random() * 1.6}s`;
      piece.style.transform = `rotate(${Math.random() * 180}deg)`;
      piece.style.width = `${6 + Math.random() * 8}px`;
      piece.style.height = `${10 + Math.random() * 12}px`;
      layer.appendChild(piece);
    }
    document.body.appendChild(layer);
    window.setTimeout(() => layer.remove(), 4500);
  }

  // ---------- 启动 ----------

  function handleKeydown(event) {
    if (event.key === 'Escape') {
      const modal = document.getElementById('posterModal');
      if (modal && !modal.hidden) closePoster();
    }
  }

  function init() {
    window.addEventListener('keydown', handleKeydown);
    const shared = parseSharedResult();
    if (shared) {
      renderResult(shared);
      return;
    }
    renderHome();
  }

  init();
})();
