(function () {
  'use strict';

  var $ = function (id) { return document.getElementById(id); };
  var PAGE_SIZE = 120;
  var LENT = '__lent__';

  // Colors are assigned by position in the settings lists, so any number of values works.
  var PALETTE = [
    'bg-indigo-50 text-indigo-800 border-indigo-200',
    'bg-rose-50 text-rose-800 border-rose-200',
    'bg-amber-50 text-amber-800 border-amber-200',
    'bg-emerald-50 text-emerald-800 border-emerald-200',
    'bg-sky-50 text-sky-800 border-sky-200',
    'bg-purple-50 text-purple-800 border-purple-200',
    'bg-orange-50 text-orange-800 border-orange-200',
    'bg-teal-50 text-teal-800 border-teal-200',
    'bg-pink-50 text-pink-800 border-pink-200',
    'bg-lime-50 text-lime-800 border-lime-200',
    'bg-cyan-50 text-cyan-800 border-cyan-200',
    'bg-red-50 text-red-800 border-red-200',
    'bg-yellow-50 text-yellow-800 border-yellow-200',
    'bg-slate-100 text-slate-700 border-slate-200',
  ];

  var state = {
    books: [], byId: {}, keys: {}, locations: [], genres: [],
    query: '', location: null, genre: null, lentOnly: false, sort: 'title',
    scanResult: null, // { isbn, book: {title, author} | null, state: 'looking' | 'done' }
    user: null, visible: [], rendered: 0, loaded: false,
    unread: {}, newOnly: false, // editors only: ids of books this editor has not marked as read
  };

  function esc(v) {
    return String(v === null || v === undefined ? '' : v).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function colorOf(list, value) {
    var i = state[list].indexOf(value);
    return i < 0 ? PALETTE[PALETTE.length - 1] : PALETTE[i % PALETTE.length];
  }

  function formatDate(iso) {
    var m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso || '');
    return m ? m[3] + '/' + m[2] + '/' + m[1] : String(iso || '');
  }

  function formatDateTime(iso) {
    var d = new Date(iso);
    if (isNaN(d)) return String(iso || '');
    return d.toLocaleString('he-IL', { timeZone: 'Asia/Jerusalem', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  }

  function today() {
    return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jerusalem' }).format(new Date());
  }

  // ---------- feedback ----------

  var toastTimer;
  function toast(msg, isError) {
    var t = $('toast');
    // A modal dialog sits in the top layer, so the toast has to live inside it to be seen.
    var open = document.querySelectorAll('dialog[open]');
    (open.length ? open[open.length - 1] : document.body).appendChild(t);
    t.textContent = msg;
    t.className = 'toast' + (isError ? ' error' : '');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.className = 'toast hidden'; }, 3800);
  }

  var FIELD_NAMES = { title: 'שם הספר', author: 'שם הסופר/ת', location: 'מיקום', genre: 'ז׳אנר', lentTo: 'שם השואל/ת', lentDate: 'תאריך', value: 'שם', newValue: 'שם' };
  function errorText(e) {
    var d = e.details || {};
    switch (e.code) {
      case 'NETWORK': return 'בעיית רשת. בדקו את החיבור לאינטרנט ונסו שוב.';
      case 'NO_TOKEN':
      case 'TOKEN_EXPIRED': return 'ההתחברות פגה. היכנסו שוב.';
      case 'INVALID_TOKEN': return 'ההתחברות לא תקינה. היכנסו שוב.';
      case 'NOT_EDITOR': return 'אין לך הרשאת עריכה.';
      case 'AUTH_UNAVAILABLE': return 'גוגל לא זמינה כרגע לאימות. נסו שוב בעוד רגע.';
      case 'CONFLICT': return 'מישהו אחר שינה את הספר בינתיים. הרשימה עודכנה, בדקו ונסו שוב.';
      case 'NOT_FOUND': return 'הפריט כבר לא קיים. רעננו את הדף.';
      case 'BUSY': return 'השרת עסוק כרגע. נסו שוב בעוד כמה שניות.';
      case 'EXISTS': return 'הערך הזה כבר קיים ברשימה.';
      case 'NO_KEY': return 'חסר מפתח Google Books בהגדרות הסקריפט. ההוראות ב-SETUP.md, חלק 10.';
      case 'QUOTA': return 'חרגנו ממכסת החיפושים של Google Books (להיום, או לדקה הנוכחית). נסו שוב בעוד זמן מה.';
      case 'API_DISABLED': return 'Books API לא מופעל בפרויקט של המפתח. ב-Google Cloud: APIs & Services ← Library ← Books API ← Enable.';
      case 'KEY_RESTRICTED': return 'המפתח מוגבל (לפי אתר, כתובת או API אחר) ולכן נדחה. ב-Credentials: Application restrictions: None, ו-API restrictions: Books API בלבד.';
      case 'BAD_KEY': return 'המפתח לא תקין. ודאו שהועתק במלואו לערך BOOKS_API_KEY בהגדרות הסקריפט.';
      case 'KEY_REJECTED': return 'Google דחתה את הבקשה. בדקו ב-Cloud ש-Books API מופעל ושהמפתח שייך לאותו פרויקט ולא מוגבל.' + (d.google ? '\nGoogle כתבה: ' + d.google : '');
      case 'SEARCH_FAILED': return 'החיפוש נכשל. נסו שוב בעוד רגע.' + (d.google ? '\nGoogle כתבה: ' + d.google : '');
      case 'IN_USE': return 'הערך נמצא בשימוש ב-' + d.count + ' ספרים.';
      case 'NOT_MIGRATED': return 'הגיליון עדיין לא הוכן (צריך להריץ migrate).';
      case 'NO_SEED': return 'חסר הקובץ dev/seed.csv של מצב הפיתוח.';
      case 'VALIDATION':
        if (d.reason === 'required') return 'חסר: ' + (FIELD_NAMES[d.field] || d.field);
        if (d.reason === 'too_long') return 'הטקסט ארוך מדי: ' + (FIELD_NAMES[d.field] || d.field);
        return 'הנתונים לא תקינים' + (d.field ? ': ' + (FIELD_NAMES[d.field] || d.field) : '') + '.';
      default: return 'משהו השתבש. נסו שוב.';
    }
  }

  /** Resolves true for the main button, 'alt' for the optional second choice, false for cancel. */
  function confirmBox(title, text, okLabel, danger, altLabel) {
    var dlg = $('confirmDialog');
    $('confirmTitle').textContent = title;
    $('confirmText').textContent = text;
    $('confirmOk').textContent = okLabel;
    $('confirmOk').className = 'btn-primary flex-1' + (danger ? ' danger' : '');
    $('confirmAlt').textContent = altLabel || '';
    $('confirmAlt').classList.toggle('hidden', !altLabel);
    return new Promise(function (resolve) {
      var answer = false;
      $('confirmOk').onclick = function () { answer = true; dlg.close(); };
      $('confirmAlt').onclick = function () { answer = 'alt'; dlg.close(); };
      $('confirmCancel').onclick = function () { dlg.close(); };
      dlg.addEventListener('close', function () { resolve(answer); }, { once: true });
      dlg.showModal();
    });
  }

  // ---------- auth ----------

  function setUser(user) {
    state.user = user;
    document.body.classList.toggle('is-editor', !!(user && user.isEditor));
    $('signInBtn').classList.toggle('hidden', !!user);
    $('userLine').classList.toggle('hidden', !user);
    $('userName').textContent = user ? 'מחובר/ת: ' + user.name : '';
    var notice = $('viewOnlyNotice');
    notice.classList.toggle('hidden', !user || user.isEditor);
    notice.textContent = user && !user.isEditor
      ? 'שלום ' + user.name + '! התחברת עם ' + user.email + '. לחשבון הזה יש הרשאת צפייה בלבד. אם צריך גם לערוך, בקשו מבעל הספרייה להוסיף אתכם לרשימת העורכים.'
      : '';
    state.unread = {};
    if (user && user.isEditor) loadReadMarks();
    else state.newOnly = false;
    renderNewBar();
    renderGrid();
    renderBanner();
  }

  // Google refuses to sign users in inside embedded webviews. Some of them identify
  // themselves in the user agent; others (WhatsApp on iPhone) do not, hence the delayed hint.
  var IN_APP_BROWSER = /FBAN|FBAV|FB_IAB|Instagram|WhatsApp|Line\/|; wv\)/i;

  function showSignInHelp(certain) {
    var help = $('signInHelp');
    help.textContent = certain
      ? 'גוגל לא מאפשרת להתחבר מתוך וואטסאפ, פייסבוק או אינסטגרם. פתחו את הקישור ב-Safari או ב-Chrome כדי להתחבר. לצפייה ולחיפוש אין צורך בזה.'
      : 'לא מצליחים להתחבר? אם פתחתם את הקישור מתוך וואטסאפ, פייסבוק או אינסטגרם, פתחו אותו ב-Safari או ב-Chrome.';
    help.classList.remove('hidden');
  }

  /** Shows the sign-in dialog. Resolves true once signed in, false if dismissed. */
  function promptSignIn(text) {
    var dlg = $('signInDialog');
    $('signInText').textContent = text;
    var inApp = IN_APP_BROWSER.test(navigator.userAgent);
    $('signInHelp').classList.add('hidden');
    if (inApp) showSignInHelp(true);
    var helpTimer = inApp ? null : setTimeout(function () { showSignInHelp(false); }, 8000);
    return new Promise(function (resolve) {
      var ok = false;
      function closed() { clearTimeout(helpTimer); resolve(ok); }
      dlg.addEventListener('close', closed, { once: true });
      dlg.showModal();
      api.renderSignIn($('googleBtn'), function () {
        ok = true;
        if (dlg.open) dlg.close();
        else resolve(true);
      }).catch(function (e) {
        showSignInHelp(inApp);
        toast(errorText(e), true);
      });
    });
  }

  async function refreshUser() {
    if (!api.getSession()) return setUser(null);
    try {
      setUser(await api.call('whoami'));
    } catch (e) {
      if (e.code === 'TOKEN_EXPIRED' || e.code === 'INVALID_TOKEN') api.dropToken();
      else toast(errorText(e), true);
      setUser(null);
    }
  }

  /**
   * Runs an authenticated call. If the hourly token has expired, asks to sign in again
   * on top of whatever is open (so typed form data survives) and retries once.
   */
  async function authed(action, payload) {
    try {
      return await api.call(action, payload);
    } catch (e) {
      if (['TOKEN_EXPIRED', 'NO_TOKEN', 'INVALID_TOKEN'].indexOf(e.code) === -1) {
        if (e.code === 'NOT_EDITOR') refreshUser();
        throw e;
      }
      api.dropToken();
      if (!(await promptSignIn('ההתחברות פגה. היכנסו שוב כדי להמשיך, מה שהקלדתם יישמר.'))) throw e;
      await refreshUser();
      return api.call(action, payload);
    }
  }

  // Writes go to the server one at a time, in the order they were made. What is on screen is
  // the last snapshot from the server plus the optimistic writes that are still on their way.
  var confirmed = null;
  var queue = [];
  var chain = Promise.resolve();
  var saving = {}; // ids of books with an unconfirmed change: their buttons are locked

  /** Applies a write locally, using the same rules as the server. Throws what the server would. */
  function predict(s, action, payload) {
    var out = Core.run(s, action, Object.assign({}, payload, { v: '' }), {
      email: '', now: new Date().toISOString(),
      uuid: function () { return crypto.randomUUID(); },
      hash: function () { return ''; }, // versions are checked by the server only
    });
    return { state: Core.apply(s, out), out: out };
  }

  function enqueue(action, payload, optimistic) {
    var op = { action: action, payload: payload, optimistic: optimistic };
    var drop = function () { queue.splice(queue.indexOf(op), 1); };
    queue.push(op);
    if (optimistic) show();
    var result = chain.then(async function () {
      try {
        var snap = await authed(action, payload);
        drop();
        applySnapshot(snap);
      } catch (e) {
        drop();
        if (optimistic) show();
        // Awaited, so callers that recover from the failure see the current books. After a
        // network error we don't know whether the write happened, so ask.
        if (e.code === 'CONFLICT' || e.code === 'NOT_FOUND' || (optimistic && e.code === 'NETWORK')) await load(true);
        throw e;
      }
    });
    chain = result.catch(function () {});
    return result;
  }

  /** Resolves once the server has confirmed the write. */
  function write(action, payload) {
    return enqueue(action, payload, false);
  }

  /**
   * Shows the result immediately and saves in the background. Resolves as soon as the screen
   * is updated, rejects if the change is invalid. A later failure goes to onFail, or to a dialog.
   * If signing in again is needed first, this waits like write().
   */
  async function writeFast(action, payload, what, onFail) {
    if (!api.canCall()) return write(action, payload);
    predict({ books: state.books, locations: state.locations, genres: state.genres }, action, payload);
    enqueue(action, payload, true).catch(function (e) {
      if (onFail && onFail(e)) return;
      saveFailed(what + '\n' + errorText(e));
    });
  }

  function saveFailed(message) {
    var dlg = $('saveErrorDialog'), text = $('saveErrorText');
    $('toast').className = 'toast hidden';
    if (dlg.open) {
      text.textContent += '\n\n' + message;
    } else {
      text.textContent = message;
      dlg.showModal();
    }
    if ($('panelDialog').open && $('panelTitle').textContent === LISTS_TITLE) renderLists(null);
  }

  window.addEventListener('beforeunload', function (ev) {
    if (!queue.length) return;
    ev.preventDefault();
    ev.returnValue = '';
  });

  // ---------- data ----------

  var dataVersion = 0;

  var knownIds = null;

  function applySnapshot(snap) {
    dataVersion++;
    // A book that was not in the previous snapshot is new for this editor until the server says otherwise.
    var ids = {};
    snap.books.forEach(function (b) { ids[b.id] = true; });
    if (knownIds && state.user && state.user.isEditor) {
      var fresh = false;
      Object.keys(ids).forEach(function (id) {
        if (!knownIds[id] && !state.unread[id] && !readPending[id]) { state.unread[id] = true; fresh = true; }
      });
      if (fresh) scheduleReadMarks();
    }
    knownIds = ids;
    confirmed = snap;
    state.loaded = true;
    show();
  }

  function show() {
    var s = confirmed;
    saving = {};
    queue.forEach(function (op) {
      if (!op.optimistic) return;
      try {
        var r = predict(s, op.action, op.payload);
        s = r.state;
        r.out.updates.forEach(function (b) { saving[b.id] = true; });
      } catch (e) { /* no longer applies to what the server has; its own response will say */ }
    });
    $('savingBadge').classList.toggle('hidden', !queue.some(function (op) { return op.optimistic; }));
    state.books = s.books.filter(function (b) { return !b.deleted; });
    state.locations = s.locations;
    state.genres = s.genres;
    state.byId = {};
    state.keys = {};
    state.books.forEach(function (b) {
      state.byId[b.id] = b;
      state.keys[b.id] = Logic.searchKey(b);
    });
    if (state.location && state.locations.indexOf(state.location) === -1) state.location = null;
    if (state.genre && state.genres.indexOf(state.genre) === -1) state.genre = null;
    render();
  }

  async function load(quiet) {
    var v = dataVersion;
    if (!state.loaded) {
      $('loading').classList.remove('hidden');
      $('loadError').classList.add('hidden');
    }
    $('refreshBtn').disabled = true;
    try {
      var snap = await api.load();
      // A write finished while this read was in flight: its snapshot is newer.
      if (v === dataVersion) applySnapshot(snap);
      if (quiet === 'manual') {
        toast('הרשימה עודכנה');
        loadReadMarks(); // marks made on another device
      }
    } catch (e) {
      if (state.loaded) toast(errorText(e), true);
      else {
        $('loadErrorText').textContent = errorText(e);
        $('loadError').classList.remove('hidden');
      }
    } finally {
      $('loading').classList.add('hidden');
      $('refreshBtn').disabled = false;
    }
  }

  // ---------- rendering ----------

  function render() {
    renderStats();
    renderChips();
    renderBanner();
    renderNewBar();
    renderGrid();
  }

  function renderStats() {
    var counts = {};
    state.books.forEach(function (b) { counts[b.location] = (counts[b.location] || 0) + 1; });
    var lent = state.books.filter(function (b) { return b.lentTo; }).length;
    var card = function (value, label, count, color) {
      var active = value === LENT ? state.lentOnly : value === null ? !state.location && !state.lentOnly : state.location === value;
      return '<button data-location="' + esc(value || '') + '" class="text-right rounded-2xl px-3.5 py-2.5 min-h-[52px] flex items-center justify-between gap-2 shadow-sm transition hover:shadow border-2 ' +
        (value === null ? 'bg-white ' : color + ' ') + (active ? '!border-library-900' : value === null ? 'border-parchment-300' : '') + '">' +
        '<span class="text-sm font-medium break-words min-w-0">' + esc(label) + '</span>' +
        '<span class="text-xl font-extrabold">' + count + '</span></button>';
    };
    $('stats').innerHTML = card(null, 'סה״כ ספרים', state.books.length) +
      state.locations.map(function (l) { return card(l, l, counts[l] || 0, colorOf('locations', l)); }).join('') +
      card(LENT, 'מושאלים', lent, 'bg-orange-50 text-orange-900 border-orange-200');
  }

  function chip(attr, value, label, active) {
    return '<button ' + attr + '="' + esc(value) + '" class="shrink-0 min-h-[44px] px-4 rounded-xl text-sm font-medium border transition ' +
      (active ? 'bg-library-900 text-white border-library-900' : 'bg-parchment-50 text-slate-700 border-parchment-300') + '">' + esc(label) + '</button>';
  }

  function renderChips() {
    $('genreChips').innerHTML = chip('data-genre', '', 'הכל', !state.genre) +
      state.genres.map(function (g) { return chip('data-genre', g, g, state.genre === g); }).join('');
    renderFilterSummary();
  }

  /** The three drop-downs show their current choice, so an active filter is visible while closed. */
  function renderFilterSummary() {
    var sortNames = { title: 'שם', author: 'סופר', location: 'מיקום' };
    var items = {
      rooms: [state.lentOnly ? 'מושאלים' : state.location || 'חדרים', !!(state.lentOnly || state.location)],
      genre: [state.genre || 'ז׳אנר', !!state.genre],
      sort: [state.sort === 'title' ? 'מיון' : 'מיון: ' + sortNames[state.sort], false],
    };
    Object.keys(items).forEach(function (k) {
      var on = items[k][1], toggle = $(k + 'Toggle');
      $(k + 'Label').textContent = items[k][0];
      toggle.classList.toggle('text-library-accent', on);
      toggle.classList.toggle('border-library-accent', on);
      toggle.classList.toggle('text-library-900', !on);
      toggle.classList.toggle('border-parchment-300', !on);
    });
  }

  ['rooms', 'genre', 'sort'].forEach(function (k) {
    $(k + 'Toggle').addEventListener('click', function () {
      var open = $(k + 'Panel').classList.toggle('hidden') === false;
      this.setAttribute('aria-expanded', String(open));
      $(k + 'Arrow').classList.toggle('rotate-180', open);
    });
  });

  function cardHtml(b) {
    var series = '';
    if (b.series || b.volume) {
      var parts = [];
      if (b.series) parts.push('סדרה: ' + esc(b.series));
      if (b.volume) parts.push('כרך ' + esc(b.volume));
      series = '<p class="text-sm text-series font-bold mt-1.5">' + parts.join(', ') + '</p>';
    }
    var lent = b.lentTo
      ? '<p class="mt-2.5 inline-block px-3 py-1.5 rounded-lg bg-orange-100 text-orange-900 text-sm font-bold">📤 מושאל ל-' + esc(b.lentTo) + ' מאז ' + esc(formatDate(b.lentDate)) + '</p>'
      : '';
    var btn = 'min-h-[44px] px-3.5 rounded-xl text-sm font-bold border transition inline-flex items-center justify-center ';
    var icon = 'min-w-[44px] px-0 ';
    var svg = function (d) { return '<svg class="w-5 h-5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" viewBox="0 0 24 24" aria-hidden="true"><path d="' + d + '"/></svg>'; };
    var isNew = !!(state.user && state.user.isEditor && state.unread[b.id]);
    // Its own full-width row: next to the other buttons it squeezes them on a phone.
    var actions = isNew && !saving[b.id]
      ? '<button data-act="read" class="' + btn + 'w-full bg-library-900 text-white border-library-900">' + svg('M5 13l4 4L19 7') + '<span class="mr-1.5">קראתי</span></button>'
      : '';
    actions += '<button data-act="share" class="' + btn + 'flex-1 bg-emerald-50 text-emerald-800 border-emerald-200">שתף בווצאפ</button>';
    if (state.user && state.user.isEditor && saving[b.id]) {
      actions += '<span class="min-h-[44px] inline-flex items-center px-3 text-sm font-bold text-slate-600">שומר...</span>';
    } else if (state.user && state.user.isEditor) {
      actions += (b.lentTo
        ? '<button data-act="return" class="' + btn + 'bg-orange-50 text-orange-900 border-orange-200">הוחזר</button>'
        : '<button data-act="lend" class="' + btn + 'bg-parchment-100 text-slate-700 border-parchment-300">השאל</button>') +
        '<button data-act="edit" title="עריכה" aria-label="עריכה" class="' + btn + icon + 'bg-parchment-100 text-slate-700 border-parchment-300">' + svg('M12 20h9M16.5 3.5a2.1 2.1 0 013 3L7 19l-4 1 1-4z') + '</button>' +
        '<button data-act="delete" title="מחיקה" aria-label="מחיקה" class="' + btn + icon + 'bg-red-50 text-red-800 border-red-200">' + svg('M3 6h18M8 6V4a1 1 0 011-1h6a1 1 0 011 1v2m2 0l-1 14a2 2 0 01-2 2H8a2 2 0 01-2-2L5 6m5 5v6m4-6v6') + '</button>';
    }
    return '<article data-id="' + esc(b.id) + '" class="bg-white border border-parchment-300 hover:border-library-gold/60 rounded-2xl p-4 shadow-sm hover:shadow-md transition flex flex-col justify-between gap-3">' +
      '<div><div class="flex items-start justify-between gap-2 mb-1.5">' +
      '<span class="px-2.5 py-1 rounded-lg text-sm font-bold border ' + colorOf('locations', b.location) + '">📍 ' + esc(b.location) + '</span>' +
      (b.genre ? '<span class="px-2.5 py-1 rounded-lg text-sm font-semibold ' + colorOf('genres', b.genre) + '">' + esc(b.genre) + '</span>' : '') +
      '</div><h3 class="text-lg font-extrabold text-library-900 leading-snug mt-2 break-words">' +
      (isNew ? '<span class="inline-block align-middle ml-2 px-2 py-0.5 rounded-md bg-[#7A4F17] text-white text-sm font-bold">חדש</span>' : '') + esc(b.title) + '</h3>' +
      '<p class="text-base font-medium text-slate-600 mt-1">✍️ ' + esc(b.author) + '</p>' + series + lent +
      '</div><div class="pt-3 border-t border-parchment-200 flex flex-wrap items-center gap-2">' + actions + '</div></article>';
  }

  /** The whole-library matches for the current search. Filters never affect this. */
  function searchMatches() {
    var s = state.scanResult;
    if (s) {
      if (s.state === 'looking') return [];
      var byIsbn = state.books.filter(function (b) { return b.isbn && Logic.normalizeIsbn(b.isbn) === s.isbn; });
      if (byIsbn.length) return byIsbn;
      return s.book ? Logic.search(state.books, s.book.title) : [];
    }
    var toks = Logic.tokens(state.query);
    if (!toks.length) return state.books;
    return state.books.filter(function (b) { return Logic.matchesTokens(state.keys[b.id], toks); });
  }

  function renderGrid() {
    if (!state.loaded) return;
    var list = searchMatches().filter(function (b) {
      return (!state.location || b.location === state.location) &&
        (!state.genre || b.genre === state.genre) && (!state.lentOnly || b.lentTo) &&
        (!state.newOnly || state.unread[b.id]);
    });
    state.visible = Logic.sortBooks(list, state.sort);
    $('visibleCount').textContent = state.visible.length;
    $('resetBtn').classList.toggle('hidden', !(state.query || state.scanResult || state.location || state.genre || state.lentOnly || state.newOnly));
    var grid = $('grid');
    state.rendered = Math.min(PAGE_SIZE, state.visible.length);
    grid.innerHTML = state.visible.length
      ? state.visible.slice(0, state.rendered).map(cardHtml).join('')
      : '<div class="col-span-full bg-white border border-parchment-300 rounded-2xl p-8 text-center space-y-2"><div class="text-4xl">📚</div><div class="text-lg font-bold text-library-900">אין ספרים להצגה</div>' + (state.books.length ? '<div class="text-base text-slate-600">נסו לשנות את החיפוש או לאפס את הסינונים</div>' : '') + '</div>';
  }

  function renderMore() {
    if (state.rendered >= state.visible.length) return;
    var next = state.visible.slice(state.rendered, state.rendered + PAGE_SIZE);
    state.rendered += next.length;
    $('grid').insertAdjacentHTML('beforeend', next.map(cardHtml).join(''));
  }

  function bannerHtml(tone, icon, title, text, buttons) {
    // The answer (found / not found) is the headline; sharing is a secondary, outlined action.
    var tones = {
      green: { box: 'bg-emerald-50 border-emerald-600 text-emerald-950', share: 'bg-white border-emerald-700 text-emerald-900' },
      amber: { box: 'bg-amber-50 border-amber-600 text-amber-950', share: 'bg-white border-amber-700 text-amber-900' },
      gray: { box: 'bg-white border-slate-400 text-slate-900', share: 'bg-white border-slate-500 text-slate-800' },
    };
    var t = tones[tone];
    return '<div class="mt-4 rounded-2xl p-4 border-2 ' + t.box + ' flex flex-col lg:flex-row lg:items-center justify-between gap-3.5">' +
      '<div class="flex items-center gap-3 min-w-0"><span class="text-4xl leading-none shrink-0" aria-hidden="true">' + icon + '</span><div class="min-w-0">' +
      '<div class="font-extrabold text-xl sm:text-2xl leading-snug">' + esc(title) + '</div>' +
      (text ? '<div class="text-base break-words mt-0.5">' + esc(text) + '</div>' : '') + '</div></div>' +
      (buttons.length ? '<div class="flex flex-wrap gap-2">' + buttons.map(function (b) {
        return '<button type="button" data-banner="' + b[0] + '" class="flex-1 min-h-[48px] px-4 rounded-xl font-bold text-base ' +
          (b[0] === 'add' ? 'bg-library-900 text-white border-2 border-library-900' : 'border-2 ' + t.share) + '">' + esc(b[1]) + '</button>';
      }).join('') + '</div>' : '') + '</div>';
  }

  var bannerShare = '';

  function renderBanner() {
    var el = $('banner');
    var s = state.scanResult;
    var q = state.query.trim();
    if (!state.loaded || (!s && !Logic.tokens(q).length)) {
      el.classList.add('hidden');
      el.innerHTML = '';
      return;
    }
    el.classList.remove('hidden');
    if (s && s.state === 'looking') {
      el.innerHTML = bannerHtml('gray', '⏳', 'בודק את הברקוד...', s.isbn, []);
      return;
    }
    var matches = searchMatches();
    var editor = state.user && state.user.isEditor;
    var label = s ? (s.book ? s.book.title : s.isbn) : q;

    if (matches.length) {
      var one = matches.length === 1 ? matches[0] : null;
      bannerShare = one
        ? '📖 בדקתי בספריית ריגר טבק: הספר "' + one.title + '" מאת ' + one.author + ' כבר קיים אצלנו בבית (' + one.location + ')!'
        : '📖 בדקתי בספריית ריגר טבק: יש לנו כבר ' + matches.length + ' ספרים שמתאימים לחיפוש "' + label + '"';
      // A product barcode can be shared by several titles, so a match on it is not proof.
      var unsure = s && !Logic.isIsbn13(s.isbn);
      el.innerHTML = bannerHtml(unsure ? 'amber' : 'green', unsure ? '👀' : '✅',
        unsure ? 'יש בספרייה ספר עם הברקוד הזה. בדקו שזה אותו ספר' : one ? 'קיים בספרייה' : 'קיים בספרייה: ' + matches.length + ' ספרים תואמים',
        one ? one.title + ', נמצא ב: ' + one.location + (one.lentTo ? ' (כרגע מושאל ל-' + one.lentTo + ')' : '') : 'המיקום של כל ספר מופיע ברשימה למטה',
        [['share', 'שתף בווצאפ']]);
    } else if (s && !s.book) {
      // No ISBN match and no title to search by: this proves nothing, so no "you can buy it".
      el.innerHTML = bannerHtml('gray', '❓', 'לא הצלחנו לזהות את הספר לפי הברקוד',
        'זה לא אומר שהוא לא בספרייה. הקלידו את שם הספר או הסופר בשורת החיפוש.',
        editor ? [['add', 'קניתי, הוסף לספרייה']] : []);
    } else {
      bannerShare = 'היי! בדקתי בספריית ריגר טבק והספר "' + label + '" לא מופיע ברשימה. לקנות אותו? 📖';
      el.innerHTML = bannerHtml('amber', '🛒', 'לא נמצא, אפשר לקנות',
        s ? 'חיפשנו לפי הברקוד ולפי השם "' + label + '". אם השם בספרייה כתוב אחרת, נסו להקליד אותו.' : '"' + label + '" לא מופיע ברשימת הספרים',
        [['share', 'שליחה בווצאפ']].concat(editor ? [['add', 'קניתי, הוסף לספרייה']] : []));
    }
  }

  function whatsapp(text) {
    window.open('https://wa.me/?text=' + encodeURIComponent(text), '_blank', 'noopener,noreferrer');
  }

  // ---------- add / edit ----------

  var form = $('bookForm');
  var editing = null; // { id, v, base } when editing (base: the book as loaded), { id } when adding
  var formSession = 0; // bumped whenever the form is opened or closed; stale async results check it
  $('bookDialog').addEventListener('close', function () { formSession++; });
  var FORM_FIELDS = { title: 'שם הספר', author: 'סופר/ת', location: 'מיקום', genre: 'ז׳אנר', series: 'סדרה', volume: 'כרך', isbn: 'ISBN' };

  // A value that is no longer in the list is not offered: the server would reject it.
  function fillSelect(select, values, value, placeholder, required) {
    if (values.indexOf(value) === -1) value = '';
    // A required field's prompt is not a choice: it shows in the closed field but is left out of the picker.
    select.innerHTML = '<option value=""' + (required ? ' disabled hidden' : '') + '>' + esc(placeholder) + '</option>' +
      values.map(function (v) { return '<option value="' + esc(v) + '">' + esc(v) + '</option>'; }).join('');
    select.value = value || '';
  }

  /** tbrId: the TBR wish this new book comes from. It moves to "bought" only when the book is saved. */
  function openBookForm(book, prefill, tbrId) {
    var src = book || prefill || {};
    formSession++;
    editing = book ? { id: book.id, v: book.v, base: book } : { id: crypto.randomUUID(), tbrId: tbrId || '' };
    form.reset();
    closeSuggest();
    locationTouched = false;
    $('locationHint').classList.add('hidden');
    $('volumeHint').classList.add('hidden');
    $('bookDialogTitle').textContent = book ? 'עריכת ספר' : 'הוספת ספר חדש';
    ['title', 'author', 'series', 'volume', 'isbn'].forEach(function (k) { form.elements[k].value = src[k] || ''; });
    fillSelect(form.elements.location, state.locations, book ? book.location : '', 'בחרו מיקום...', true);
    fillSelect(form.elements.genre, state.genres, book ? book.genre : '', 'ללא ז׳אנר');
    $('bookFormError').classList.add('hidden');
    if (book) {
      var gone = [['location', 'locations'], ['genre', 'genres']].filter(function (k) {
        return book[k[0]] && state[k[1]].indexOf(book[k[0]]) === -1;
      }).map(function (k) { return FORM_FIELDS[k[0]] + ' "' + book[k[0]] + '" כבר לא ברשימה. בחרו ערך אחר.'; });
      if (gone.length) showFormError(gone.join('\n'));
    }
    $('lookupStatus').textContent = '';
    $('bookDialog').showModal();
  }

  function showFormError(text) {
    $('bookFormError').textContent = text;
    $('bookFormError').classList.remove('hidden');
  }

  /**
   * Someone else changed the book while this form was open. Fields the user did not touch
   * take the current value, fields they did touch keep their text, and both are listed.
   * The next save is made against the current version.
   */
  function rebaseForm() {
    var cur = state.byId[editing.id];
    if (!cur) return 'מישהו אחר מחק את הספר בינתיים. אם צריך, אפשר לשחזר אותו מסל המחזור.';
    var base = editing.base, mine = formPayload(), lines = [];
    Object.keys(FORM_FIELDS).forEach(function (k) {
      var theirs = cur[k];
      if (theirs === base[k]) return;
      if (mine[k] === base[k]) {
        if (k === 'location') fillSelect(form.elements.location, state.locations, theirs, 'בחרו מיקום...', true);
        else if (k === 'genre') fillSelect(form.elements.genre, state.genres, theirs, 'ללא ז׳אנר');
        else form.elements[k].value = theirs;
        lines.push('• ' + FORM_FIELDS[k] + ': עודכן ל"' + theirs + '"');
      } else if (mine[k] !== theirs) {
        lines.push('• ' + FORM_FIELDS[k] + ': בספרייה עכשיו "' + theirs + '", אצלך "' + mine[k] + '"');
      }
    });
    if (cur.lentTo !== base.lentTo) lines.push('• ' + (cur.lentTo ? 'הספר הושאל ל-' + cur.lentTo : 'הספר סומן כהוחזר'));
    editing.v = cur.v;
    editing.base = cur;
    return 'מישהו אחר שינה את הספר בינתיים. טענו את הגרסה העדכנית.' +
      (lines.length ? '\n' + lines.join('\n') : '') + '\nבדקו ולחצו "שמור ספר" שוב.';
  }

  function formPayload() {
    var el = form.elements;
    var p = { id: editing.id };
    if (editing.v) p.v = editing.v;
    ['title', 'author', 'series', 'volume', 'isbn'].forEach(function (k) { p[k] = el[k].value; });
    p.location = el.location.value;
    p.genre = el.genre.value;
    return p;
  }

  function describeMatches(matches) {
    return matches.map(function (m) {
      return '• ' + m.title + (m.volume ? ' (כרך ' + m.volume + ')' : '') + ', ' + m.author + ' (' + m.location + ')';
    }).join('\n');
  }

  /** Resolves 'saved', 'restored' (the user chose to restore a deleted match) or false (cancelled). */
  async function saveWithDuplicateCheck(action, payload) {
    try {
      await write(action, payload);
      return 'saved';
    } catch (e) {
      if (e.code !== 'DUPLICATE') throw e;
      var level = e.details.level, matches = e.details.matches, list = describeMatches(matches);
      var answer;
      if (level === 'deleted') {
        answer = await confirmBox('הספר הזה נמצא בסל המחזור', 'ספר כזה נמחק בעבר:\n' + list + '\nאפשר לשחזר אותו במקום להוסיף שורה חדשה.',
          'שחזר', false, 'הוסף כספר חדש');
        if (answer === true) {
          await write('restore', { id: matches[0].id });
          return 'restored';
        }
      } else if (level === 'hard') {
        answer = await confirmBox('הספר הזה כבר קיים בספרייה', 'נמצא ספר עם אותו שם וסופר/ת, או עם אותו ברקוד:\n' + list, 'שמור בכל זאת', true);
      } else {
        answer = await confirmBox('יש ספר בשם הזה', 'יש בספרייה ספר עם אותו שם, אולי של מישהו אחר:\n' + list, 'זה ספר אחר, שמור', false);
      }
      if (!answer) return false;
      payload.allow = (payload.allow || []).concat([level]);
      return saveWithDuplicateCheck(action, payload);
    }
  }

  /** True when the local copy of the rules accepts the new book. A duplicate or an invalid value goes the slow way, which asks the user. */
  async function canAddFast(p) {
    if (!api.canCall()) return false;
    try {
      predict({ books: state.books, locations: state.locations, genres: state.genres }, 'add', p);
      return true;
    } catch (e) {
      return false;
    }
  }

  /** Title, author etc. unchanged: the server won't ask about duplicates, so no need to wait for it. */
  function isQuickEdit(p) {
    return ['title', 'author', 'series', 'volume', 'isbn'].every(function (k) {
      return p[k].replace(/\s+/g, ' ').trim() === (editing.base[k] || '');
    });
  }

  // ---------- author suggestions ----------

  var authorInput = form.elements.author;
  var locationTouched = false; // the user chose a location by hand: stop choosing it for them

  /**
   * A list of existing values under a text field (authors, series), opened after 3 letters. Mouse, keyboard
   * (arrows, Enter picks without submitting, Escape closes only the list) and screen readers are handled here.
   * find(text) -> [{ text, count, data }]; onPick(item) runs after the field was filled; onLeave() on blur.
   */
  function suggestField(input, box, prefix, find, onPick, onLeave) {
    var items = [], idx = -1;
    function close() {
      items = [];
      idx = -1;
      box.classList.add('hidden');
      box.innerHTML = '';
      input.setAttribute('aria-expanded', 'false');
      input.removeAttribute('aria-activedescendant');
    }
    function render() {
      box.innerHTML = items.map(function (it, i) {
        return '<li role="option" id="' + prefix + i + '" data-i="' + i + '" aria-selected="' + (i === idx) + '" class="min-h-[44px] px-3 py-2 flex items-center justify-between gap-3 rounded-lg cursor-pointer text-base ' +
          (i === idx ? 'bg-parchment-200' : 'hover:bg-parchment-100') + '"><span class="min-w-0 break-words font-medium">' + esc(it.text) +
          '</span><span class="text-sm text-slate-600 shrink-0">' + it.count + (it.count === 1 ? ' ספר' : ' ספרים') + '</span></li>';
      }).join('');
      box.classList.toggle('hidden', !items.length);
      input.setAttribute('aria-expanded', String(items.length > 0));
      if (idx >= 0) input.setAttribute('aria-activedescendant', prefix + idx);
      else input.removeAttribute('aria-activedescendant');
    }
    function pick(i) {
      var it = items[i];
      if (!it) return;
      input.value = it.text;
      close();
      onPick(it);
    }
    input.addEventListener('input', function () {
      items = find(input.value);
      idx = -1;
      render();
    });
    input.addEventListener('keydown', function (e) {
      var open = items.length > 0;
      if (e.key === 'Escape' && open) {
        e.preventDefault(); // closes the list, not the whole dialog
        close();
      } else if (open && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
        e.preventDefault();
        idx = (idx + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
        render();
      } else if (open && e.key === 'Enter' && idx >= 0) {
        e.preventDefault(); // picks the suggestion, does not submit the form
        pick(idx);
      }
    });
    input.addEventListener('blur', function () {
      close();
      if (onLeave) onLeave();
    });
    // mousedown keeps the focus in the field; the choice is made on click.
    box.addEventListener('mousedown', function (e) { e.preventDefault(); });
    box.addEventListener('click', function (e) {
      var li = e.target.closest('[data-i]');
      if (li) pick(Number(li.dataset.i));
    });
    return close;
  }

  /** Only when adding a book, and never over a location the user picked. */
  function autoLocation(location) {
    if (!editing || editing.base || locationTouched) return;
    if (!location || state.locations.indexOf(location) === -1) return;
    form.elements.location.value = location;
    $('locationHint').textContent = 'המיקום נבחר לפי שאר הספרים של הסופר/ת. אפשר לשנות.';
    $('locationHint').classList.remove('hidden');
  }

  var closeAuthorSuggest = suggestField(authorInput, $('authorSuggest'), 'authorOpt', function (text) {
    return Logic.suggestAuthors(state.books, text, 6).map(function (a) { return { text: a.author, count: a.count, data: a }; });
  }, function (it) {
    autoLocation(it.data.location);
  }, function () {
    // Typed a full name that is already in the library: same help as picking it.
    autoLocation(Logic.authorLocation(state.books, authorInput.value));
  });

  // Series: picking one also fills what is known (author, next volume) when those fields are still empty.
  var closeSeriesSuggest = suggestField(form.elements.series, $('seriesSuggest'), 'seriesOpt', function (text) {
    return Logic.suggestSeries(state.books, text, 6).map(function (s) { return { text: s.series, count: s.count, data: s }; });
  }, function (it) {
    if (editing && !editing.base) { // only when adding a book
      if (!form.elements.author.value.trim() && it.data.author) form.elements.author.value = it.data.author;
      if (!form.elements.volume.value.trim() && it.data.next) {
        form.elements.volume.value = it.data.next;
        $('volumeHint').textContent = 'הכרך הבא לפי הכרכים שיש בספרייה. אפשר לשנות.';
        $('volumeHint').classList.remove('hidden');
      }
    }
    form.elements.volume.focus();
  });
  form.elements.volume.addEventListener('input', function () { $('volumeHint').classList.add('hidden'); });

  function closeSuggest() {
    closeAuthorSuggest();
    closeSeriesSuggest();
  }

  form.elements.location.addEventListener('change', function () {
    locationTouched = true;
    $('locationHint').classList.add('hidden');
  });

  /** A background edit failed: bring the form back with what the user had entered. */
  function reopenFailedEdit(base, p, e) {
    if (document.querySelector('dialog[open]')) return false;
    openBookForm(base);
    ['title', 'author', 'series', 'volume', 'isbn'].forEach(function (k) { form.elements[k].value = p[k]; });
    ['location', 'genre'].forEach(function (k) { form.elements[k].value = p[k]; });
    showFormError(e.code === 'CONFLICT' || e.code === 'NOT_FOUND' ? rebaseForm() : 'השינוי לא נשמר. ' + errorText(e));
    return true;
  }

  form.addEventListener('submit', async function (ev) {
    ev.preventDefault();
    var p = formPayload();
    var err = $('bookFormError');
    err.classList.add('hidden');
    var missing = !p.title.trim() ? 'title' : !p.author.trim() ? 'author' : !p.location.trim() ? 'location' : null;
    if (missing) {
      err.textContent = errorText({ code: 'VALIDATION', details: { reason: 'required', field: missing } });
      err.classList.remove('hidden');
      return;
    }
    var btn = form.querySelector('[type=submit]');
    if (btn.disabled) return;
    btn.disabled = true;
    var isEdit = !!editing.v;
    var fromTbr = editing.tbrId || '';
    try {
      var result;
      if (isEdit && isQuickEdit(p)) {
        var base = editing.base;
        await writeFast('edit', p, 'העריכה של "' + base.title + '" לא נשמרה.', function (e) { return reopenFailedEdit(base, p, e); });
        result = 'saved';
      } else if (!isEdit && (await canAddFast(p))) {
        // The same rules run here first, so the book shows at once. The server stays the judge:
        // if it finds a duplicate we could not see (e.g. in the recycle bin), the usual question appears then.
        var title = p.title;
        await writeFast('add', p, 'ההוספה של "' + title + '" לא נשמרה.', function (e) {
          if (e.code !== 'DUPLICATE') return false;
          saveWithDuplicateCheck('add', p).then(function (r) {
            if (r) toast(r === 'restored' ? 'הספר שוחזר מסל המחזור' : 'הספר נוסף לספרייה');
          }).catch(function (e2) { saveFailed('ההוספה של "' + title + '" לא נשמרה.\n' + errorText(e2)); });
          return true;
        });
        result = 'saved';
      } else {
        result = await saveWithDuplicateCheck(isEdit ? 'edit' : 'add', p);
      }
      if (result) {
        $('bookDialog').close();
        if (fromTbr) tbrBought(fromTbr);
        if (!isEdit) clearSearch();
        toast(result === 'restored' ? 'הספר שוחזר מסל המחזור' : isEdit ? 'השינויים נשמרו' : 'הספר נוסף לספרייה');
      }
    } catch (e) {
      showFormError(isEdit && (e.code === 'CONFLICT' || e.code === 'NOT_FOUND') ? rebaseForm() : errorText(e));
    } finally {
      btn.disabled = false;
    }
  });

  $('formScanBtn').addEventListener('click', async function () {
    var session = formSession;
    var isbn = await Scanner.scan();
    if (!isbn || session !== formSession) return;
    form.elements.isbn.value = isbn;
    var status = $('lookupStatus');
    status.textContent = 'מחפש את פרטי הספר...';
    var info = await Scanner.lookup(isbn);
    // The form was closed, or reopened for another book, while we were waiting.
    if (session !== formSession) return;
    if (!info) {
      status.textContent = 'לא נמצאו פרטים לברקוד הזה. אפשר למלא ידנית.';
      return;
    }
    // Only fill what is still empty: never overwrite something the user typed.
    if (!form.elements.title.value.trim()) form.elements.title.value = info.title;
    if (!form.elements.author.value.trim()) form.elements.author.value = info.author;
    status.textContent = 'נמצא: ' + info.title + (info.author ? ', ' + info.author : '');
  });

  // ---------- lending ----------

  var lending = null;

  function openLendForm(book) {
    lending = { id: book.id, v: book.v, title: book.title };
    var f = $('lendForm');
    f.reset();
    f.elements.lentDate.value = today();
    $('lendBookName').textContent = book.title + ', ' + book.author;
    $('lendFormError').classList.add('hidden');
    $('lendDialog').showModal();
  }

  $('lendForm').addEventListener('submit', async function (ev) {
    ev.preventDefault();
    var f = this, btn = f.querySelector('[type=submit]');
    if (btn.disabled) return;
    btn.disabled = true;
    try {
      await writeFast('lend', { id: lending.id, v: lending.v, lentTo: f.elements.lentTo.value, lentDate: f.elements.lentDate.value || today() },
        'ההשאלה של "' + lending.title + '" ל-' + f.elements.lentTo.value + ' לא נשמרה.');
      $('lendDialog').close();
      toast('הספר סומן כמושאל');
    } catch (e) {
      var message = errorText(e);
      if (e.code === 'CONFLICT' || e.code === 'NOT_FOUND') {
        var cur = state.byId[lending.id];
        if (!cur) message = 'מישהו אחר מחק את הספר בינתיים.';
        else if (cur.lentTo) message = 'הספר כבר מושאל ל-' + cur.lentTo + '.';
        else {
          lending.v = cur.v;
          message = 'מישהו אחר שינה את הספר בינתיים. טענו את הגרסה העדכנית, לחצו "השאל" שוב.';
        }
      }
      $('lendFormError').textContent = message;
      $('lendFormError').classList.remove('hidden');
    } finally {
      btn.disabled = false;
    }
  });

  // ---------- card actions ----------

  var pending = {};

  async function cardAction(act, book) {
    if (act === 'share') {
      return whatsapp('📖 "' + book.title + '" מאת ' + book.author + ' נמצא בספריית ריגר טבק (' + book.location + ')' + (book.lentTo ? ', כרגע מושאל ל-' + book.lentTo : ''));
    }
    if (act === 'edit') return openBookForm(book);
    if (act === 'lend') return openLendForm(book);
    if (act === 'read') return markRead([book.id]);
    if (pending[book.id] || saving[book.id]) return;
    if (act === 'delete' && !(await confirmBox('מחיקת ספר', 'למחוק את "' + book.title + '"?\nאפשר יהיה לשחזר אותו מסל המחזור.', 'מחק', true))) return;
    if (act === 'return' && !(await confirmBox('החזרת ספר', '"' + book.title + '" חזר מ-' + book.lentTo + '?', 'הוחזר', false))) return;
    pending[book.id] = true;
    try {
      await writeFast(act, { id: book.id, v: book.v },
        (act === 'delete' ? 'המחיקה של "' : 'ההחזרה של "') + book.title + '" לא נשמרה.');
      toast(act === 'delete' ? 'הספר הועבר לסל המחזור' : 'הספר סומן כהוחזר');
    } catch (e) {
      toast(errorText(e), true);
    } finally {
      delete pending[book.id];
    }
  }

  // ---------- panels ----------

  function openPanel(title) {
    $('panelTitle').textContent = title;
    $('panelBody').innerHTML = '<div class="py-8"><div class="spinner mx-auto"></div></div>';
    $('panelDialog').classList.remove('tbr-fixed');
    if (!$('panelDialog').open) $('panelDialog').showModal();
  }

  async function openBin() {
    openPanel('סל מחזור');
    var body = $('panelBody');
    var list;
    try {
      await chain;
      var both = await Promise.all([authed('listDeleted'), authed('listDeletedTbr')]);
      list = both[0].concat(both[1].items.map(function (x) { return Object.assign({ kind: 'tbr' }, x); }));
    } catch (e) {
      body.innerHTML = '<p class="text-sm text-red-700 font-bold">' + esc(errorText(e)) + '</p>';
      return;
    }
    if (!list.length) {
      body.innerHTML = '<p class="text-sm text-slate-600 text-center py-6">סל המחזור ריק</p>';
      return;
    }
    list.sort(function (a, b) { return String(b.deletedAt).localeCompare(String(a.deletedAt)); });
    body.innerHTML = '<ul class="space-y-2">' + list.map(function (b) {
      var isTbr = b.kind === 'tbr';
      return '<li class="bg-white border border-parchment-300 rounded-2xl p-3" data-id="' + esc(b.id) + '">' +
        '<div class="font-bold text-base break-words">' + (isTbr ? '<span class="inline-block ml-2 px-2 py-0.5 rounded-lg text-sm font-bold bg-sky-50 text-sky-800 border border-sky-200">TBR' + (b.status === 'bought' ? ': נקנה' : '') + '</span>' : '') + esc(b.title) + '</div>' +
        '<div class="text-sm text-slate-600">' + esc(isTbr ? [b.author, b.series ? 'סדרה: ' + b.series + (b.volume ? ', כרך ' + b.volume : '') : ''].filter(Boolean).join(' · ') : b.author + ' · ' + b.location) + '</div>' +
        '<div class="text-sm text-slate-600 mt-1">נמחק ע״י ' + esc(b.deletedBy) + ' ב-' + esc(formatDateTime(b.deletedAt)) + '</div>' +
        '<div class="flex gap-3 mt-3"><button data-bin="restore" class="btn-secondary text-sm flex-1">שחזור</button>' +
        '<button data-bin="purge" class="btn-primary danger text-sm flex-1">מחיקה לצמיתות</button></div></li>';
    }).join('') + '</ul>';
    body.onclick = async function (ev) {
      var btn = ev.target.closest('[data-bin]');
      if (!btn) return;
      var id = btn.closest('[data-id]').dataset.id;
      var book = list.filter(function (b) { return b.id === id; })[0];
      var action = btn.dataset.bin;
      if (book.kind === 'tbr') {
        if (action === 'purge' && !(await confirmBox('מחיקה לצמיתות', '"' + book.title + '" יימחק מהרשימה ולא יופיע יותר בסל המחזור.', 'מחק לצמיתות', true))) return;
        btn.disabled = true;
        try {
          if (action === 'purge') {
            await authed('purgeTbr', { id: id });
            toast('נמחק לצמיתות');
          } else {
            tbrSync((await authed('restoreTbr', { id: id })).items);
            toast('הוחזר לרשימת ה-TBR' + (book.status === 'bought' ? ' (בנקנו)' : ''));
          }
          openBin();
        } catch (e) {
          btn.disabled = false;
          toast(e.code === 'DUPLICATE' ? 'כבר יש ברשימה ספר כזה. אי אפשר לשחזר כפילות.' : errorText(e), true);
        }
        return;
      }
      if (action === 'purge' && !(await confirmBox('מחיקה לצמיתות', '"' + book.title + '" יימחק מהגיליון ולא יופיע יותר בסל המחזור.', 'מחק לצמיתות', true))) return;
      btn.disabled = true;
      try {
        await write(action, { id: id });
        toast(action === 'purge' ? 'הספר נמחק לצמיתות' : 'הספר שוחזר');
        openBin();
      } catch (e) {
        btn.disabled = false;
        toast(errorText(e), true);
      }
    };
  }

  var LISTS_TITLE = 'מיקומים וז׳אנרים';
  var KIND_NAMES = { location: 'המיקום', genre: 'הז׳אנר', series: 'הסדרה' };

  function parseJson(s) {
    try { return s ? JSON.parse(s) : null; } catch (e) { return null; }
  }

  function logSentence(e) {
    var who = e.name, b = parseJson(e.before), a = parseJson(e.after);
    var book = '"' + e.title + '"';
    if (!e.bookId) {
      var kind = KIND_NAMES[(a && a.kind) || (b && b.kind)] || 'הערך';
      if (e.action === 'add') return who + ' הוסיף/ה את ' + kind + ' "' + a.value + '"';
      if (e.action === 'edit') return who + ' שינה/תה את ' + kind + ' "' + b.value + '" ל"' + a.value + '" (' + a.books + ' ספרים)';
      return who + ' הסיר/ה את ' + kind + ' "' + (b && b.value) + '"' + (a ? ' והעביר/ה ' + a.books + ' ספרים ל"' + a.movedTo + '"' : '');
    }
    switch (e.action) {
      case 'add': return who + ' הוסיף/ה את ' + book;
      case 'edit': {
        var labels = { title: 'שם', author: 'סופר/ת', genre: 'ז׳אנר', location: 'מיקום', series: 'סדרה', volume: 'כרך', isbn: 'ISBN' };
        var diffs = Object.keys(labels).filter(function (k) { return b && a && (b[k] || '') !== (a[k] || ''); })
          .map(function (k) { return labels[k] + ': ' + (b[k] || 'ריק') + ' ← ' + (a[k] || 'ריק'); });
        return who + ' ערך/ה את ' + book + (diffs.length ? ' (' + diffs.join('; ') + ')' : '');
      }
      case 'delete': return who + ' מחק/ה את ' + book;
      case 'restore': return who + ' שחזר/ה את ' + book;
      case 'purge': return who + ' מחק/ה לצמיתות את ' + book;
      case 'lend': return who + ' השאיל/ה את ' + book + (a ? ' ל-' + a.lentTo : '');
      case 'return': return who + ' סימן/ה ש' + book + ' הוחזר' + (b && b.lentTo ? ' מ-' + b.lentTo : '');
      default: return who + ': ' + e.action + ' ' + book;
    }
  }

  async function openLog() {
    openPanel('יומן שינויים');
    var body = $('panelBody');
    body.onclick = null;
    try {
      await chain;
      var list = await authed('getLog');
      body.innerHTML = list.length
        ? '<ul class="divide-y divide-parchment-200">' + list.map(function (e) {
          return '<li class="py-3 text-base">' + esc(logSentence(e)) + '<div class="text-sm text-slate-600">ב-' + esc(formatDateTime(e.time)) + '</div></li>';
        }).join('') + '</ul>'
        : '<p class="text-sm text-slate-600 text-center py-6">עדיין אין שינויים</p>';
    } catch (e) {
      body.innerHTML = '<p class="text-sm text-red-700 font-bold">' + esc(errorText(e)) + '</p>';
    }
  }

  /** mode: null, or { kind, value, type: 'rename' | 'move' } for the row being worked on. */
  function renderLists(mode) {
    var section = function (kind, title, key) {
      var rows = state[key].map(function (v) {
        var count = state.books.filter(function (b) { return b[kind] === v; }).length;
        var inner;
        if (mode && mode.kind === kind && mode.value === v && mode.type === 'rename') {
          inner = '<input class="field" data-input value="' + esc(v) + '" maxlength="100" aria-label="שם חדש" />' +
            '<div class="flex gap-2 mt-2"><button data-do="rename" class="btn-primary text-sm flex-1">שמור</button><button data-do="cancel" class="btn-secondary text-sm flex-1">ביטול</button></div>';
        } else if (mode && mode.kind === kind && mode.value === v && mode.type === 'move') {
          var others = state[key].filter(function (x) { return x !== v; });
          inner = '<p class="text-base">"' + esc(v) + '" נמצא בשימוש ב-' + count + ' ספרים. ' +
            (others.length ? 'בחרו לאן להעביר אותם ואז הוא יוסר:' : 'צריך להוסיף ערך אחר לפני שאפשר להסיר אותו.') + '</p>' +
            (others.length ? '<select class="field mt-2" data-input><option value="">בחרו...</option>' + others.map(function (x) { return '<option>' + esc(x) + '</option>'; }).join('') + '</select>' : '') +
            '<div class="flex gap-2 mt-2">' + (others.length ? '<button data-do="move" class="btn-primary danger text-sm flex-1">העבר והסר</button>' : '') + '<button data-do="cancel" class="btn-secondary text-sm flex-1">ביטול</button></div>';
        } else {
          inner = '<div class="flex flex-wrap items-center gap-x-3 gap-y-2"><span class="px-2.5 py-1 rounded-lg text-sm font-bold border ' + colorOf(key, v) + '">' + esc(v) + '</span>' +
            '<span class="text-sm text-slate-600 flex-1">' + count + ' ספרים</span>' +
            '<div class="flex gap-2 w-full sm:w-auto"><button data-do="edit" class="btn-secondary text-sm flex-1 sm:flex-none">שינוי שם</button>' +
            '<button data-do="remove" class="btn-secondary text-sm flex-1 sm:flex-none !text-red-800">הסרה</button></div></div>';
        }
        return '<li class="bg-white border border-parchment-300 rounded-2xl p-3" data-kind="' + kind + '" data-value="' + esc(v) + '">' + inner + '</li>';
      }).join('');
      return '<h3 class="text-lg font-extrabold mt-5 mb-2">' + title + '</h3><ul class="space-y-2">' + rows + '</ul>' +
        '<div class="flex gap-2 mt-2" data-kind="' + kind + '"><input class="field min-w-0" data-input placeholder="הוספת ערך חדש..." maxlength="100" /><button data-do="add" class="btn-primary text-sm shrink-0">הוסף</button></div>';
    };
    $('panelBody').innerHTML = section('location', 'מיקומים', 'locations') + section('genre', 'ז׳אנרים', 'genres');
  }

  function openLists() {
    openPanel(LISTS_TITLE);
    renderLists(null);
    var body = $('panelBody');
    var busy = false;
    body.onclick = async function (ev) {
      var btn = ev.target.closest('[data-do]');
      if (!btn || busy) return;
      var row = btn.closest('[data-kind]');
      var kind = row.dataset.kind, value = row.dataset.value;
      var input = row.querySelector('[data-input]');
      var run = async function (action, payload, msg) {
        busy = true;
        btn.disabled = true;
        try {
          await writeFast(action, payload, 'השינוי ברשימה לא נשמר.');
          renderLists(null);
          toast(msg);
        } catch (e) {
          if (e.code === 'IN_USE') renderLists({ kind: kind, value: value, type: 'move' });
          else toast(errorText(e), true);
        } finally {
          busy = false;
          btn.disabled = false;
        }
      };
      switch (btn.dataset.do) {
        case 'cancel': return renderLists(null);
        case 'edit': return renderLists({ kind: kind, value: value, type: 'rename' });
        case 'add': return run('addValue', { kind: kind, value: input.value }, 'נוסף');
        case 'rename': return run('renameValue', { kind: kind, value: value, newValue: input.value }, 'השם עודכן');
        case 'move':
          if (!input.value) return toast('בחרו לאן להעביר את הספרים', true);
          return run('removeValue', { kind: kind, value: value, moveTo: input.value }, 'הספרים הועברו והערך הוסר');
        case 'remove': {
          if (state.books.some(function (b) { return b[kind] === value; })) return renderLists({ kind: kind, value: value, type: 'move' });
          if (!(await confirmBox('הסרה', 'להסיר את "' + value + '" מהרשימה?', 'הסר', true))) return;
          return run('removeValue', { kind: kind, value: value }, 'הוסר');
        }
      }
    };
  }

  // ---------- series ----------

  var SERIES_TITLE = 'סדרות';
  var seriesStatus = {}; // normalized name -> 'open' | 'done'

  function setSeriesStatusMap(list) {
    seriesStatus = {};
    list.forEach(function (s) { seriesStatus[Logic.normalize(s.name)] = s.status; });
  }

  function seriesChip(n, have) {
    return '<span class="inline-flex items-center justify-center min-w-[2rem] h-8 px-1.5 rounded-lg text-sm font-bold ' +
      (have ? 'bg-library-900 text-white' : 'border border-dashed border-slate-500 text-slate-700') + '">' + esc(n) + '</span>';
  }

  /** Numbers the library has (filled) and the gaps up to the highest one (dashed). Spoken as text for screen readers. */
  function volumeStrip(s) {
    if (!s.volumes.length) return s.unknown ? '<p class="text-sm text-slate-600">אין מספרי כרכים</p>' : '';
    var have = {};
    s.volumes.forEach(function (v) { have[v] = true; });
    var chips = '', missing = [];
    if (s.max <= 60) {
      for (var i = 1; i <= Math.floor(s.max); i++) {
        chips += seriesChip(i, !!have[i]);
        if (!have[i]) missing.push(i);
      }
      s.volumes.filter(function (v) { return v % 1; }).forEach(function (v) { chips += seriesChip(v, true); });
    } else {
      chips = s.volumes.map(function (v) { return seriesChip(v, true); }).join('');
    }
    var label = 'כרכים בספרייה: ' + s.volumes.join(', ') + (missing.length ? '. חסרים: ' + missing.join(', ') : '');
    return '<div role="img" aria-label="' + esc(label) + '" class="flex flex-wrap gap-1.5">' + chips + '</div>' +
      (s.unknown ? '<p class="text-sm text-slate-600 mt-1.5">ועוד ' + s.unknown + (s.unknown === 1 ? ' ספר' : ' ספרים') + ' בלי מספר כרך</p>' : '');
  }

  var seriesFilter = '';

  function seriesListHtml(mode) {
    var q = Logic.tokens(seriesFilter);
    var list = Logic.seriesIndex(state.books).filter(function (s) {
      return q.every(function (t) { return s.key.indexOf(t) !== -1; });
    });
    if (!list.length) return '<p class="text-base text-slate-600 text-center py-6">' + (seriesFilter ? 'לא נמצאה סדרה בשם הזה' : 'עדיין אין סדרות. הוסיפו שם סדרה וכרך בטופס הספר, או השתמשו בהצעות.') + '</p>';
    return '<ul class="space-y-2">' + list.map(function (s) {
      var st = seriesStatus[s.key] || '';
      var head = '<div class="min-w-0"><div class="font-bold text-base break-words">' + esc(s.name) + '</div>' +
        '<div class="text-sm text-slate-600">' + esc(s.authors.slice(0, 2).join(', ')) + (s.authors.length ? ' · ' : '') + s.count + (s.count === 1 ? ' ספר' : ' ספרים') + '</div></div>';
      var inner;
      if (mode && mode.rename === s.key) {
        inner = head + '<input class="field" data-input value="' + esc(s.name) + '" maxlength="300" aria-label="שם חדש לסדרה" />' +
          '<p class="text-sm text-slate-600">אם השם זהה לסדרה אחרת, הסדרות יתמזגו.</p>' +
          '<div class="flex gap-2"><button data-do="rename-save" class="btn-primary text-sm flex-1">שמור</button><button data-do="cancel" class="btn-secondary text-sm flex-1">ביטול</button></div>';
      } else {
        inner = '<div class="flex items-start justify-between gap-2">' + head +
          '<select data-status aria-label="סטטוס הסדרה ' + esc(s.name) + '" class="field !w-auto shrink-0 text-sm min-h-[44px]">' +
          [['', 'סטטוס לא ידוע'], ['open', 'פתוחה'], ['done', 'הסתיימה']].map(function (o) {
            return '<option value="' + o[0] + '"' + (o[0] === st ? ' selected' : '') + '>' + o[1] + '</option>';
          }).join('') + '</select></div>' + volumeStrip(s) +
          '<div class="flex gap-2"><button data-do="show" class="btn-secondary text-sm flex-1">הצג בספרייה</button><button data-do="rename" class="btn-secondary text-sm flex-1">שינוי שם</button></div>';
      }
      return '<li class="bg-white border border-parchment-300 rounded-2xl p-3 space-y-2.5" data-key="' + esc(s.key) + '">' + inner + '</li>';
    }).join('') + '</ul>';
  }

  async function openSeries() {
    openPanel(SERIES_TITLE);
    var body = $('panelBody');
    try {
      await chain;
      setSeriesStatusMap((await authed('getSeriesStatus')).status);
    } catch (e) {
      body.innerHTML = '<p class="text-sm text-red-700 font-bold">' + esc(errorText(e)) + '</p>';
      return;
    }
    var suggestions = Logic.suggestSeriesGroups(state.books);
    var count = suggestions.reduce(function (n, g) { return n + g.items.length; }, 0);
    body.innerHTML =
      '<p class="text-base text-slate-600 mb-3">סדרה שסומנה "הסתיימה" לא תיבדק בחיפוש כרכים חדשים. הסימון נשמר לכל העורכים.</p>' +
      (count ? '<button data-do="suggest" class="btn-primary w-full mb-3">השלמת סדרות: ' + count + ' ספרים עם הצעה</button>' : '') +
      '<input id="seriesFilter" class="field mb-3" placeholder="חיפוש סדרה" value="' + esc(seriesFilter) + '" aria-label="חיפוש סדרה" />' +
      '<div id="seriesList">' + seriesListHtml(null) + '</div>';
    var list = $('seriesList');
    var busy = false;
    $('seriesFilter').oninput = function () { seriesFilter = this.value; list.innerHTML = seriesListHtml(null); };
    var byKey = function (key) { return Logic.seriesIndex(state.books).filter(function (s) { return s.key === key; })[0]; };
    body.onchange = async function (ev) {
      var sel = ev.target.closest('[data-status]');
      if (!sel) return;
      var key = sel.closest('[data-key]').dataset.key, s = byKey(key);
      if (!s) return;
      sel.disabled = true;
      try {
        setSeriesStatusMap((await authed('setSeriesStatus', { name: s.name, status: sel.value })).status);
        toast('הסטטוס נשמר');
      } catch (e) {
        sel.value = seriesStatus[key] || '';
        toast(errorText(e), true);
      } finally {
        sel.disabled = false;
      }
    };
    body.onclick = async function (ev) {
      var btn = ev.target.closest('[data-do]');
      if (!btn || busy) return;
      if (btn.dataset.do === 'suggest') return openSeriesSuggestions();
      var row = btn.closest('[data-key]');
      var key = row.dataset.key, s = byKey(key);
      if (!s) return;
      switch (btn.dataset.do) {
        case 'cancel': list.innerHTML = seriesListHtml(null); return;
        case 'rename':
          list.innerHTML = seriesListHtml({ rename: key });
          list.querySelector('[data-input]').focus();
          return;
        case 'show':
          $('panelDialog').close();
          clearFilters();
          state.query = s.name;
          state.scanResult = null;
          $('searchInput').value = s.name;
          $('clearSearchBtn').classList.remove('hidden');
          renderBanner();
          renderGrid();
          window.scrollTo({ top: 0 });
          return;
        case 'rename-save': {
          var name = row.querySelector('[data-input]').value;
          busy = true;
          btn.disabled = true;
          try {
            await writeFast('renameSeries', { name: s.name, newName: name }, 'שינוי שם הסדרה לא נשמר.');
            toast('שם הסדרה עודכן');
            authed('getSeriesStatus').then(function (r) { setSeriesStatusMap(r.status); }).catch(function () {});
            list.innerHTML = seriesListHtml(null);
          } catch (e) {
            toast(errorText(e), true);
          } finally {
            busy = false;
            btn.disabled = false;
          }
        }
      }
    };
  }

  var SUGGEST_KINDS = {
    existing: ['סדרה שכבר בספרייה', 'bg-emerald-50 text-emerald-800 border-emerald-200'],
    numbered: ['לפי המספר בסוף השם', 'bg-sky-50 text-sky-800 border-sky-200'],
    prefix: ['לפי מילים משותפות. פחות בטוח', 'bg-amber-50 text-amber-800 border-amber-200'],
  };

  /** Proposals for books that have no series yet. Nothing is saved until the owner presses apply. */
  function openSeriesSuggestions() {
    openPanel('השלמת סדרות');
    var groups = Logic.suggestSeriesGroups(state.books);
    var body = $('panelBody');
    var back = '<button data-do="back" class="btn-secondary text-sm mb-3">חזרה לרשימת הסדרות</button>';
    if (!groups.length) {
      body.innerHTML = back + '<p class="text-base text-slate-600 text-center py-6">אין הצעות. כל מה שאפשר היה לזהות כבר מסודר.</p>';
      body.onclick = function (ev) { if (ev.target.closest('[data-do=back]')) openSeries(); };
      body.onchange = null;
      return;
    }
    body.innerHTML = back +
      '<p class="text-base text-slate-600 mb-3">ההצעות מבוססות על שמות הספרים והסופרים. עברו עליהן: אפשר לתקן שם סדרה או מספר כרך, ולהסיר ספר שלא שייך. בהתחלה שום דבר לא מסומן: סמנו את ההצעות התקינות (או "בחר הכל"). מה שמסומן יישמר כשתלחצו "החל".</p>' +
      '<label class="flex items-center gap-3 min-h-[44px] font-bold text-base mb-2"><input type="checkbox" id="suggestAll" class="w-5 h-5" /> בחר הכל</label>' +
      '<ul class="space-y-3">' + groups.map(function (g, gi) {
        var kind = SUGGEST_KINDS[g.kind];
        var on = false;
        return '<li class="bg-white border border-parchment-300 rounded-2xl p-3 space-y-2" data-group="' + gi + '">' +
          '<div class="flex flex-wrap items-center gap-2"><label class="inline-flex items-center justify-center min-h-[44px] min-w-[44px]"><input type="checkbox" data-group-check class="w-5 h-5" aria-label="כל הספרים של ההצעה"' + (on ? ' checked' : '') + ' /></label>' +
          '<input class="field flex-1 min-w-[10rem]" data-name value="' + esc(g.name) + '" maxlength="300" aria-label="שם הסדרה" />' +
          '<span class="px-2.5 py-1 rounded-lg text-sm font-bold border ' + kind[1] + '">' + kind[0] + '</span></div>' +
          (g.author ? '<div class="text-sm text-slate-600">' + esc(g.author) + '</div>' : '') +
          g.items.map(function (it, ii) {
            return '<div class="flex flex-wrap items-center gap-x-2" data-item="' + ii + '"><label class="inline-flex items-center justify-center min-h-[44px] min-w-[44px] shrink-0"><input type="checkbox" data-item-check class="w-5 h-5"' + (on ? ' checked' : '') + ' aria-label="סמן את הספר" /></label>' +
              '<input class="field !w-16 !px-2 text-center shrink-0" data-vol inputmode="decimal" maxlength="10" value="' + esc(it.volume) + '" placeholder="כרך" aria-label="כרך של ' + esc(it.title) + '" />' +
              '<input class="field basis-full mt-1 mb-2" data-title maxlength="300" value="' + esc(it.title) + '" aria-label="שם הספר" /></div>';
          }).join('') + '</li>';
      }).join('') + '</ul>' +
      '<div class="sticky bottom-0 bg-parchment-50 pt-3 mt-3 border-t border-parchment-200"><button data-do="apply" class="btn-primary w-full"></button></div>';
    var applyBtn = body.querySelector('[data-do=apply]');
    var chosen = function () {
      var out = [];
      body.querySelectorAll('[data-group]').forEach(function (li) {
        var g = groups[Number(li.dataset.group)];
        var name = li.querySelector('[data-name]').value.trim();
        li.querySelectorAll('[data-item]').forEach(function (row) {
          if (!row.querySelector('[data-item-check]').checked) return;
          out.push({ group: li, id: g.items[Number(row.dataset.item)].id, series: name, volume: row.querySelector('[data-vol]').value.trim(), title: row.querySelector('[data-title]').value.trim() });
        });
      });
      return out;
    };
    var count = function () {
      var n = chosen().length;
      applyBtn.textContent = n ? 'החל על ' + n + (n === 1 ? ' ספר' : ' ספרים') : 'לא נבחרו ספרים';
      applyBtn.disabled = !n;
    };
    var syncChecks = function () {
      var all = body.querySelector('#suggestAll');
      var total = 0, on = 0;
      body.querySelectorAll('[data-group]').forEach(function (li) {
        var boxes = li.querySelectorAll('[data-item-check]');
        var n = 0;
        boxes.forEach(function (c) { if (c.checked) n++; });
        var gc = li.querySelector('[data-group-check]');
        gc.checked = n === boxes.length;
        gc.indeterminate = n > 0 && n < boxes.length;
        total += boxes.length;
        on += n;
      });
      all.checked = total > 0 && on === total;
      all.indeterminate = on > 0 && on < total;
    };
    count();
    var busy = false;
    body.onchange = function (ev) {
      if (ev.target.id === 'suggestAll') {
        body.querySelectorAll('[data-item-check]').forEach(function (c) { c.checked = ev.target.checked; });
      }
      var gc = ev.target.closest('[data-group-check]');
      if (gc) gc.closest('[data-group]').querySelectorAll('[data-item-check]').forEach(function (c) { c.checked = gc.checked; });
      syncChecks();
      count();
    };
    body.oninput = count;
    body.onclick = async function (ev) {
      var btn = ev.target.closest('[data-do]');
      if (!btn || busy) return;
      if (btn.dataset.do === 'back') return openSeries();
      var picked = chosen();
      var empty = picked.filter(function (p) { return !p.series; })[0];
      if (empty) {
        toast('חסר שם סדרה בהצעה שסומנה', true);
        empty.group.querySelector('[data-name]').focus();
        return;
      }
      if (picked.some(function (p) { return !p.title; })) {
        toast('חסר שם ספר', true);
        return;
      }
      busy = true;
      btn.disabled = true;
      try {
        for (var i = 0; i < picked.length; i += 200) {
          var items = picked.slice(i, i + 200).map(function (p) {
            var b = state.byId[p.id];
            return { id: p.id, v: b ? b.v : '', series: p.series, volume: p.volume, title: p.title };
          });
          await write('setSeries', { items: items });
        }
        toast('עודכנו ' + picked.length + (picked.length === 1 ? ' ספר' : ' ספרים'));
        openSeriesSuggestions();
      } catch (e) {
        toast(errorText(e), true);
        btn.disabled = false;
      } finally {
        busy = false;
      }
    };
  }

  // ---------- TBR (to be read) ----------

  var tbrItems = [];
  var tbrView = 'active';
  var tbrEditId = '';
  var tbrWho = {}; // names picked in the "added by" filter; none picked = everyone

  function tbrListHtml() {
    var items = tbrFiltered().filter(function (x) { return x.status === tbrView; });
    if (!items.length) {
      return '<p class="text-base text-slate-600 text-center py-6">' + (tbrFilterOn() ? 'אין ספרים שהוסיפו העורכים שנבחרו.' : tbrView === 'active' ? 'הרשימה ריקה. הוסיפו ספר שתרצו לקנות.' : 'עוד לא סומן שום ספר כנקנה.') + '</p>';
    }
    return '<ul class="space-y-3">' + items.map(function (x) {
      var meta = [x.author, x.series ? 'סדרה: ' + x.series + (x.volume ? ', כרך ' + x.volume : '') : ''].filter(Boolean).join(' · ');
      var btns = tbrView === 'active'
        ? '<button data-do="bought" class="btn-primary text-sm">נקנה</button><button data-do="edit" class="btn-secondary text-sm">עריכה</button>'
        : '<button data-do="restore" class="btn-secondary text-sm">החזר לרשימה</button>';
      return '<li class="bg-white border border-parchment-300 rounded-2xl p-3 space-y-2" data-id="' + esc(x.id) + '">' +
        '<div class="font-bold text-lg break-words">' + esc(x.title) + '</div>' +
        (meta ? '<div class="text-sm text-slate-600 break-words">' + esc(meta) + '</div>' : '') +
        (x.note ? '<div class="text-sm text-slate-700 break-words">' + esc(x.note) + '</div>' : '') +
        (x.addedBy ? '<div class="text-sm text-slate-600">נוסף על ידי ' + esc(x.addedBy) + '</div>' : '') +
        '<div class="flex flex-wrap gap-2 pt-1">' + btns + '<button data-do="delete" class="btn-secondary text-sm text-red-800">מחיקה</button></div></li>';
    }).join('') + '</ul>';
  }

  function tbrFind(id) {
    return tbrItems.filter(function (x) { return x.id === id; })[0];
  }

  /**
   * The screen is updated first and the change travels in the background, one at a time and in order.
   * The server's list replaces ours only when nothing else is still on its way. A failure puts the
   * screen back to what the server has.
   */
  var tbrLoaded = false;
  var tbrFetching = false;
  var tbrChain = Promise.resolve();
  var tbrPending = 0;
  function tbrSend(action, payload) {
    tbrPending++;
    var run = tbrChain.then(function () { return authed(action, payload); });
    tbrChain = run.then(function () {}, function () {});
    run.then(function (res) {
      tbrPending--;
      if (!tbrPending && res && res.items) tbrSync(res.items);
    }, async function (e) {
      tbrPending--;
      toast(e.code === 'DUPLICATE' ? 'הספר הזה כבר ברשימה.' : errorText(e), true);
      try { tbrSync((await authed('listTbr')).items); } catch (e2) { /* the next open reloads the list */ }
    });
  }

  /** The book from a TBR wish was saved: the wish moves to "bought". */
  function tbrBought(id) {
    var it = tbrFind(id);
    if (it) it.status = 'bought';
    tbrSend('setTbrStatus', { id: id, status: 'bought' });
  }

  var tbrReloading = false;
  var tbrPoll = 0;

  function tbrSetStatus(text, retry) {
    var el = $('tbrStatus');
    if (!el) return;
    el.classList.toggle('hidden', !text);
    el.innerHTML = text ? esc(text) + (retry ? ' <button type="button" data-reload class="underline font-bold">נסו שוב</button>' : '') : '';
  }

  /**
   * Asks the server for the current list, so changes made elsewhere (another editor, another device, the sheet)
   * show up. Skipped while our own changes are still on their way: their answer brings the list anyway.
   * quiet: no "updating" note, only a failure is shown.
   */
  function tbrReload(quiet) {
    if (tbrReloading || tbrPending || !$('tbrList')) return;
    tbrReloading = true;
    if (!quiet) tbrSetStatus('מתעדכן מהגיליון…');
    authed('listTbr').then(function (r) {
      tbrReloading = false;
      tbrSetStatus('');
      if (!tbrPending) tbrSync(r.items);
    }, function (e) {
      tbrReloading = false;
      tbrSetStatus('הרשימה לא התעדכנה: ' + errorText(e), true);
    });
  }

  function tbrSync(items) {
    tbrItems = items;
    if ($('panelDialog').open && $('tbrList')) tbrRefresh();
  }

  function tbrFilterOn() {
    return Object.keys(tbrWho).length > 0;
  }

  function tbrFiltered() {
    if (!tbrFilterOn()) return tbrItems;
    return tbrItems.filter(function (x) { return tbrWho[x.addedBy]; });
  }

  function tbrCounts() {
    var all = tbrFiltered();
    var a = all.filter(function (x) { return x.status === 'active'; }).length;
    return { active: a, bought: all.length - a };
  }

  /** The editors who added something, the signed-in one first. */
  function tbrAdders() {
    var seen = {};
    tbrItems.forEach(function (x) { if (x.addedBy) seen[x.addedBy] = true; });
    var me = state.user && state.user.name;
    return Object.keys(seen).sort(function (a, b) {
      return (b === me) - (a === me) || a.localeCompare(b, 'he');
    });
  }

  function tbrWhoHtml() {
    var names = tbrAdders();
    Object.keys(tbrWho).forEach(function (n) { if (names.indexOf(n) === -1) delete tbrWho[n]; });
    if (!names.length) return '';
    return '<div class="mb-2 flex flex-wrap items-center gap-2" role="group" aria-label="סינון לפי מי שהוסיף. אפשר לבחור כמה"><span class="text-sm font-bold text-slate-600">הוסיפו:</span>' +
      names.map(function (n) {
        return '<button type="button" data-who="' + esc(n) + '" class="btn-secondary text-sm" aria-pressed="' + (!!tbrWho[n]) + '">' + esc(n) + '</button>';
      }).join('') + '</div>';
  }

  function tbrRefresh() {
    var c = tbrCounts();
    $('tbrTabActive').textContent = 'ברשימה (' + c.active + ')';
    $('tbrTabBought').textContent = 'נקנו (' + c.bought + ')';
    $('tbrTabActive').setAttribute('aria-pressed', tbrView === 'active');
    $('tbrTabBought').setAttribute('aria-pressed', tbrView === 'bought');
    $('tbrWho').innerHTML = tbrWhoHtml();
    $('tbrForm').classList.toggle('hidden', tbrView !== 'active');
    $('tbrList').innerHTML = tbrListHtml();
  }

  function tbrResetForm() {
    tbrEditId = '';
    var f = $('tbrForm');
    f.reset();
    $('tbrFormTitle').textContent = 'הוספת ספר לרשימה';
    $('tbrSave').textContent = 'הוסף לרשימה';
    $('tbrCancel').classList.add('hidden');
    $('tbrError').classList.add('hidden');
  }

  async function openTbr() {
    openPanel('TBR: רשימת קנייה');
    var body = $('panelBody');
    // A list loaded earlier is shown at once and refreshed behind it; the first open waits for it.
    var cached = tbrLoaded;
    if (!cached) {
      try {
        tbrItems = (await authed('listTbr')).items;
        tbrLoaded = true;
      } catch (e) {
        body.innerHTML = '<p class="text-sm text-red-700 font-bold">' + esc(errorText(e)) + '</p>';
        return;
      }
    }
    tbrView = 'active';
    tbrEditId = '';
    $('panelDialog').classList.add('tbr-fixed'); // the form stays put, only the list scrolls
    var fld = function (name, label, extra) {
      return '<div><label class="sr-only" for="tbr_' + name + '">' + label + '</label><input id="tbr_' + name + '" name="' + name + '" class="field" maxlength="' + (name === 'note' ? 500 : 300) + '" placeholder="' + label + '" autocomplete="off" ' + (extra || '') + ' /></div>';
    };
    var combo = function (name, label, boxId, ariaLabel) {
      return '<div class="relative min-w-0"><label class="sr-only" for="tbr_' + name + '">' + label + '</label><input id="tbr_' + name + '" name="' + name + '" class="field" maxlength="300" placeholder="' + label + '" autocomplete="off" role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="' + boxId + '" />' +
        '<ul id="' + boxId + '" role="listbox" aria-label="' + ariaLabel + '" class="hidden absolute inset-x-0 top-full mt-1 z-20 max-h-56 overflow-y-auto bg-white border border-[#94805A] rounded-xl shadow-lg p-1"></ul></div>';
    };
    body.innerHTML =
      '<div class="flex gap-2 mb-2" role="group" aria-label="תצוגה">' +
        '<button id="tbrTabActive" data-view="active" class="btn-secondary flex-1 text-sm" aria-pressed="true"></button>' +
        '<button id="tbrTabBought" data-view="bought" class="btn-secondary flex-1 text-sm" aria-pressed="false"></button></div>' +
      '<p id="tbrStatus" class="hidden text-sm text-slate-600 mb-2" role="status"></p>' +
      '<div id="tbrWho"></div>' +
      '<form id="tbrForm" class="bg-white border border-parchment-300 rounded-2xl p-2.5 space-y-2 mb-3" novalidate>' +
        '<h3 id="tbrFormTitle" class="sr-only">הוספת ספר לרשימה</h3>' +
        fld('title', 'שם הספר *', 'required') + combo('author', 'סופר/ת', 'tbrAuthorSuggest', 'סופרים קיימים') +
        '<div class="flex gap-2">' + combo('series', 'סדרה', 'tbrSeriesSuggest', 'סדרות קיימות').replace('class="relative min-w-0"', 'class="relative min-w-0 flex-[2]"') +
        '<div class="w-24 shrink-0"><label class="sr-only" for="tbr_volume">כרך</label><input id="tbr_volume" name="volume" class="field" inputmode="decimal" maxlength="50" placeholder="כרך" autocomplete="off" /></div></div>' +
        fld('note', 'הערה (לא חובה)') +
        '<p id="tbrError" class="hidden text-sm text-red-700 font-bold" role="alert"></p>' +
        '<div class="flex gap-2"><button id="tbrSave" type="submit" class="btn-primary flex-1">הוסף לרשימה</button><button id="tbrCancel" type="button" class="btn-secondary hidden">ביטול</button></div></form>' +
      '<div id="tbrList" class="min-h-0"></div>';
    // Authors and series: the same suggestions as the add-book form, taken from the library.
    var tf = $('tbrForm').elements;
    suggestField(tf.author, $('tbrAuthorSuggest'), 'tbrAuthorOpt', function (text) {
      return Logic.suggestAuthors(state.books, text, 6).map(function (x) { return { text: x.author, count: x.count, data: x }; });
    }, function () {});
    suggestField(tf.series, $('tbrSeriesSuggest'), 'tbrSeriesOpt', function (text) {
      return Logic.suggestSeries(state.books, text, 6).map(function (x) { return { text: x.series, count: x.count, data: x }; });
    }, function (it) {
      if (!tf.author.value.trim() && it.data.author) tf.author.value = it.data.author;
      if (!tf.volume.value.trim() && it.data.next) tf.volume.value = it.data.next;
      tf.volume.focus();
    });
    tbrRefresh();
    // Every open asks again, and an open panel keeps asking while it is in view.
    if (cached) tbrReload(false);
    clearInterval(tbrPoll);
    tbrPoll = setInterval(function () {
      if (!$('panelDialog').open || !$('tbrList')) { clearInterval(tbrPoll); return; }
      if (!document.hidden) tbrReload(true);
    }, 20000);
    var showErr = function (t) { $('tbrError').textContent = t; $('tbrError').classList.remove('hidden'); };
    $('tbrForm').onsubmit = function (ev) {
      ev.preventDefault();
      var f = $('tbrForm').elements;
      var p = { title: f.title.value.trim(), author: f.author.value.trim(), series: f.series.value.trim(), volume: f.volume.value.trim(), note: f.note.value.trim() };
      if (!p.title) { showErr('חסר שם הספר'); f.title.focus(); return; }
      if (p.volume && !p.series) { showErr('כרך בלי סדרה: מלאו גם את שם הסדרה'); f.series.focus(); return; }
      if (tbrEditId) {
        var cur = tbrFind(tbrEditId);
        if (cur) Object.assign(cur, p);
        tbrSend('saveTbr', Object.assign({ id: tbrEditId }, p));
        toast('השינויים נשמרו');
      } else {
        var key = Logic.normalize(p.title) + '|' + Logic.normalize(p.author);
        if (tbrItems.some(function (x) { return x.status === 'active' && Logic.normalize(x.title) + '|' + Logic.normalize(x.author) === key; })) {
          showErr('הספר הזה כבר ברשימה.');
          return;
        }
        var id = crypto.randomUUID();
        tbrItems.push(Object.assign({ id: id, addedAt: new Date().toISOString(), addedBy: (state.user && state.user.name) || '', status: 'active' }, p));
        tbrSend('saveTbr', Object.assign({ id: id, create: true }, p));
        toast('נוסף לרשימה');
        f.title.focus();
      }
      tbrResetForm();
      tbrRefresh();
    };
    $('tbrCancel').onclick = tbrResetForm;
    body.onchange = null;
    body.oninput = null;
    body.onclick = async function (ev) {
      var view = ev.target.closest('[data-view]');
      if (view) { tbrView = view.dataset.view; tbrRefresh(); return; }
      if (ev.target.closest('[data-reload]')) { tbrReload(false); return; }
      var who = ev.target.closest('[data-who]');
      if (who) {
        var n = who.dataset.who;
        if (tbrWho[n]) delete tbrWho[n]; else tbrWho[n] = true;
        tbrRefresh();
        var again = $('tbrWho').querySelector('[data-who="' + n.replace(/"/g, '\\"') + '"]');
        if (again) again.focus();
        return;
      }
      var btn = ev.target.closest('[data-do]');
      if (!btn) return;
      var li = btn.closest('[data-id]');
      var item = li && tbrFind(li.dataset.id);
      if (!item) return;
      var what = btn.dataset.do;
      if (what === 'edit') {
        var f = $('tbrForm').elements;
        ['title', 'author', 'series', 'volume', 'note'].forEach(function (k) { f[k].value = item[k] || ''; });
        tbrEditId = item.id;
        $('tbrFormTitle').textContent = 'עריכת ספר ברשימה';
        $('tbrSave').textContent = 'שמירת שינויים';
        $('tbrCancel').classList.remove('hidden');
        $('tbrError').classList.add('hidden');
        $('tbrForm').scrollIntoView({ block: 'nearest' });
        f.title.focus();
        return;
      }
      if (what === 'delete') {
        if (!(await confirmBox('מחיקה מהרשימה', 'להעביר את "' + item.title + '" לסל המחזור? אפשר לשחזר אותו משם.', 'העבר לסל', true))) return;
        tbrItems = tbrItems.filter(function (x) { return x.id !== item.id; });
        if (tbrEditId === item.id) tbrResetForm();
        tbrSend('deleteTbr', { id: item.id });
        tbrRefresh();
        toast('הועבר לסל המחזור');
      } else if (what === 'restore') {
        item.status = 'active';
        tbrSend('setTbrStatus', { id: item.id, status: 'active' });
        tbrRefresh();
        toast('הוחזר לרשימה');
      } else if (what === 'bought') {
        // Nothing changes yet: the wish moves to "bought" only when the book is saved.
        $('panelDialog').close();
        openBookForm(null, { title: item.title, author: item.author, series: item.series, volume: item.volume }, item.id);
        toast('השלימו את הפרטים ולחצו שמירה. הספר יעבור ל"נקנו" רק אחרי השמירה.');
      }
    };
  }

  // ---------- missing volumes ----------

  var missDismissed = {}; // key -> { label }
  var missView = 'missing';
  var missFilter = '';
  var missData = [];
  var missChain = Promise.resolve();
  var missPending = 0;

  /** Decisions travel in the background, in order; the screen already shows the result. A failure reloads them. */
  function missSend(payload) {
    missPending++;
    var run = missChain.then(function () { return authed('setFinding', payload); });
    missChain = run.then(function () {}, function () {});
    run.then(function () { missPending--; }, async function (e) {
      missPending--;
      toast(errorText(e), true);
      try {
        var r = await authed('listFindings', { kind: payload.kind });
        if (payload.kind === 'future') {
          futSetFindings(r.items);
          if ($('futList')) futRender();
        } else if (payload.kind === 'recommend') {
          recSetDismissed(r.items);
          if ($('recList')) recRender();
        } else {
          missSetDismissed(r.items);
          if ($('missList')) missRender();
        }
      } catch (e2) { /* the next open reloads them */ }
    });
  }

  function missSetDismissed(items) {
    missDismissed = {};
    items.forEach(function (f) { if (f.kind === 'missing' && f.status === 'dismissed') missDismissed[f.key] = { label: f.label }; });
  }

  function missCompute() {
    var wanted = tbrItems.filter(function (x) { return x.status === 'active'; });
    missData = Logic.missingVolumes(state.books, missDismissed, wanted);
  }

  function missRender() {
    missCompute();
    var q = Logic.normalize(missFilter);
    var shown = missData.filter(function (s) { return !q || s.key.indexOf(q) !== -1; });
    var total = missData.reduce(function (n, s) { return n + s.missing.length; }, 0);
    var gone = Object.keys(missDismissed);
    $('missTabMissing').textContent = 'חסרים (' + total + ')';
    $('missTabDismissed').textContent = 'לא רלוונטי (' + gone.length + ')';
    $('missTabMissing').setAttribute('aria-pressed', missView === 'missing');
    $('missTabDismissed').setAttribute('aria-pressed', missView === 'dismissed');
    $('missFilter').classList.toggle('hidden', missView !== 'missing');
    var html = '';
    if (missView === 'dismissed') {
      html = gone.length
        ? '<ul class="space-y-2">' + gone.sort().map(function (k) {
            return '<li class="bg-white border border-parchment-300 rounded-2xl p-3 flex items-center gap-3" data-mkey="' + esc(k) + '">' +
              '<div class="flex-1 min-w-0 break-words font-bold">' + esc(missDismissed[k].label || k) + '</div>' +
              '<button data-do="undo" class="btn-secondary text-sm shrink-0">החזר לסריקה</button></li>';
          }).join('') + '</ul>'
        : '<p class="text-base text-slate-600 text-center py-6">עוד לא סומן שום כרך כלא רלוונטי.</p>';
    } else {
      var withMissing = shown.filter(function (s) { return s.missing.length; });
      var withUnknown = shown.filter(function (s) { return s.unknown.length; });
      if (!withMissing.length && !withUnknown.length) {
        html = '<p class="text-base text-slate-600 text-center py-6">' + (q ? 'לא נמצאה סדרה כזו עם חסרים.' : 'לא נמצאו כרכים חסרים. כל הסדרות שיש בהן מספרי כרכים שלמות עד הכרך הגבוה ביותר.') + '</p>';
      }
      html += withMissing.map(function (s) {
        return '<section class="bg-white border border-parchment-300 rounded-2xl p-3 mb-3" data-skey="' + esc(s.key) + '">' +
          '<div class="font-bold text-lg break-words">' + esc(s.name) + '</div>' +
          (s.author ? '<div class="text-sm text-slate-600 break-words">' + esc(s.author) + '</div>' : '') +
          '<div class="text-sm text-slate-600 mb-2">יש בספרייה: ' + esc(s.have.join(', ')) + '</div>' +
          s.missing.map(function (n) {
            return '<div class="grid grid-cols-[3rem_1fr_1fr] items-center gap-2 py-1.5 border-t border-parchment-200" data-vol="' + n + '">' +
              '<div class="font-bold">כרך ' + n + '</div>' +
              '<button data-do="tbr" class="btn-primary text-sm !px-0.5 min-w-0 whitespace-nowrap">הוסף ל-TBR</button>' +
              '<button data-do="dismiss" class="btn-secondary text-sm !px-0.5 min-w-0 whitespace-nowrap">לא רלוונטי</button></div>';
          }).join('') + '</section>';
      }).join('');
      if (withUnknown.length) {
        html += '<h3 class="font-extrabold text-library-900 mt-4 mb-1">כרך לא ידוע</h3>' +
          '<p class="text-sm text-slate-600 mb-2">ספרים בסדרה שאין להם מספר כרך, ולכן אי אפשר לדעת מה חסר סביבם. אפשר להשלים את המספר בעריכת הספר או במסך "סדרות".</p>' +
          withUnknown.map(function (s) {
            return '<section class="bg-white border border-parchment-300 rounded-2xl p-3 mb-2">' +
              '<div class="font-bold break-words">' + esc(s.name) + '</div>' +
              '<ul class="text-sm text-slate-700 list-disc pr-5">' + s.unknown.map(function (u) { return '<li class="break-words">' + esc(u.title) + '</li>'; }).join('') + '</ul></section>';
          }).join('');
      }
    }
    $('missList').innerHTML = html;
  }

  async function openMissing() {
    openPanel('חסרים בסדרות');
    var body = $('panelBody');
    try {
      var both = await Promise.all([authed('listFindings', { kind: 'missing' }), authed('listTbr')]);
      missSetDismissed(both[0].items);
      if (!tbrPending) { tbrItems = both[1].items; tbrLoaded = true; }
    } catch (e) {
      body.innerHTML = '<p class="text-sm text-red-700 font-bold">' + esc(errorText(e)) + '</p>';
      return;
    }
    missView = 'missing';
    missFilter = '';
    $('panelDialog').classList.add('tbr-fixed'); // tabs and search stay put, only the list scrolls
    body.innerHTML =
      '<div class="flex gap-2 mb-2" role="group" aria-label="תצוגה">' +
        '<button id="missTabMissing" data-view="missing" class="btn-secondary flex-1 text-sm" aria-pressed="true"></button>' +
        '<button id="missTabDismissed" data-view="dismissed" class="btn-secondary flex-1 text-sm" aria-pressed="false"></button></div>' +
      '<input id="missFilter" class="field mb-3" placeholder="חיפוש סדרה" aria-label="חיפוש סדרה" autocomplete="off" />' +
      '<div id="missList" class="min-h-0"></div>';
    missRender();
    $('missFilter').oninput = function () { missFilter = this.value; missRender(); };
    body.onchange = null;
    body.oninput = null;
    body.onclick = function (ev) {
      var view = ev.target.closest('[data-view]');
      if (view) { missView = view.dataset.view; missRender(); return; }
      var btn = ev.target.closest('[data-do]');
      if (!btn) return;
      var what = btn.dataset.do;
      if (what === 'undo') {
        var key = btn.closest('[data-mkey]').dataset.mkey;
        var label = (missDismissed[key] || {}).label || '';
        delete missDismissed[key];
        missSend({ kind: 'missing', key: key, label: label, status: '' });
        missRender();
        toast('הכרך חזר לסריקה');
        return;
      }
      var card = btn.closest('[data-skey]'), row = btn.closest('[data-vol]');
      var s = card && missData.filter(function (x) { return x.key === card.dataset.skey; })[0];
      if (!s || !row) return;
      var n = row.dataset.vol;
      var label2 = s.name + ', כרך ' + n;
      if (what === 'dismiss') {
        missDismissed[Logic.missingKey(s.name, n)] = { label: label2 };
        missSend({ kind: 'missing', key: Logic.missingKey(s.name, n), label: label2, status: 'dismissed' });
        missRender();
        toast('סומן כלא רלוונטי. הוא לא יופיע בסריקות הבאות.');
      } else if (what === 'tbr') {
        var id = crypto.randomUUID();
        var p = { title: label2, author: s.author, series: s.name, volume: n, note: 'נוסף מסריקת חסרים. אפשר להשלים את שם הספר.' };
        tbrItems.push(Object.assign({ id: id, addedAt: new Date().toISOString(), addedBy: (state.user && state.user.name) || '', status: 'active' }, p));
        tbrSend('saveTbr', Object.assign({ id: id, create: true }, p));
        missRender();
        toast('נוסף ל-TBR. אפשר להשלים שם ספר ברשימה.');
      }
    };
  }

  // ---------- future volumes ----------

  var futFindings = {}; // key -> finding of kind "future"
  var futView = 'open';
  var futBusy = {};     // key -> true while a check is running
  var futStop = false;  // "stop" pressed during check-all
  var futAll = false;
  var futNote = { text: '', error: false };

  function futSetFindings(items) {
    futFindings = {};
    items.forEach(function (f) { if (f.kind === 'future') futFindings[f.key] = f; });
  }

  function futToday() {
    return new Date().toISOString().slice(0, 10);
  }

  /** Series that are still open and have numbered volumes, each with the volume that would come next. */
  function futRows() {
    var wanted = tbrItems.filter(function (x) { return x.status === 'active'; });
    var wantedKeys = {};
    wanted.forEach(function (w) {
      var n = Logic.volumeNumber(w.volume);
      if (n !== null) wantedKeys[Logic.missingKey(w.series, String(n))] = true;
    });
    return Logic.seriesIndex(state.books).filter(function (s) {
      return s.max !== null && seriesStatus[s.key] !== 'done';
    }).map(function (s) {
      var next = Math.floor(s.max) + 1;
      var key = Logic.missingKey(s.name, String(next));
      return { s: s, next: next, key: key, f: futFindings[key] || null, wanted: !!wantedKeys[key] };
    });
  }

  var FUT_STATE = {
    found: ['יצא', 'bg-emerald-50 text-emerald-800 border-emerald-200'],
    upcoming: ['צפוי לצאת', 'bg-sky-50 text-sky-800 border-sky-200'],
    none: ['לא נמצא', 'bg-amber-50 text-amber-800 border-amber-200'],
  };

  function futSafeUrl(u) {
    return /^https?:\/\//.test(u || '') ? u : '';
  }

  function futCard(r) {
    var d = r.f && r.f.details;
    var st = d && FUT_STATE[d.state];
    var q = encodeURIComponent(r.s.name + ' כרך ' + r.next);
    var stores = encodeURIComponent(r.s.name + ' כרך ' + r.next + ' site:steimatzky.co.il OR site:booknet.co.il OR site:e-vrit.co.il');
    var lines = '';
    if (futBusy[r.key]) {
      lines = '<div class="text-sm text-slate-600 flex items-center gap-2"><span class="spinner !w-4 !h-4"></span>בודק…</div>';
    } else if (st) {
      var url = futSafeUrl(d.url);
      lines = '<div class="flex flex-wrap items-center gap-2"><span class="px-2.5 py-1 rounded-lg text-sm font-bold border ' + st[1] + '">' + st[0] + (d.state === 'upcoming' && d.date ? ' ב-' + esc(d.date) : d.state === 'found' && d.date ? ' ב-' + esc(d.date) : '') + '</span>' +
        '<span class="text-sm text-slate-600">נבדק ' + esc(d.checked || '') + '</span></div>' +
        (d.title ? '<div class="text-sm break-words">' + esc(d.title) + (url ? ' · <a class="underline font-bold" href="' + esc(url) + '" target="_blank" rel="noopener noreferrer">מקור</a>' : '') + '</div>' : '') +
        (d.state === 'none' ? '<div class="text-sm text-slate-600">לא נמצא בחיפוש הזה. הכיסוי של ספרים בעברית חלקי, אז זו לא הוכחה שהספר לא יצא.</div>' : '');
    } else {
      lines = '<div class="text-sm text-slate-600">טרם נבדק</div>';
    }
    var canWish = d && (d.state === 'found' || d.state === 'upcoming');
    return '<section class="bg-white border border-parchment-300 rounded-2xl p-3 mb-3 space-y-2" data-fkey="' + esc(r.key) + '">' +
      '<div class="font-bold text-lg break-words">' + esc(r.s.name) + '</div>' +
      '<div class="text-sm text-slate-600 break-words">' + esc([r.s.authors[0], 'הכרך האחרון שיש: ' + r.s.max + ' · הבא: ' + r.next].filter(Boolean).join(' · ')) + '</div>' +
      lines +
      '<div class="grid grid-cols-2 gap-2 pt-1">' +
        '<button data-do="check" class="btn-secondary text-sm !px-1 min-w-0' + (canWish ? '' : ' col-span-2') + '"' + (futBusy[r.key] ? ' disabled' : '') + '>בדוק</button>' +
        (canWish ? '<button data-do="tbr" class="btn-primary text-sm !px-1 min-w-0 whitespace-nowrap">הוסף ל-TBR</button>' : '') +
        '<button data-do="dismiss" class="btn-secondary text-sm !px-1 min-w-0">לא רלוונטי</button>' +
        '<button data-do="done" class="btn-secondary text-sm !px-1 min-w-0">הסדרה הסתיימה</button></div>' +
      '<div class="flex flex-wrap gap-x-4 gap-y-1 text-sm">' +
        '<a class="underline min-h-[44px] inline-flex items-center" href="https://www.google.com/search?q=' + q + '" target="_blank" rel="noopener noreferrer">חיפוש בגוגל</a>' +
        '<a class="underline min-h-[44px] inline-flex items-center" href="https://www.google.com/search?q=' + stores + '" target="_blank" rel="noopener noreferrer">חיפוש בחנויות</a></div></section>';
  }

  function futRender() {
    var rows = futRows();
    var open = rows.filter(function (r) { return !(r.f && r.f.status === 'dismissed') && !r.wanted; });
    var gone = rows.filter(function (r) { return r.f && r.f.status === 'dismissed'; });
    var rank = { found: 0, upcoming: 1 };
    open.sort(function (a, b) {
      var ra = a.f && a.f.details && rank[a.f.details.state] !== undefined ? rank[a.f.details.state] : (a.f ? 3 : 2);
      var rb = b.f && b.f.details && rank[b.f.details.state] !== undefined ? rank[b.f.details.state] : (b.f ? 3 : 2);
      return ra - rb;
    });
    $('futTabOpen').textContent = 'פתוחות (' + open.length + ')';
    $('futTabGone').textContent = 'לא רלוונטי (' + gone.length + ')';
    $('futTabOpen').setAttribute('aria-pressed', futView === 'open');
    $('futTabGone').setAttribute('aria-pressed', futView === 'gone');
    $('futBar').classList.toggle('hidden', futView !== 'open');
    $('futCheckAll').textContent = futAll ? 'עצור' : 'בדוק את כולן';
    $('futNote').classList.toggle('hidden', !futNote.text);
    $('futNote').textContent = futNote.text;
    $('futNote').className = (futNote.text ? '' : 'hidden ') + 'text-sm mb-2 whitespace-pre-line break-words ' + (futNote.error ? 'text-red-700 font-bold' : 'text-slate-600');
    var html;
    if (futView === 'gone') {
      html = gone.length ? gone.map(function (r) {
        return '<div class="bg-white border border-parchment-300 rounded-2xl p-3 mb-2 flex items-center gap-3" data-fkey="' + esc(r.key) + '">' +
          '<div class="flex-1 min-w-0 break-words font-bold">' + esc(r.s.name) + ', כרך ' + r.next + '</div>' +
          '<button data-do="undo" class="btn-secondary text-sm shrink-0">החזר</button></div>';
      }).join('') : '<p class="text-base text-slate-600 text-center py-6">עוד לא סומן שום כרך כלא רלוונטי.</p>';
    } else {
      html = open.length ? open.map(futCard).join('') : '<p class="text-base text-slate-600 text-center py-6">אין סדרות פתוחות לבדיקה. סדרה שסומנה "הסתיימה" לא נבדקת, וגם סדרה שהכרך הבא שלה כבר ב-TBR.</p>';
    }
    $('futList').innerHTML = html;
  }

  /** One search. Resolves true when it worked; a failure is shown and resolves false. */
  async function futCheck(r) {
    if (futBusy[r.key]) return true;
    futBusy[r.key] = true;
    futRender();
    try {
      var res = await authed('checkFuture', { series: r.s.name, volume: String(r.next), author: r.s.authors[0] || '' });
      futFindings[res.item.key] = res.item;
      futNote = { text: '', error: false };
      return true;
    } catch (e) {
      futNote = { text: r.s.name + ': ' + errorText(e), error: true };
      futStopCode = e.code;
      return false;
    } finally {
      delete futBusy[r.key];
      if ($('futList')) futRender();
    }
  }
  var futStopCode = '';
  // Problems with the key or the quota: the next series would fail the same way.
  var FUT_STOP_CODES = ['NO_KEY', 'QUOTA', 'API_DISABLED', 'KEY_RESTRICTED', 'BAD_KEY', 'KEY_REJECTED'];

  async function futCheckAll() {
    if (futAll) { futStop = true; return; }
    var todo = futRows().filter(function (r) {
      return !(r.f && r.f.status === 'dismissed') && !r.wanted && !(r.f && r.f.details && r.f.details.checked === futToday());
    });
    if (!todo.length) { toast('כל הסדרות כבר נבדקו היום'); return; }
    if (!(await confirmBox('בדיקת כל הסדרות', 'לבדוק ' + todo.length + ' סדרות? כל בדיקה לוקחת כמה שניות, ואפשר לעצור באמצע.', 'בדוק', false))) return;
    futAll = true; futStop = false; futStopCode = '';
    var done = 0, failed = 0;
    for (var i = 0; i < todo.length && !futStop && $('futList'); i++) {
      futNote = { text: 'בודק ' + (i + 1) + ' מתוך ' + todo.length + '…', error: false };
      futRender();
      var okk = await futCheck(todo[i]);
      if (okk) done++; else { failed++; if (FUT_STOP_CODES.indexOf(futStopCode) !== -1) break; }
    }
    futAll = false;
    if (!$('futList')) return;
    if (!failed) futNote = { text: futStop ? 'נעצר אחרי ' + done + ' בדיקות.' : 'נבדקו ' + done + ' סדרות.', error: false };
    futRender();
  }

  async function openFuture() {
    openPanel('ספרים עתידיים בסדרות');
    var body = $('panelBody');
    try {
      var all = await Promise.all([authed('listFindings', { kind: 'future' }), authed('listTbr'), authed('getSeriesStatus')]);
      futSetFindings(all[0].items);
      if (!tbrPending) { tbrItems = all[1].items; tbrLoaded = true; }
      setSeriesStatusMap(all[2].status);
    } catch (e) {
      body.innerHTML = '<p class="text-sm text-red-700 font-bold">' + esc(errorText(e)) + '</p>';
      return;
    }
    futView = 'open'; futBusy = {}; futAll = false; futStop = false; futNote = { text: '', error: false };
    $('panelDialog').classList.add('tbr-fixed'); // tabs and the check-all bar stay put, only the list scrolls
    body.innerHTML =
      '<div class="flex gap-2 mb-2" role="group" aria-label="תצוגה">' +
        '<button id="futTabOpen" data-view="open" class="btn-secondary flex-1 text-sm" aria-pressed="true"></button>' +
        '<button id="futTabGone" data-view="gone" class="btn-secondary flex-1 text-sm" aria-pressed="false"></button></div>' +
      '<div id="futBar" class="mb-2"><button id="futCheckAll" data-do="all" class="btn-primary w-full text-sm"></button></div>' +
      '<p id="futNote" class="hidden text-sm mb-2" role="status"></p>' +
      '<div id="futList" class="min-h-0"></div>';
    futRender();
    body.onchange = null;
    body.oninput = null;
    body.onclick = async function (ev) {
      var view = ev.target.closest('[data-view]');
      if (view) { futView = view.dataset.view; futRender(); return; }
      var btn = ev.target.closest('[data-do]');
      if (!btn) return;
      var what = btn.dataset.do;
      if (what === 'all') { futCheckAll(); return; }
      var card = btn.closest('[data-fkey]');
      var r = card && futRows().filter(function (x) { return x.key === card.dataset.fkey; })[0];
      if (!r) return;
      if (what === 'check') { futCheck(r); return; }
      var label = r.s.name + ', כרך ' + r.next;
      if (what === 'dismiss' || what === 'undo') {
        var status = what === 'dismiss' ? 'dismissed' : 'new';
        futFindings[r.key] = Object.assign({ kind: 'future', key: r.key, label: label, details: null }, futFindings[r.key] || {}, { status: status });
        missSend({ kind: 'future', key: r.key, label: label, status: status });
        futRender();
        toast(what === 'dismiss' ? 'סומן כלא רלוונטי' : 'הכרך חזר לבדיקה');
      } else if (what === 'done') {
        if (!(await confirmBox('הסדרה הסתיימה', 'לסמן את "' + r.s.name + '" כסדרה שהסתיימה? היא לא תיבדק יותר. אפשר לשנות בחזרה במסך "סדרות".', 'סמן כהסתיימה', false))) return;
        seriesStatus[r.s.key] = 'done';
        futRender();
        authed('setSeriesStatus', { name: r.s.name, status: 'done' }).catch(function (e) {
          delete seriesStatus[r.s.key];
          if ($('futList')) futRender();
          toast(errorText(e), true);
        });
        toast('הסדרה סומנה כהסתיימה');
      } else if (what === 'tbr') {
        var d = r.f && r.f.details;
        if (!d) return;
        var id = crypto.randomUUID();
        var p = { title: d.title || label, author: r.s.authors[0] || '', series: r.s.name, volume: String(r.next),
          note: ((d.state === 'upcoming' ? 'צפוי לצאת ' : 'יצא ') + (d.date || '') + '. נמצא בחיפוש ברשת' + (futSafeUrl(d.url) ? ': ' + d.url : '')).slice(0, 500) };
        tbrItems.push(Object.assign({ id: id, addedAt: new Date().toISOString(), addedBy: (state.user && state.user.name) || '', status: 'active' }, p));
        tbrSend('saveTbr', Object.assign({ id: id, create: true }, p));
        futRender();
        toast('נוסף ל-TBR');
      }
    };
  }

  // ---------- recommendations (editors only) ----------
  // The genre is chosen here; the authors with the most books in it are searched one by one in Google Books
  // (Hebrew only) and what the library, the TBR list and the "not relevant" decisions do not have is suggested.

  var recGenre = '';
  var recView = 'open';
  var recCache = {};      // normalized author -> items of the search (kept while the page is open)
  var recDismissed = {};  // recommendKey -> { label }
  var recBusy = false;
  var recStop = false;
  var recNote = { text: '', error: false };
  var recStopCode = '';
  var REC_AUTHORS = 8;    // authors searched per genre
  var REC_PER_AUTHOR = 3; // suggestions kept from one author
  var REC_TOTAL = 10;

  function recSetDismissed(items) {
    recDismissed = {};
    items.forEach(function (f) { if (f.kind === 'recommend' && f.status === 'dismissed') recDismissed[f.key] = { label: f.label }; });
  }

  function recSend(payload) {
    missSend(payload);
  }

  /** What is on offer now: for each searched author the books that are new to the library, at most ten in all. */
  function recCompute() {
    var wanted = tbrItems.filter(function (x) { return x.status === 'active'; });
    var list = [];
    Logic.topAuthors(state.books, recGenre, REC_AUTHORS).forEach(function (a) {
      var items = recCache[Logic.normalize(a.author)];
      if (!items) return;
      Logic.recommendFrom(items, a.author, state.books, recDismissed, wanted, futToday()).slice(0, REC_PER_AUTHOR).forEach(function (r) {
        list.push(Object.assign({ count: a.count }, r));
      });
    });
    return list.slice(0, REC_TOTAL);
  }

  function recCard(r) {
    var url = futSafeUrl(r.url);
    var q = encodeURIComponent(r.title + ' ' + r.author);
    return '<section class="bg-white border border-parchment-300 rounded-2xl p-3 mb-3 space-y-2" data-rkey="' + esc(r.key) + '">' +
      '<div class="font-bold text-lg break-words">' + esc(r.title) + '</div>' +
      '<div class="text-sm text-slate-600 break-words">' + esc(r.author + ' · יש לכם ' + r.count + ' ספרים שלו בז׳אנר ' + recGenre) + '</div>' +
      (r.date ? '<div class="text-sm">' + (r.out ? 'צפוי לצאת ב-' : 'יצא ב-') + esc(r.date) + (url ? ' · <a class="underline font-bold" href="' + esc(url) + '" target="_blank" rel="noopener noreferrer">מקור</a>' : '') + '</div>'
        : (url ? '<div class="text-sm"><a class="underline font-bold" href="' + esc(url) + '" target="_blank" rel="noopener noreferrer">מקור</a></div>' : '')) +
      '<div class="grid grid-cols-2 gap-2 pt-1">' +
        '<button data-do="tbr" class="btn-primary text-sm !px-1 min-w-0 whitespace-nowrap">הוסף ל-TBR</button>' +
        '<button data-do="dismiss" class="btn-secondary text-sm !px-1 min-w-0">לא רלוונטי</button></div>' +
      '<a class="underline text-sm min-h-[44px] inline-flex items-center" href="https://www.google.com/search?q=' + encodeURIComponent(q) + '" target="_blank" rel="noopener noreferrer">חיפוש בגוגל</a></section>';
  }

  function recRender() {
    var genres = Logic.genreList(state.books);
    var gone = Object.keys(recDismissed);
    $('recTabOpen').textContent = 'המלצות';
    $('recTabGone').textContent = 'לא רלוונטי (' + gone.length + ')';
    $('recTabOpen').setAttribute('aria-pressed', recView === 'open');
    $('recTabGone').setAttribute('aria-pressed', recView === 'gone');
    $('recGenreBar').classList.toggle('hidden', recView !== 'open');
    $('recGenre').innerHTML = '<option value="">בחרו ז׳אנר…</option>' + genres.map(function (g) {
      return '<option value="' + esc(g.genre) + '"' + (g.genre === recGenre ? ' selected' : '') + '>' + esc(g.genre) + ' (' + g.count + ')</option>';
    }).join('');
    $('recGenre').disabled = recBusy;
    $('recGo').textContent = recBusy ? 'עצור' : 'חפש המלצות';
    $('recGo').disabled = !recGenre && !recBusy;
    $('recNote').className = (recNote.text ? '' : 'hidden ') + 'text-sm mb-2 whitespace-pre-line break-words ' + (recNote.error ? 'text-red-700 font-bold' : 'text-slate-600');
    $('recNote').textContent = recNote.text;
    var html;
    if (recView === 'gone') {
      html = gone.length ? gone.map(function (k) {
        return '<div class="bg-white border border-parchment-300 rounded-2xl p-3 mb-2 flex items-center gap-3" data-rkey="' + esc(k) + '">' +
          '<div class="flex-1 min-w-0 break-words font-bold">' + esc(recDismissed[k].label || k) + '</div>' +
          '<button data-do="undo" class="btn-secondary text-sm shrink-0">החזר</button></div>';
      }).join('') : '<p class="text-base text-slate-600 text-center py-6">עוד לא סומן שום ספר כלא רלוונטי.</p>';
    } else if (!recGenre) {
      html = '<p class="text-base text-slate-600 text-center py-6">בחרו ז׳אנר, ונחפש ספרים בעברית של הסופרים שיש לכם הכי הרבה מהם בז׳אנר הזה.</p>';
    } else {
      var list = recCompute();
      html = list.length ? list.map(recCard).join('') :
        (recBusy ? '' : '<p class="text-base text-slate-600 text-center py-6">' + (Object.keys(recCache).length ? 'לא נמצאו ספרים חדשים של הסופרים האלה. Google Books מכיר רק חלק מהספרים בעברית, ולכן זו לא הוכחה שאין.' : 'לחצו "חפש המלצות".') + '</p>');
    }
    $('recList').innerHTML = html;
  }

  async function recRun() {
    if (recBusy) { recStop = true; return; }
    if (!recGenre) return;
    var authors = Logic.topAuthors(state.books, recGenre, REC_AUTHORS);
    if (!authors.length) {
      recNote = { text: 'אין בז׳אנר הזה סופרים עם שני ספרים או יותר, ולכן אין לפי מה להמליץ.', error: false };
      recRender();
      return;
    }
    recBusy = true; recStop = false; recStopCode = ''; recNote = { text: '', error: false };
    var genre = recGenre, failed = 0;
    for (var i = 0; i < authors.length && !recStop && $('recList') && genre === recGenre; i++) {
      var a = authors[i], k = Logic.normalize(a.author);
      if (recCache[k]) continue;
      recNote = { text: 'מחפש ' + (i + 1) + ' מתוך ' + authors.length + ': ' + a.author + '…', error: false };
      recRender();
      try {
        var res = await authed('findByAuthor', { author: a.author });
        recCache[k] = res.items || [];
      } catch (e) {
        failed++;
        recNote = { text: a.author + ': ' + errorText(e), error: true };
        if (FUT_STOP_CODES.indexOf(e.code) !== -1) break;
      }
    }
    recBusy = false;
    if (!$('recList')) return;
    if (!failed) recNote = { text: recStop ? 'החיפוש נעצר.' : '', error: false };
    recRender();
  }

  async function openRecommend() {
    openPanel('המלצות');
    var body = $('panelBody');
    try {
      var all = await Promise.all([authed('listFindings', { kind: 'recommend' }), authed('listTbr')]);
      recSetDismissed(all[0].items);
      if (!tbrPending) { tbrItems = all[1].items; tbrLoaded = true; }
    } catch (e) {
      body.innerHTML = '<p class="text-sm text-red-700 font-bold">' + esc(errorText(e)) + '</p>';
      return;
    }
    recView = 'open'; recBusy = false; recStop = false; recNote = { text: '', error: false };
    $('panelDialog').classList.add('tbr-fixed');
    body.innerHTML =
      '<div class="flex gap-2 mb-2" role="group" aria-label="תצוגה">' +
        '<button id="recTabOpen" data-view="open" class="btn-secondary flex-1 text-sm" aria-pressed="true"></button>' +
        '<button id="recTabGone" data-view="gone" class="btn-secondary flex-1 text-sm" aria-pressed="false"></button></div>' +
      '<div id="recGenreBar" class="mb-2 flex gap-2"><select id="recGenre" aria-label="ז׳אנר" class="field flex-1 min-w-0"></select>' +
        '<button id="recGo" data-do="go" class="btn-primary text-sm shrink-0 !px-3"></button></div>' +
      '<p id="recNote" class="hidden text-sm mb-2" role="status"></p>' +
      '<div id="recList" class="min-h-0"></div>';
    recRender();
    body.oninput = null;
    body.onchange = function (ev) {
      if (ev.target.id !== 'recGenre' || recBusy) return;
      recGenre = ev.target.value;
      recNote = { text: '', error: false };
      recRender();
    };
    body.onclick = function (ev) {
      var view = ev.target.closest('[data-view]');
      if (view) { recView = view.dataset.view; recRender(); return; }
      var btn = ev.target.closest('[data-do]');
      if (!btn) return;
      var what = btn.dataset.do;
      if (what === 'go') { recRun(); return; }
      var card = btn.closest('[data-rkey]');
      var key = card && card.dataset.rkey;
      if (!key) return;
      if (what === 'undo') {
        var label0 = recDismissed[key] && recDismissed[key].label;
        delete recDismissed[key];
        recSend({ kind: 'recommend', key: key, label: label0 || key, status: 'new' });
        recRender();
        toast('הספר חזר להמלצות');
        return;
      }
      var r = recCompute().filter(function (x) { return x.key === key; })[0];
      if (!r) return;
      var label = r.title + ', ' + r.author;
      if (what === 'dismiss') {
        recDismissed[key] = { label: label };
        recSend({ kind: 'recommend', key: key, label: label, status: 'dismissed' });
        recRender();
        toast('סומן כלא רלוונטי');
      } else if (what === 'tbr') {
        var id = crypto.randomUUID();
        var p = { title: r.title, author: r.author, series: '', volume: '',
          note: ('המלצה לפי ז׳אנר ' + recGenre + (r.date ? '. ' + (r.out ? 'צפוי לצאת ' : 'יצא ') + r.date : '') + (futSafeUrl(r.url) ? ': ' + r.url : '')).slice(0, 500) };
        tbrItems.push(Object.assign({ id: id, addedAt: new Date().toISOString(), addedBy: (state.user && state.user.name) || '', status: 'active' }, p));
        tbrSend('saveTbr', Object.assign({ id: id, create: true }, p));
        recRender();
        toast('נוסף ל-TBR');
      }
    };
  }

  // ---------- CSV ----------

  function exportCsv() {
    if (!state.loaded) return;
    var rows = [['שם הספר', 'סופר', 'סוג ספר', 'מיקום', 'סדרה', 'כרך', 'ISBN', 'מושאל ל', 'תאריך השאלה']]
      .concat(Logic.sortBooks(state.books, 'title').map(function (b) {
        return [b.title, b.author, b.genre, b.location, b.series, b.volume, b.isbn, b.lentTo, b.lentDate];
      }));
    var text = '\uFEFF' + rows.map(function (r) { return r.map(Logic.csvCell).join(','); }).join('\r\n');
    var url = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }));
    var a = document.createElement('a');
    a.href = url;
    a.download = 'ספריית_ריגר_טבק_' + today() + '.csv';
    a.click();
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
  }

  // ---------- new-book marks (editors only) ----------

  var readPending = {}; // ids being marked as read: a reload must not bring them back
  var readTimer, readChain = Promise.resolve();

  function unreadIds() {
    return Object.keys(state.unread).filter(function (id) { return state.byId[id]; });
  }

  function renderNewBar() {
    var n = unreadIds().length;
    $('newCount').textContent = n;
    $('newBar').classList.toggle('hidden', !n && !state.newOnly);
    $('newToggle').setAttribute('aria-pressed', String(state.newOnly));
    $('newToggle').classList.toggle('bg-library-900', state.newOnly);
    $('newToggle').classList.toggle('text-white', state.newOnly);
    $('newToggle').classList.toggle('border-library-900', state.newOnly);
    $('newToggle').classList.toggle('bg-white', !state.newOnly);
    $('newToggle').classList.toggle('text-library-900', !state.newOnly);
    $('markAllBtn').classList.toggle('hidden', !n);
    if (state.newOnly && !n) { state.newOnly = false; renderNewBar(); }
  }

  /** Replaces the local list with the server's, keeping what is still being marked. */
  function applyUnread(list) {
    var next = {};
    list.forEach(function (id) { if (!readPending[id]) next[id] = true; });
    var same = Object.keys(next).length === Object.keys(state.unread).length &&
      Object.keys(next).every(function (id) { return state.unread[id]; });
    if (same) return; // already what is on screen: rebuilding the cards would only drop the keyboard focus
    state.unread = next;
    renderNewBar();
    renderGrid();
  }

  function loadReadMarks() {
    if (!state.user || !state.user.isEditor || !api.canCall()) return;
    readChain = readChain.then(async function () {
      try {
        applyUnread((await api.call('getReadMarks')).unread);
      } catch (e) { /* the marks are a convenience: viewing and editing work without them */ }
    });
  }

  /** Several books can arrive in a row (e.g. a bulk write): one request is enough. */
  function scheduleReadMarks() {
    clearTimeout(readTimer);
    readTimer = setTimeout(loadReadMarks, 400);
  }

  /** ids: array of book ids, or null for every unread book. The screen changes at once. */
  function markRead(ids) {
    var all = ids === null;
    ids = all ? unreadIds() : ids.filter(function (id) { return state.unread[id]; });
    if (!ids.length) return;
    ids.forEach(function (id) {
      delete state.unread[id];
      readPending[id] = (readPending[id] || 0) + 1;
    });
    renderNewBar();
    renderGrid();
    // The card is rebuilt, so keep the keyboard where it was instead of dropping it on the page.
    if (!all && ids.length === 1) {
      var next = $('grid').querySelector('[data-id="' + ids[0] + '"] [data-act]');
      if (next) next.focus({ preventScroll: true });
    }
    var done = function () {
      ids.forEach(function (id) { if (!--readPending[id]) delete readPending[id]; });
    };
    readChain = readChain.then(async function () {
      try {
        var res = await authed('markRead', all ? { all: true } : { ids: ids });
        done();
        applyUnread(res.unread);
      } catch (e) {
        done();
        ids.forEach(function (id) { if (state.byId[id]) state.unread[id] = true; });
        renderNewBar();
        renderGrid();
        toast(errorText(e), true);
      }
    });
  }

  // ---------- search, filters ----------

  function clearSearch() {
    state.query = '';
    state.scanResult = null;
    $('searchInput').value = '';
    $('clearSearchBtn').classList.add('hidden');
    renderBanner();
    renderGrid();
  }

  function clearFilters() {
    state.location = null;
    state.genre = null;
    state.lentOnly = false;
    state.newOnly = false;
    renderStats();
    renderChips();
    renderNewBar();
  }

  var searchTimer;
  $('searchInput').addEventListener('input', function () {
    var value = this.value;
    clearTimeout(searchTimer);
    $('clearSearchBtn').classList.toggle('hidden', !value);
    searchTimer = setTimeout(function () {
      // A new search starts from the whole library; chips can narrow it afterwards.
      if (!state.query && value) clearFilters();
      state.query = value;
      state.scanResult = null;
      renderBanner();
      renderGrid();
    }, 150);
  });
  $('searchForm').addEventListener('submit', function (e) {
    e.preventDefault();
    $('searchInput').blur();
  });
  $('clearSearchBtn').addEventListener('click', function () {
    clearTimeout(searchTimer);
    clearSearch();
  });

  var scanSeq = 0;
  $('searchScanBtn').addEventListener('click', async function () {
    var isbn = await Scanner.scan();
    if (!isbn) return;
    var seq = ++scanSeq;
    clearTimeout(searchTimer);
    clearFilters();
    state.query = '';
    $('searchInput').value = '';
    $('clearSearchBtn').classList.add('hidden');
    var known = state.books.some(function (b) { return b.isbn && Logic.normalizeIsbn(b.isbn) === isbn; });
    var result = state.scanResult = { isbn: isbn, book: null, state: known ? 'done' : 'looking' };
    renderBanner();
    renderGrid();
    if (known) return;
    var info = await Scanner.lookup(isbn);
    if (seq !== scanSeq || state.scanResult !== result) return;
    result.book = info;
    result.state = 'done';
    renderBanner();
    renderGrid();
  });

  $('banner').addEventListener('click', function (ev) {
    var btn = ev.target.closest('[data-banner]');
    if (!btn) return;
    if (btn.dataset.banner === 'share') return whatsapp(bannerShare);
    var s = state.scanResult;
    openBookForm(null, s
      ? { isbn: s.isbn, title: s.book ? s.book.title : '', author: s.book ? s.book.author : '' }
      : { title: state.query.trim() });
  });

  function onLocationClick(ev) {
    var btn = ev.target.closest('[data-location]');
    if (!btn) return;
    var v = btn.dataset.location;
    state.lentOnly = v === LENT;
    state.location = v && v !== LENT ? v : null;
    renderStats();
    renderChips();
    renderGrid();
  }
  $('stats').addEventListener('click', onLocationClick);
  $('genreChips').addEventListener('click', function (ev) {
    var btn = ev.target.closest('[data-genre]');
    if (!btn) return;
    state.genre = btn.dataset.genre || null;
    renderChips();
    renderGrid();
  });
  $('sortSelect').addEventListener('change', function () {
    state.sort = this.value;
    renderFilterSummary();
    renderGrid();
  });
  $('newToggle').addEventListener('click', function () {
    state.newOnly = !state.newOnly;
    renderNewBar();
    renderGrid();
  });
  $('markAllBtn').addEventListener('click', async function () {
    var n = unreadIds().length;
    if (!n) return;
    if (!(await confirmBox('סימון הכול כנקרא', 'לסמן ' + (n === 1 ? 'ספר אחד' : n + ' ספרים') + ' כנקראו? זה משפיע רק עליכם, ושאר העורכים ימשיכו לראות את הסימון.', 'סמן הכול', false))) return;
    markRead(null);
  });
  $('resetBtn').addEventListener('click', function () {
    clearFilters();
    clearSearch();
  });

  $('grid').addEventListener('click', function (ev) {
    var btn = ev.target.closest('[data-act]');
    if (!btn) return;
    var book = state.byId[btn.closest('[data-id]').dataset.id];
    if (book) cardAction(btn.dataset.act, book);
  });

  new IntersectionObserver(function (entries) {
    if (entries[0].isIntersecting) renderMore();
  }, { rootMargin: '800px' }).observe($('sentinel'));

  // ---------- wiring ----------

  document.addEventListener('click', function (ev) {
    var btn = ev.target.closest('[data-close]');
    if (btn) btn.closest('dialog').close();
  });
  // Header menu: closes on outside click, Escape, or after choosing an item.
  var menuBtn = $('menuBtn'), menuPanel = $('menuPanel');
  function setMenu(open) {
    menuPanel.classList.toggle('hidden', !open);
    menuBtn.setAttribute('aria-expanded', String(open));
  }
  menuBtn.addEventListener('click', function () { setMenu(menuPanel.classList.contains('hidden')); });
  menuPanel.addEventListener('click', function (e) { if (e.target.closest('button')) setMenu(false); });
  document.addEventListener('click', function (e) {
    if (!menuPanel.classList.contains('hidden') && !menuPanel.contains(e.target) && !menuBtn.contains(e.target)) setMenu(false);
  });
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && !menuPanel.classList.contains('hidden')) { setMenu(false); menuBtn.focus(); }
  });

  $('addBtn').addEventListener('click', function () { openBookForm(null); });
  $('binBtn').addEventListener('click', openBin);
  $('logBtn').addEventListener('click', openLog);
  $('listsBtn').addEventListener('click', openLists);
  $('seriesBtn').addEventListener('click', openSeries);
  $('tbrBtn').addEventListener('click', openTbr);
  $('missBtn').addEventListener('click', openMissing);
  // "Future volumes" is hidden for now (waiting for answers from the catalogs). To show it again, add
  // SHOW_FUTURE: true to config.js; the screen, the server and the data are all still in place.
  if ((window.CONFIG || {}).SHOW_FUTURE === true) $('futureBtn').addEventListener('click', openFuture);
  else $('futureBtn').remove();
  $('recBtn').addEventListener('click', openRecommend);
  document.addEventListener('visibilitychange', function () {
    if (!document.hidden && $('panelDialog').open && $('tbrList')) tbrReload(false);
  });
  // Editors usually open the list right after the menu: fetch it while they are looking for the item.
  $('menuBtn').addEventListener('click', function () {
    if (tbrLoaded || tbrFetching || !(state.user && state.user.isEditor)) return;
    tbrFetching = true;
    authed('listTbr').then(function (r) { if (!tbrLoaded) { tbrItems = r.items; tbrLoaded = true; } }).catch(function () {}).then(function () { tbrFetching = false; });
  });
  $('exportBtn').addEventListener('click', exportCsv);
  $('refreshBtn').addEventListener('click', function () { load('manual'); });
  $('retryBtn').addEventListener('click', function () { load(); });
  $('signInBtn').addEventListener('click', async function () {
    if (await promptSignIn('היכנסו עם חשבון הגוגל שלכם כדי להוסיף ולערוך ספרים. לצפייה ולחיפוש אין צורך להתחבר.')) refreshUser();
  });
  $('signOutBtn').addEventListener('click', function () {
    api.signOut();
    setUser(null);
  });

  if (api.isMock) $('mockBar').classList.remove('hidden');
  load();
  api.trySilent(refreshUser);
  refreshUser();
})();
