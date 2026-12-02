/**
 * TaskIt! Arcade — Stage 2 Mini-Game: Whac-A-Bug
 * ================================================
 * GameId : 'whac_a_bug'
 * Badge  : task_50 (🐛 Whac-A-Bug)
 *
 * Self-contained IIFE — no globals are exported.
 *
 * Boots when #arcadeOverlay dispatches 'arcade:open' with
 * gameId === 'whac_a_bug'.  Tears down cleanly on 'arcade:close'.
 * Responds to 'arcade:addTime' to inject extra seconds (token economy).
 *
 * Mechanics:
 *   • 4×4 grid of bug holes.  55-second base timer.
 *   • Regular bugs (🐛) start visible for ~1.8 s — clicking awards 10 points.
 *   • Golden bugs (✨) appear less often — clicking awards 30 points
 *     and adds up to 5 bonus seconds to the timer. Golden bugs become
 *     rarer and their time bonus drops to 1 second as difficulty rises.
 *   • Fast hits add up to 9 points; difficulty adds up to 20 per bug.
 *   • System errors (💀) appear occasionally — clicking deducts 100 points
 *     AND applies a 5-second time penalty.
 *   • Bugs that are not clicked in time simply disappear.
 *   • Every 15 seconds, spawns speed up, bugs hide sooner, and system
 *     errors become more common. Extra time never resets difficulty.
 *
 * CSS classes are defined in app.css under the .wab-* namespace.
 */
(function () {
  'use strict';

  // ── Constants ────────────────────────────────────────────────────────────

  /** Total cells in the 4×4 grid. */
  const GRID_SIZE = 16;
  /** Base game duration in seconds. */
  const BASE_DURATION = 55;

  /**
   * Bug type definitions.
   *   weight    — initial relative spawn probability.
   *   duration  — milliseconds the bug stays visible before auto-hiding.
   *   emoji     — displayed inside the cell.
   *   points    — score delta when clicked.
   *   bonusTime — extra seconds added to the timer when clicked (0 for none).
   *   cssClass  — appended to .wab-cell to give the cell its colour.
   */
  const BUG_TYPES = [
    { id: 'bug',    weight: 70, duration: 1800, emoji: '\uD83D\uDC1B', points: 10, bonusTime: 0, cssClass: 'wab-cell--bug'    },
    { id: 'golden', weight: 20, duration: 1400, emoji: '\u2728',       points: 30, bonusTime: 5, cssClass: 'wab-cell--golden' },
    { id: 'error',  weight: 10, duration: 2200, emoji: '\uD83D\uDC80', points: -100, bonusTime: 0, cssClass: 'wab-cell--error'  },
  ];

  /** Minimum ms between two consecutive spawns (base rate). */
  const SPAWN_INTERVAL_MS = 700;
  const DIFFICULTY_STEP_SECONDS = 15;

  // ── Game state ────────────────────────────────────────────────────────────

  /** Current score. */
  let _score = 0;
  /** Remaining seconds on the countdown. */
  let _timeLeft = BASE_DURATION;
  /** Whether a game session is currently running. */
  let _active = false;
  /** Whether the round has ended. */
  let _over = false;
  /** Elapsed seconds since the game started (used for speed ramping). */
  let _elapsedSeconds = 0;
  /** Current speed multiplier; increases by 15 % every 15 seconds, up to 2.5. */
  let _speedMultiplier = 1.0;
  let _context = null;
  let _screenVersion = 0;

  /**
   * Per-cell state.  Index corresponds to the DOM cell index (0–15).
   * Each entry: { bugType: BUG_TYPES[n] | null, timeoutId: number | null,
   *               whacked: boolean }
   */
  const _cells = Array.from({ length: GRID_SIZE }, function () {
    return { bugType: null, timeoutId: null, whacked: false };
  });

  /** Main 1-second countdown interval. */
  let _countdownInterval = null;
  /** Spawn scheduler interval. */
  let _spawnInterval = null;

  // ── Weighted-random bug picker ─────────────────────────────────────────────

  function difficultyStep() {
    return Math.floor(_elapsedSeconds / DIFFICULTY_STEP_SECONDS);
  }

  /** Golden bugs become rarer while errors become more common. */
  function pickBugType() {
    var step = difficultyStep();
    var goldenWeight = Math.max(3, BUG_TYPES[1].weight - 2 * step);
    var errorWeight = Math.min(35, BUG_TYPES[2].weight + 3 * step);
    var weights = [BUG_TYPES[0].weight, goldenWeight, errorWeight];
    var total   = weights.reduce(function (s, w) { return s + w; }, 0);
    var roll    = Math.random() * total;
    var cumulative = 0;
    for (var i = 0; i < BUG_TYPES.length; i++) {
      cumulative += weights[i];
      if (roll < cumulative) return BUG_TYPES[i];
    }
    return BUG_TYPES[0];
  }

  // ── Lifecycle ─────────────────────────────────────────────────────────────

  /** Reset and start a fresh game. */
  function startGame() {
    _screenVersion++;
    _score          = 0;
    _timeLeft       = BASE_DURATION;
    _active         = true;
    _over           = false;
    _elapsedSeconds = 0;
    _speedMultiplier = 1.0;
    _cells.forEach(function (c) { c.bugType = null; c.timeoutId = null; c.whacked = false; });
    render();
    startTimers();
  }

  /** Clear all running intervals and outstanding cell timeouts. */
  function stopTimers() {
    if (_countdownInterval !== null) {
      clearInterval(_countdownInterval);
      _countdownInterval = null;
    }
    if (_spawnInterval !== null) {
      clearInterval(_spawnInterval);
      _spawnInterval = null;
    }
    _cells.forEach(function (c) {
      if (c.timeoutId !== null) {
        clearTimeout(c.timeoutId);
        c.timeoutId = null;
      }
    });
  }

  /**
   * (Re-)starts the spawn scheduler at the current speed multiplier.
   * Called on game start and every time the multiplier changes.
   */
  function restartSpawnInterval() {
    if (_spawnInterval !== null) {
      clearInterval(_spawnInterval);
      _spawnInterval = null;
    }
    var intervalMs = SPAWN_INTERVAL_MS / _speedMultiplier;
    _spawnInterval = setInterval(function () {
      if (!_active || _over) return;
      spawnBug();
    }, intervalMs);
  }

  /** Start the countdown and spawn scheduler. */
  function startTimers() {
    // Difficulty follows elapsed play time, including bonus/purchased time.
    _countdownInterval = setInterval(function () {
      if (!_active) return;
      _timeLeft--;
      _elapsedSeconds++;
      updateHud();
      if (_timeLeft <= 0) { endGame(); return; }

      var newMultiplier = Math.min(2.5, 1.0 + 0.15 * difficultyStep());
      if (newMultiplier !== _speedMultiplier) {
        _speedMultiplier = newMultiplier;
        restartSpawnInterval();
      }
    }, 1000);

    restartSpawnInterval();
  }

  // ── Spawn logic ────────────────────────────────────────────────────────────

  function spawnBug() {
    // Collect indices of cells that are currently empty
    var emptyIndices = [];
    for (var i = 0; i < GRID_SIZE; i++) {
      if (_cells[i].bugType === null) emptyIndices.push(i);
    }
    if (emptyIndices.length === 0) return;

    var idx     = emptyIndices[Math.floor(Math.random() * emptyIndices.length)];
    var bugType = pickBugType();
    _cells[idx].bugType = bugType;

    // Update cell appearance
    var cellEl = document.getElementById('wab-cell-' + idx);
    if (!cellEl) return;
    cellEl.textContent = bugType.emoji;
    cellEl.className   = 'wab-cell ' + bugType.cssClass;

    // Keep errors visible as traps while rewarding bugs need quicker reactions.
    var duration = bugType.id === 'error' ? bugType.duration : bugType.duration / _speedMultiplier;
    _cells[idx].spawnedAt = Date.now();
    _cells[idx].duration = duration;
    var tid = setTimeout(function () {
      hideBug(idx);
    }, duration);
    _cells[idx].timeoutId = tid;
  }

  function hideBug(idx) {
    _cells[idx].bugType   = null;
    _cells[idx].timeoutId = null;
    _cells[idx].whacked   = false;
    var cellEl = document.getElementById('wab-cell-' + idx);
    if (cellEl) {
      cellEl.textContent = '';
      cellEl.className   = 'wab-cell';
    }
  }

  // ── Click handler ──────────────────────────────────────────────────────────

  function handleCellClick(idx) {
    if (!_active || _over) return;
    var cell = _cells[idx];
    if (!cell.bugType || cell.whacked) return;

    var bugType = cell.bugType;
    cell.whacked = true; // Each bug can award points/time only once.

    // Cancel the auto-hide timeout
    if (cell.timeoutId !== null) {
      clearTimeout(cell.timeoutId);
      cell.timeoutId = null;
    }

    // Award points and bonus time (or apply time penalty for errors)
    _score = Math.max(-9999, _score + hitPoints(bugType, cell));
    if (bugType.bonusTime > 0) {
      var bonusTime = Math.max(1, bugType.bonusTime - difficultyStep());
      _timeLeft = Math.min(_timeLeft + bonusTime, 999);
    } else if (bugType.id === 'error') {
      _timeLeft = Math.max(0, _timeLeft - 5);
    }

    updateHud();
    if (_timeLeft <= 0) { endGame(); return; }

    // Brief whack animation then hide
    var cellEl = document.getElementById('wab-cell-' + idx);
    if (cellEl) {
      cellEl.classList.add('wab-cell--whacked');
      cell.timeoutId = setTimeout(function () { hideBug(idx); }, 180);
    } else {
      hideBug(idx);
    }
  }

  // ── HUD updates ───────────────────────────────────────────────────────────

  function hitPoints(bugType, cell) {
    if (bugType.id === 'error') return bugType.points;
    var elapsed = Math.max(0, Date.now() - cell.spawnedAt);
    var reaction = Math.floor(9 * Math.max(0, 1 - elapsed / cell.duration));
    return bugType.points + reaction + Math.min(20, difficultyStep() * 2);
  }

  function updateHud() {
    var scoreEl = document.getElementById('wab-score');
    var timerEl = document.getElementById('wab-timer');
    if (scoreEl) scoreEl.textContent = 'Score: ' + _score;
    if (timerEl) {
      timerEl.textContent = '\u23F1\uFE0F ' + _timeLeft + 's';
      if (_timeLeft <= 10) {
        timerEl.classList.add('wab-timer-danger');
      } else {
        timerEl.classList.remove('wab-timer-danger');
      }
    }
  }

  // ── End game ──────────────────────────────────────────────────────────────

  function endGame(exiting) {
    if (!_active) return;
    _over   = true;
    _active = false;
    stopTimers();

    // Hide all remaining bugs
    for (var i = 0; i < GRID_SIZE; i++) {
      if (_cells[i].bugType !== null) hideBug(i);
    }

    showHighScores(exiting ? 'Round ended' : 'Time\u2019s up!', true);
  }

  /** Show the shared anonymous leaderboard before and after each round. */
  async function showHighScores(message, saveScore) {
    var version = ++_screenVersion;
    var frame = document.getElementById('arcadeGameFrame');
    if (!frame) return;
    frame.replaceChildren();
    var root = document.createElement('div');
    root.className = 'wab-root wab-board';
    var heading = document.createElement('h2');
    heading.textContent = 'Whac-A-Bug high scores';
    root.appendChild(heading);
    var summary = document.createElement('p');
    summary.id = 'wab-msg';
    summary.className = 'wab-msg';
    summary.textContent = saveScore ? message + ' Final score: ' + _score : 'Beat the bugs and climb the leaderboard.';
    root.appendChild(summary);
    var status = document.createElement('p');
    status.id = 'wab-board-status';
    status.setAttribute('role', 'status');
    status.textContent = 'Loading high scores\u2026';
    root.appendChild(status);
    var list = document.createElement('div');
    list.id = 'wab-high-scores';
    list.className = 'wab-high-scores';
    root.appendChild(list);
    var play = document.createElement('button');
    play.id = 'wab-play';
    play.className = 'wab-replay';
    play.style.display = 'inline-block';
    play.textContent = saveScore ? 'Play Again' : 'Start Game';
    play.addEventListener('click', startGame);
    root.appendChild(play);
    frame.appendChild(root);
    play.focus();
    var saveFailed = false;
    try {
      if (saveScore) {
        var saved = await _context.submitScore(Math.max(0, _score));
        saveFailed = !saved;
      }
      var rows = await _context.getHighScores();
      if (version !== _screenVersion) return;
      window.TaskItArcade.renderHighScores(list, rows);
      status.textContent = (saveFailed ? 'Your score has not been posted. ' : '') +
        (rows.length ? 'Top scores' : 'No scores yet. Be the first!');
    } catch (err) {
      if (version !== _screenVersion) return;
      status.textContent = 'Could not load high scores. You can still play.';
    }
  }

  // ── Full render ────────────────────────────────────────────────────────────

  function render() {
    var frame = document.getElementById('arcadeGameFrame');
    if (!frame) return;
    frame.innerHTML = '';

    var root = document.createElement('div');
    root.className = 'wab-root';

    // HUD
    var hud = document.createElement('div');
    hud.className = 'wab-hud';

    var scoreEl = document.createElement('span');
    scoreEl.id          = 'wab-score';
    scoreEl.textContent = 'Score: 0';

    var timerEl = document.createElement('span');
    timerEl.id          = 'wab-timer';
    timerEl.textContent = '\u23F1\uFE0F ' + BASE_DURATION + 's';

    hud.appendChild(scoreEl);
    hud.appendChild(timerEl);
    root.appendChild(hud);

    // 4×4 grid
    var grid = document.createElement('div');
    grid.className = 'wab-grid';

    for (var i = 0; i < GRID_SIZE; i++) {
      var cell = document.createElement('div');
      cell.className = 'wab-cell';
      cell.id        = 'wab-cell-' + i;
      // IIFE to capture i in the closure
      (function (idx) {
        cell.addEventListener('click', function () { handleCellClick(idx); });
      }(i));
      grid.appendChild(cell);
    }
    root.appendChild(grid);

    // End message
    var msgEl = document.createElement('p');
    msgEl.id        = 'wab-msg';
    msgEl.className = 'wab-msg';
    root.appendChild(msgEl);

    // Replay button
    var replayBtn = document.createElement('button');
    replayBtn.id        = 'wab-replay';
    replayBtn.className = 'wab-replay';
    replayBtn.textContent = '\uD83D\uDD04 Play Again';
    replayBtn.addEventListener('click', function () {
      stopTimers();
      startGame();
    });
    root.appendChild(replayBtn);

    frame.appendChild(root);
  }

  // ── Arcade module registration ───────────────────────────────────────────

  window.TaskItArcade.register({
    gameId: 'whac_a_bug',
    highScoreScreens: 'game',
    mount: function (frame, context) {
      _context = context || {
        submitScore: function (score) { return window.TaskItArcade.submitScore('whac_a_bug', score); },
        getHighScores: function () { return window.TaskItArcade.getHighScores('whac_a_bug'); },
      };
      _active = false;
      _over = false;
      showHighScores('', false);
    },
    unmount: function () {
      _screenVersion++;
      _active = false;
      stopTimers();
    },
    handleBack: function () {
      if (!_active) return false;
      endGame(true);
      return true;
    },
    addTime: function (seconds) {
      if (!_active || _over) return;
      var extra = seconds || 30;
      _timeLeft = Math.min(_timeLeft + extra, 999);
      updateHud();
    },
    getHighScore: function () {
      return null; // Scores are posted at round end, before refreshing the board.
    },
  });

}());
