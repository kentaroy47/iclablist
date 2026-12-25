(() => {
  'use strict';

  const STORAGE_FAVS = 'iclablist_favorites_v1';
  const STORAGE_THEME = 'iclablist_theme_v1';

  const state = {
    data: null,
    tagMap: new Map(),
    regionMap: new Map(),
    categoryMap: new Map(),
    query: '',
    tags: new Set(),
    tagMode: 'or',
    region: 'all',
    category: 'all',
    prefecture: 'all',
    section: 'all',
    onlyFavs: false,
    view: 'grouped',
    sort: 'gojuon',
    favorites: new Set(),
  };

  const dom = {};
  let toastTimer = null;

  function $(id) {
    return document.getElementById(id);
  }

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function normalizeText(str) {
    return String(str || '').normalize('NFKC').toLowerCase();
  }

  function highlight(text, tokens) {
    const safe = escapeHtml(text);
    if (!tokens.length) return safe;
    const escapedTokens = tokens
      .filter((t) => t.length >= 1)
      .map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
    if (!escapedTokens.length) return safe;
    const re = new RegExp(`(${escapedTokens.join('|')})`, 'gi');
    return safe.replace(re, '<mark>$1</mark>');
  }

  function showToast(msg) {
    dom.toast.textContent = msg;
    dom.toast.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => dom.toast.classList.remove('show'), 2200);
  }

  function loadFavorites() {
    try {
      const raw = JSON.parse(localStorage.getItem(STORAGE_FAVS) || '[]');
      if (Array.isArray(raw)) {
        state.favorites = new Set(raw.filter((x) => typeof x === 'string'));
      }
    } catch {
      state.favorites = new Set();
    }
  }

  function saveFavorites() {
    try {
      localStorage.setItem(STORAGE_FAVS, JSON.stringify([...state.favorites]));
    } catch {
      // Ignore private browsing quota errors.
    }
    updateFavBadge();
  }

  function updateFavBadge() {
    dom.favBadge.textContent = String(state.favorites.size);
    dom.btnFavShortcut.classList.toggle('active', state.onlyFavs);
    dom.btnFavShortcut.setAttribute('aria-pressed', String(state.onlyFavs));
  }

  function initTheme() {
    let saved = null;
    try {
      saved = localStorage.getItem(STORAGE_THEME);
    } catch {
      saved = null;
    }
    const prefersDark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
    applyTheme(saved === 'dark' || saved === 'light' ? saved : (prefersDark ? 'dark' : 'light'), false);
  }

  function applyTheme(theme, persist = true) {
    document.documentElement.setAttribute('data-theme', theme);
    dom.themeIcon.textContent = theme === 'dark' ? '☀' : '☾';
    if (persist) {
      try {
        localStorage.setItem(STORAGE_THEME, theme);
      } catch {
        // ignore
      }
    }
  }

  function parseUrlParams() {
    const params = new URLSearchParams(window.location.search);
    const q = params.get('q');
    if (q) state.query = q;

    const tagsParam = params.get('tags');
    if (tagsParam) {
      tagsParam.split(',').forEach((t) => {
        if (state.tagMap.has(t)) state.tags.add(t);
      });
    }

    const mode = params.get('mode');
    if (mode === 'and' || mode === 'or') state.tagMode = mode;

    const region = params.get('region');
    if (region && state.regionMap.has(region)) state.region = region;

    const cat = params.get('category');
    if (cat && state.categoryMap.has(cat)) state.category = cat;

    const pref = params.get('pref');
    if (pref) state.prefecture = pref;

    const sec = params.get('section');
    if (sec === 'lab_site' || sec === 'other') state.section = sec;

    if (params.get('fav') === '1') state.onlyFavs = true;

    const view = params.get('view');
    if (view === 'grouped' || view === 'cards' || view === 'stats') state.view = view;

    const sort = params.get('sort');
    if (['gojuon', 'tag_match', 'researchers', 'lab_first'].includes(sort)) state.sort = sort;
  }

  function syncUrlParams() {
    const params = new URLSearchParams();
    if (state.query.trim()) params.set('q', state.query.trim());
    if (state.tags.size) params.set('tags', [...state.tags].join(','));
    if (state.tagMode !== 'or') params.set('mode', state.tagMode);
    if (state.region !== 'all') params.set('region', state.region);
    if (state.category !== 'all') params.set('category', state.category);
    if (state.prefecture !== 'all') params.set('pref', state.prefecture);
    if (state.section !== 'all') params.set('section', state.section);
    if (state.onlyFavs) params.set('fav', '1');
    if (state.view !== 'grouped') params.set('view', state.view);
    if (state.sort !== 'gojuon') params.set('sort', state.sort);

    const qs = params.toString();
    const nextUrl = qs ? `${window.location.pathname}?${qs}` : window.location.pathname;
    window.history.replaceState(null, '', nextUrl);
  }

  function getSearchTokens() {
    return normalizeText(state.query)
      .split(/\s+/)
      .filter(Boolean);
  }

  function matchesBaseFilters(entry, opts = {}) {
    const { skipTags = false, skipRegion = false } = opts;

    if (state.onlyFavs && !state.favorites.has(entry.id)) return false;
    if (!skipRegion && state.region !== 'all' && entry.region !== state.region) return false;
    if (state.category !== 'all' && entry.category !== state.category) return false;
    if (state.prefecture !== 'all' && entry.prefecture !== state.prefecture) return false;
    if (state.section !== 'all' && entry.section !== state.section) return false;

    const tokens = getSearchTokens();
    if (tokens.length) {
      for (const tok of tokens) {
        if (!entry._search.includes(tok)) return false;
      }
    }

    if (!skipTags && state.tags.size) {
      if (state.tagMode === 'and') {
        for (const t of state.tags) {
          if (!entry.tags.includes(t)) return false;
        }
      } else {
        let hit = false;
        for (const t of state.tags) {
          if (entry.tags.includes(t)) {
            hit = true;
            break;
          }
        }
        if (!hit) return false;
      }
    }

    return true;
  }

  function formatResearchers(entry) {
    const suffix = entry.no_title ? '' : '先生';
    return entry.researchers.map((r) => r + suffix).join('、');
  }

  function formatEntryLabel(entry) {
    const names = formatResearchers(entry);
    if (entry.unit) {
      return names ? `${entry.unit}（${names}）` : entry.unit;
    }
    return names;
  }

  function extractHost(url) {
    try {
      return new URL(url).host;
    } catch {
      return url;
    }
  }

  function hasAnyFilter() {
    return Boolean(
      state.query.trim() ||
      state.tags.size ||
      state.region !== 'all' ||
      state.category !== 'all' ||
      state.prefecture !== 'all' ||
      state.section !== 'all' ||
      state.onlyFavs
    );
  }

  function updatePrefectureOptions() {
    const prefs = new Set();
    for (const inst of state.data.institutions) {
      if (state.region === 'all' || inst.region === state.region) {
        prefs.add(inst.prefecture);
      }
    }
    const ordered = [...prefs].sort((a, b) => a.localeCompare(b, 'ja'));
    if (state.prefecture !== 'all' && !prefs.has(state.prefecture)) {
      state.prefecture = 'all';
    }
    dom.prefSelect.innerHTML =
      '<option value="all">すべて</option>' +
      ordered.map((p) => `<option value="${escapeHtml(p)}">${escapeHtml(p)}</option>`).join('');
    dom.prefSelect.value = state.prefecture;
  }

  function renderTagChips() {
    const baseEntries = state.data.entries.filter((e) => matchesBaseFilters(e, { skipTags: true }));
    const counts = new Map();
    for (const tag of state.data.tags) counts.set(tag.id, 0);

    for (const e of baseEntries) {
      if (state.tagMode === 'and' && state.tags.size) {
        // In AND mode, count entries that already satisfy all selected tags + candidate tag
        let satisfiesSelected = true;
        for (const sel of state.tags) {
          if (!e.tags.includes(sel)) {
            satisfiesSelected = false;
            break;
          }
        }
        if (!satisfiesSelected) continue;
      }
      for (const tid of e.tags) {
        counts.set(tid, (counts.get(tid) || 0) + 1);
      }
    }

    dom.tagChips.innerHTML = state.data.tags
      .map((t) => {
        const active = state.tags.has(t.id);
        const count = counts.get(t.id) || 0;
        const cls = `tag-chip t-${t.id}${active ? ' active' : ''}${count === 0 && !active ? ' zero' : ''}`;
        return `<button type="button" class="${cls}" data-tag="${t.id}" aria-pressed="${active}" title="${escapeHtml(t.description)}">` +
          `<span class="dot" aria-hidden="true"></span>` +
          `<span>${escapeHtml(t.label)}</span>` +
          `<span class="chip-count">${count}</span>` +
          `</button>`;
      })
      .join('');

    dom.btnClearTags.classList.toggle('hidden', state.tags.size === 0);
  }

  function renderRegionChips() {
    const baseEntries = state.data.entries.filter((e) => matchesBaseFilters(e, { skipRegion: true }));
    const counts = new Map();
    for (const r of state.data.regions) counts.set(r.id, 0);
    for (const e of baseEntries) {
      counts.set(e.region, (counts.get(e.region) || 0) + 1);
    }

    const allActive = state.region === 'all';
    const items = [
      `<button type="button" class="mini-chip${allActive ? ' active' : ''}" data-region="all" aria-pressed="${allActive}">全国<span class="chip-count">${baseEntries.length}</span></button>`,
      ...state.data.regions.map((r) => {
        const active = state.region === r.id;
        return `<button type="button" class="mini-chip${active ? ' active' : ''}" data-region="${r.id}" aria-pressed="${active}">${escapeHtml(r.label)}<span class="chip-count">${counts.get(r.id) || 0}</span></button>`;
      }),
    ];
    dom.regionChips.innerHTML = items.join('');
  }

  function renderActiveFilterPills() {
    const pills = [];
    if (state.onlyFavs) {
      pills.push(`<span class="active-pill">★ お気に入りのみ <button type="button" data-remove="fav" aria-label="お気に入り絞り込みを解除">×</button></span>`);
    }
    if (state.region !== 'all') {
      pills.push(`<span class="active-pill">${escapeHtml(state.regionMap.get(state.region))} <button type="button" data-remove="region" aria-label="地域を解除">×</button></span>`);
    }
    if (state.category !== 'all') {
      pills.push(`<span class="active-pill">${escapeHtml(state.categoryMap.get(state.category))} <button type="button" data-remove="category" aria-label="機関区分を解除">×</button></span>`);
    }
    if (state.prefecture !== 'all') {
      pills.push(`<span class="active-pill">${escapeHtml(state.prefecture)} <button type="button" data-remove="prefecture" aria-label="都道府県を解除">×</button></span>`);
    }
    if (state.section !== 'all') {
      const lbl = state.section === 'lab_site' ? '独自サイトのみ' : '教員紹介等のみ';
      pills.push(`<span class="active-pill">${lbl} <button type="button" data-remove="section" aria-label="サイト種別を解除">×</button></span>`);
    }
    dom.activeFilters.innerHTML = pills.join('');
  }

  function renderEntryTagsHtml(entry) {
    return entry.tags
      .map((tid) => {
        const t = state.tagMap.get(tid);
        return `<button type="button" class="tag-pill t-${tid}" data-tag-pick="${tid}" title="${escapeHtml(t.description)}（クリックで絞り込み）">${escapeHtml(t.label)}</button>`;
      })
      .join('');
  }

  function renderGroupedView(filtered) {
    const tokens = getSearchTokens();
    const byKana = new Map();
    for (const row of state.data.kana_rows) byKana.set(row, new Map());

    for (const e of filtered) {
      const instMap = byKana.get(e.kana_row);
      if (!instMap.has(e.institution_id)) {
        instMap.set(e.institution_id, {
          id: e.institution_id,
          name: e.institution,
          prefecture: e.prefecture,
          category: state.categoryMap.get(e.category),
          entries: [],
        });
      }
      instMap.get(e.institution_id).entries.push(e);
    }

    dom.kanaJump.classList.remove('hidden');
    dom.kanaJump.innerHTML = state.data.kana_rows
      .map((row) => {
        const count = byKana.get(row).size;
        return `<a class="kana-link${count === 0 ? ' disabled' : ''}" href="#kana-${encodeURIComponent(row)}">${escapeHtml(row)}</a>`;
      })
      .join('');

    if (!filtered.length) {
      dom.contentArea.innerHTML = renderEmptyState();
      return;
    }

    const sections = [];
    for (const row of state.data.kana_rows) {
      const instMap = byKana.get(row);
      if (!instMap.size) continue;
      let rowEntryCount = 0;
      const cards = [];

      for (const inst of instMap.values()) {
        rowEntryCount += inst.entries.length;
        const rowsHtml = inst.entries
          .map((e) => {
            const isFav = state.favorites.has(e.id);
            const titleText = e.unit ? e.unit : formatResearchers(e);
            const resText = e.unit ? formatResearchers(e) : '';
            return `<li class="entry-row">` +
              `<div class="entry-main">` +
                `<div class="entry-title-line">` +
                  `<a class="entry-link" href="${escapeHtml(e.url)}" target="_blank" rel="noopener noreferrer">${highlight(titleText, tokens)}</a>` +
                  (e.section === 'other' ? `<span class="other-badge">教員紹介等</span>` : '') +
                `</div>` +
                (resText ? `<div class="entry-researchers">${highlight(resText, tokens)}</div>` : '') +
                `<div class="entry-tags">${renderEntryTagsHtml(e)}</div>` +
              `</div>` +
              `<button type="button" class="fav-btn${isFav ? ' active' : ''}" data-fav="${e.id}" aria-pressed="${isFav}" aria-label="お気に入りに${isFav ? '登録済み（解除）' : '追加'}" title="${isFav ? 'お気に入り解除' : 'お気に入り登録'}">${isFav ? '★' : '☆'}</button>` +
            `</li>`;
          })
          .join('');

        cards.push(
          `<article class="inst-card">` +
            `<div class="inst-header">` +
              `<div class="inst-title-wrap">` +
                `<h3 class="inst-name">${highlight(inst.name, tokens)}</h3>` +
                `<span class="meta-badge">${escapeHtml(inst.prefecture)}</span>` +
                `<span class="meta-badge">${escapeHtml(inst.category)}</span>` +
              `</div>` +
              `<span class="inst-count">${inst.entries.length}件</span>` +
            `</div>` +
            `<ul class="entry-list">${rowsHtml}</ul>` +
          `</article>`
        );
      }

      sections.push(
        `<section class="kana-section" id="kana-${encodeURIComponent(row)}">` +
          `<h2 class="kana-heading">${escapeHtml(row)} <span class="kana-meta">${instMap.size}機関・${rowEntryCount}件</span></h2>` +
          `<div class="inst-grid">${cards.join('')}</div>` +
        `</section>`
      );
    }

    dom.contentArea.innerHTML = sections.join('');
  }

  function renderCardsView(filtered) {
    dom.kanaJump.classList.add('hidden');
    if (!filtered.length) {
      dom.contentArea.innerHTML = renderEmptyState();
      return;
    }

    const tokens = getSearchTokens();
    const sorted = [...filtered];
    if (state.sort === 'tag_match') {
      sorted.sort((a, b) => {
        const ma = state.tags.size
          ? a.tags.filter((t) => state.tags.has(t)).length
          : a.tags.length;
        const mb = state.tags.size
          ? b.tags.filter((t) => state.tags.has(t)).length
          : b.tags.length;
        return mb - ma || a._order - b._order;
      });
    } else if (state.sort === 'researchers') {
      sorted.sort((a, b) => b.researchers.length - a.researchers.length || a._order - b._order);
    } else if (state.sort === 'lab_first') {
      sorted.sort((a, b) => (a.section !== 'lab_site') - (b.section !== 'lab_site') || a._order - b._order);
    }

    const cards = sorted.map((e) => {
      const isFav = state.favorites.has(e.id);
      const titleText = e.unit ? e.unit : formatResearchers(e);
      const resText = e.unit ? formatResearchers(e) : '';
      return `<article class="lab-card">` +
        `<div class="lab-card-top">` +
          `<div class="lab-card-inst">` +
            `<span>${highlight(e.institution, tokens)}</span>` +
            `<span class="meta-badge">${escapeHtml(e.prefecture)}</span>` +
            `<span class="meta-badge">${escapeHtml(state.categoryMap.get(e.category))}</span>` +
          `</div>` +
          `<button type="button" class="fav-btn${isFav ? ' active' : ''}" data-fav="${e.id}" aria-pressed="${isFav}" aria-label="お気に入り切替">${isFav ? '★' : '☆'}</button>` +
        `</div>` +
        `<div class="entry-title-line">` +
          `<a class="entry-link" href="${escapeHtml(e.url)}" target="_blank" rel="noopener noreferrer">${highlight(titleText, tokens)}</a>` +
          (e.section === 'other' ? `<span class="other-badge">教員紹介等</span>` : '') +
        `</div>` +
        (resText ? `<div class="entry-researchers">${highlight(resText, tokens)}</div>` : '') +
        `<div class="entry-tags">${renderEntryTagsHtml(e)}</div>` +
        `<div class="lab-card-domain">${escapeHtml(extractHost(e.url))}</div>` +
      `</article>`;
    });

    dom.contentArea.innerHTML = `<div class="flat-grid">${cards.join('')}</div>`;
  }

  function renderStatsView(filtered) {
    dom.kanaJump.classList.add('hidden');
    if (!filtered.length) {
      dom.contentArea.innerHTML = renderEmptyState();
      return;
    }

    // 1. Tag counts
    const tagCounts = state.data.tags.map((t) => ({
      id: t.id,
      label: t.label,
      count: filtered.filter((e) => e.tags.includes(t.id)).length,
    })).sort((a, b) => b.count - a.count);
    const maxTag = Math.max(1, ...tagCounts.map((x) => x.count));

    const tagBars = tagCounts.map((t) =>
      `<button type="button" class="bar-row" data-stat-tag="${t.id}">` +
        `<span class="bar-label">${escapeHtml(t.label)}</span>` +
        `<span class="bar-track"><span class="bar-fill t-${t.id}" style="width:${(t.count / maxTag) * 100}%;background:var(--tc-fg)"></span></span>` +
        `<span class="bar-val">${t.count}</span>` +
      `</button>`
    ).join('');

    // 2. Region counts
    const regCounts = state.data.regions.map((r) => ({
      id: r.id,
      label: r.label,
      count: filtered.filter((e) => e.region === r.id).length,
    }));
    const maxReg = Math.max(1, ...regCounts.map((x) => x.count));

    const regBars = regCounts.map((r) =>
      `<button type="button" class="bar-row" data-stat-region="${r.id}">` +
        `<span class="bar-label">${escapeHtml(r.label)}</span>` +
        `<span class="bar-track"><span class="bar-fill" style="width:${(r.count / maxReg) * 100}%"></span></span>` +
        `<span class="bar-val">${r.count}</span>` +
      `</button>`
    ).join('');

    // 3. Top institutions
    const instCountsMap = new Map();
    for (const e of filtered) {
      instCountsMap.set(e.institution, (instCountsMap.get(e.institution) || 0) + 1);
    }
    const topInsts = [...instCountsMap.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'ja'))
      .slice(0, 15);
    const maxInst = Math.max(1, ...topInsts.map((x) => x[1]));

    const instBars = topInsts.map(([name, count]) =>
      `<button type="button" class="bar-row" data-stat-inst="${escapeHtml(name)}">` +
        `<span class="bar-label">${escapeHtml(name)}</span>` +
        `<span class="bar-track"><span class="bar-fill" style="width:${(count / maxInst) * 100}%"></span></span>` +
        `<span class="bar-val">${count}</span>` +
      `</button>`
    ).join('');

    // 4. Region x Tag heatmap
    let maxCell = 1;
    const matrix = state.data.regions.map((r) => {
      const cells = state.data.tags.map((t) => {
        const c = filtered.filter((e) => e.region === r.id && e.tags.includes(t.id)).length;
        if (c > maxCell) maxCell = c;
        return { tagId: t.id, count: c };
      });
      return { region: r, cells };
    });

    const headerCols = state.data.tags
      .map((t) => `<th title="${escapeHtml(t.description)}">${escapeHtml(t.label)}</th>`)
      .join('');

    const matrixRows = matrix.map(({ region, cells }) => {
      const tds = cells.map(({ tagId, count }) => {
        const alpha = count ? (0.1 + 0.55 * (count / maxCell)).toFixed(2) : '0';
        const style = count ? `background:rgba(37, 99, 235, ${alpha})` : '';
        return `<td style="${style}"><button type="button" class="matrix-cell-btn" data-matrix-region="${region.id}" data-matrix-tag="${tagId}" ${count ? '' : 'disabled'}>${count || '-'}</button></td>`;
      }).join('');
      return `<tr><th>${escapeHtml(region.label)}</th>${tds}</tr>`;
    }).join('');

    dom.contentArea.innerHTML =
      `<div class="stats-grid">` +
        `<article class="stats-card">` +
          `<h2>分野タグ別の掲載項目数</h2>` +
          `<p class="stats-hint">クリックするとその分野タグで絞り込み、一覧を表示します</p>` +
          `<div class="bar-list">${tagBars}</div>` +
        `</article>` +
        `<article class="stats-card">` +
          `<h2>地域別の掲載項目数</h2>` +
          `<p class="stats-hint">クリックするとその地域で絞り込み、一覧を表示します</p>` +
          `<div class="bar-list">${regBars}</div>` +
        `</article>` +
        `<article class="stats-card">` +
          `<h2>機関別 掲載項目数（上位15機関）</h2>` +
          `<p class="stats-hint">クリックするとその機関名で検索します</p>` +
          `<div class="bar-list">${instBars}</div>` +
        `</article>` +
        `<article class="stats-card stats-card-wide">` +
          `<h2>地域 × 分野タグ ヒートマップ</h2>` +
          `<p class="stats-hint">任意のセルをクリックすると「地域＋分野タグ」で絞り込んだ一覧へ移動します</p>` +
          `<div class="matrix-wrap"><table class="matrix-table"><thead><tr><th>地域</th>${headerCols}</tr></thead><tbody>${matrixRows}</tbody></table></div>` +
        `</article>` +
      `</div>`;
  }

  function renderEmptyState() {
    return `<div class="empty-state">` +
      `<p>条件に一致する研究室が見つかりませんでした。</p>` +
      `<button type="button" class="btn btn-primary" data-action="reset">絞り込み条件をリセット</button>` +
    `</div>`;
  }

  function renderAll() {
    const filtered = state.data.entries.filter((e) => matchesBaseFilters(e));
    const uniqueInsts = new Set(filtered.map((e) => e.institution_id)).size;
    const uniquePeople = new Set();
    for (const e of filtered) {
      for (const rid of e.researcher_ids) uniquePeople.add(rid);
    }

    dom.resultSummary.innerHTML =
      `<strong>${filtered.length}件</strong>（${uniqueInsts}機関・${uniquePeople.size}名）を表示中`;

    dom.btnClearSearch.classList.toggle('hidden', state.query.length === 0);
    dom.btnResetAll.classList.toggle('hidden', !hasAnyFilter());
    dom.sortWrap.classList.toggle('hidden', state.view !== 'cards');

    renderTagChips();
    renderRegionChips();
    renderActiveFilterPills();
    updateFavBadge();

    if (state.view === 'grouped') {
      renderGroupedView(filtered);
    } else if (state.view === 'cards') {
      renderCardsView(filtered);
    } else {
      renderStatsView(filtered);
    }

    syncUrlParams();
    state._lastFiltered = filtered;
  }

  function resetAllFilters() {
    state.query = '';
    state.tags.clear();
    state.tagMode = 'or';
    state.region = 'all';
    state.category = 'all';
    state.prefecture = 'all';
    state.section = 'all';
    state.onlyFavs = false;
    dom.searchInput.value = '';
    dom.categorySelect.value = 'all';
    dom.sectionSelect.value = 'all';
    updatePrefectureOptions();
    syncSegmentedButtons();
    renderAll();
  }

  function syncSegmentedButtons() {
    document.querySelectorAll('[data-tag-mode]').forEach((btn) => {
      const active = btn.dataset.tagMode === state.tagMode;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-pressed', String(active));
    });
    document.querySelectorAll('[data-view]').forEach((btn) => {
      const active = btn.dataset.view === state.view;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-selected', String(active));
    });
    dom.sortSelect.value = state.sort;
  }

  function exportCsv(entries) {
    const headers = ['機関名', '都道府県', '地域', '機関区分', '研究室・項目名', '教員名', '種別', '分野タグ', 'URL'];
    const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const rows = [
      headers.map(esc).join(','),
      ...entries.map((e) => [
        e.institution,
        e.prefecture,
        state.regionMap.get(e.region),
        state.categoryMap.get(e.category),
        e.unit || '',
        formatResearchers(e),
        e.section === 'lab_site' ? '独自研究室サイト' : '教員紹介等',
        e.tags.map((t) => state.tagMap.get(t).label).join(' / '),
        e.url,
      ].map(esc).join(',')),
    ];
    const blob = new Blob(['\ufeff' + rows.join('\r\n') + '\r\n'], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `iclablist_${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    showToast(`${entries.length}件をCSVでダウンロードしました`);
  }

  async function copyMarkdown(entries) {
    const byInst = new Map();
    for (const e of entries) {
      if (!byInst.has(e.institution)) byInst.set(e.institution, []);
      byInst.get(e.institution).push(e);
    }
    const lines = [];
    for (const [inst, rows] of byInst.entries()) {
      lines.push(`### ${inst}`, '');
      for (const e of rows) {
        const label = formatEntryLabel(e);
        const other = e.section === 'other' ? '〔教員紹介等〕' : '';
        const tags = e.tags.map((t) => `\`${state.tagMap.get(t).label}\``).join(' ');
        lines.push(`- [${label}](${e.url})${other} ${tags}`);
      }
      lines.push('');
    }
    try {
      await navigator.clipboard.writeText(lines.join('\n').trim() + '\n');
      showToast(`${entries.length}件をMarkdown形式でコピーしました`);
    } catch {
      showToast('クリップボードへのコピーに失敗しました');
    }
  }

  async function copyShareUrl() {
    try {
      await navigator.clipboard.writeText(window.location.href);
      showToast('現在の絞り込み条件URLをコピーしました');
    } catch {
      showToast('URLコピーに失敗しました');
    }
  }

  function populateCriteriaModal() {
    const rows = state.data.tags.map((t) =>
      `<tr><th><span class="tag-pill t-${t.id}" style="pointer-events:none">${escapeHtml(t.label)}</span></th><td>${escapeHtml(t.description)}</td></tr>`
    ).join('');
    dom.criteriaTagTable.innerHTML = `<table class="criteria-table"><tbody>${rows}</tbody></table>`;
  }

  function bindEvents() {
    dom.searchInput.addEventListener('input', () => {
      state.query = dom.searchInput.value;
      renderAll();
    });

    dom.btnClearSearch.addEventListener('click', () => {
      state.query = '';
      dom.searchInput.value = '';
      dom.searchInput.focus();
      renderAll();
    });

    dom.btnResetAll.addEventListener('click', resetAllFilters);

    dom.btnClearTags.addEventListener('click', () => {
      state.tags.clear();
      renderAll();
    });

    dom.tagChips.addEventListener('click', (ev) => {
      const btn = ev.target.closest('[data-tag]');
      if (!btn) return;
      const tid = btn.dataset.tag;
      if (state.tags.has(tid)) state.tags.delete(tid);
      else state.tags.add(tid);
      renderAll();
    });

    document.querySelectorAll('[data-tag-mode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.tagMode = btn.dataset.tagMode;
        syncSegmentedButtons();
        renderAll();
      });
    });

    dom.regionChips.addEventListener('click', (ev) => {
      const btn = ev.target.closest('[data-region]');
      if (!btn) return;
      state.region = btn.dataset.region;
      updatePrefectureOptions();
      renderAll();
    });

    dom.categorySelect.addEventListener('change', () => {
      state.category = dom.categorySelect.value;
      renderAll();
    });

    dom.prefSelect.addEventListener('change', () => {
      state.prefecture = dom.prefSelect.value;
      renderAll();
    });

    dom.sectionSelect.addEventListener('change', () => {
      state.section = dom.sectionSelect.value;
      renderAll();
    });

    dom.btnFavShortcut.addEventListener('click', () => {
      state.onlyFavs = !state.onlyFavs;
      renderAll();
    });

    document.querySelectorAll('[data-view]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.view = btn.dataset.view;
        syncSegmentedButtons();
        renderAll();
      });
    });

    dom.sortSelect.addEventListener('change', () => {
      state.sort = dom.sortSelect.value;
      renderAll();
    });

    dom.activeFilters.addEventListener('click', (ev) => {
      const btn = ev.target.closest('[data-remove]');
      if (!btn) return;
      const kind = btn.dataset.remove;
      if (kind === 'fav') state.onlyFavs = false;
      else if (kind === 'region') { state.region = 'all'; updatePrefectureOptions(); }
      else if (kind === 'category') { state.category = 'all'; dom.categorySelect.value = 'all'; }
      else if (kind === 'prefecture') { state.prefecture = 'all'; dom.prefSelect.value = 'all'; }
      else if (kind === 'section') { state.section = 'all'; dom.sectionSelect.value = 'all'; }
      renderAll();
    });

    dom.contentArea.addEventListener('click', (ev) => {
      const favBtn = ev.target.closest('[data-fav]');
      if (favBtn) {
        const id = favBtn.dataset.fav;
        if (state.favorites.has(id)) {
          state.favorites.delete(id);
          showToast('お気に入りから解除しました');
        } else {
          state.favorites.add(id);
          showToast('お気に入りに登録しました');
        }
        saveFavorites();
        renderAll();
        return;
      }

      const tagPick = ev.target.closest('[data-tag-pick]');
      if (tagPick) {
        const tid = tagPick.dataset.tagPick;
        if (state.tags.has(tid)) state.tags.delete(tid);
        else state.tags.add(tid);
        renderAll();
        return;
      }

      const resetBtn = ev.target.closest('[data-action="reset"]');
      if (resetBtn) {
        resetAllFilters();
        return;
      }

      const statTag = ev.target.closest('[data-stat-tag]');
      if (statTag) {
        state.tags.clear();
        state.tags.add(statTag.dataset.statTag);
        state.view = 'grouped';
        syncSegmentedButtons();
        renderAll();
        return;
      }

      const statReg = ev.target.closest('[data-stat-region]');
      if (statReg) {
        state.region = statReg.dataset.statRegion;
        updatePrefectureOptions();
        state.view = 'grouped';
        syncSegmentedButtons();
        renderAll();
        return;
      }

      const statInst = ev.target.closest('[data-stat-inst]');
      if (statInst) {
        state.query = statInst.dataset.statInst;
        dom.searchInput.value = state.query;
        state.view = 'grouped';
        syncSegmentedButtons();
        renderAll();
        return;
      }

      const matCell = ev.target.closest('[data-matrix-region]');
      if (matCell && !matCell.disabled) {
        state.region = matCell.dataset.matrixRegion;
        updatePrefectureOptions();
        state.tags.clear();
        state.tags.add(matCell.dataset.matrixTag);
        state.view = 'grouped';
        syncSegmentedButtons();
        renderAll();
      }
    });

    dom.btnShareUrl.addEventListener('click', copyShareUrl);
    dom.btnCopyMd.addEventListener('click', () => copyMarkdown(state._lastFiltered || []));
    dom.btnExportCsv.addEventListener('click', () => exportCsv(state._lastFiltered || []));

    dom.btnTheme.addEventListener('click', () => {
      const current = document.documentElement.getAttribute('data-theme');
      applyTheme(current === 'dark' ? 'light' : 'dark', true);
    });

    dom.btnCriteria.addEventListener('click', () => {
      if (typeof dom.criteriaDialog.showModal === 'function') {
        dom.criteriaDialog.showModal();
      }
    });
    dom.btnCloseCriteria.addEventListener('click', () => dom.criteriaDialog.close());
    dom.criteriaDialog.addEventListener('click', (ev) => {
      if (ev.target === dom.criteriaDialog) dom.criteriaDialog.close();
    });

    document.addEventListener('keydown', (ev) => {
      if (ev.key === '/' && document.activeElement !== dom.searchInput && !dom.criteriaDialog.open) {
        const tag = (document.activeElement && document.activeElement.tagName) || '';
        if (!['INPUT', 'TEXTAREA', 'SELECT'].includes(tag)) {
          ev.preventDefault();
          dom.searchInput.focus();
          dom.searchInput.select();
        }
      } else if (ev.key === 'Escape' && document.activeElement === dom.searchInput) {
        if (state.query) {
          state.query = '';
          dom.searchInput.value = '';
          renderAll();
        } else {
          dom.searchInput.blur();
        }
      }
    });
  }

  async function init() {
    dom.kpiInsts = $('kpi-insts');
    dom.kpiEntries = $('kpi-entries');
    dom.kpiPeople = $('kpi-people');
    dom.kpiUpdated = $('kpi-updated');
    dom.searchInput = $('search-input');
    dom.btnClearSearch = $('btn-clear-search');
    dom.btnResetAll = $('btn-reset-all');
    dom.btnClearTags = $('btn-clear-tags');
    dom.tagChips = $('tag-chips');
    dom.regionChips = $('region-chips');
    dom.categorySelect = $('category-select');
    dom.prefSelect = $('pref-select');
    dom.sectionSelect = $('section-select');
    dom.resultSummary = $('result-summary');
    dom.activeFilters = $('active-filters');
    dom.kanaJump = $('kana-jump');
    dom.contentArea = $('content-area');
    dom.sortWrap = $('sort-wrap');
    dom.sortSelect = $('sort-select');
    dom.btnFavShortcut = $('btn-fav-shortcut');
    dom.favBadge = $('fav-badge');
    dom.btnShareUrl = $('btn-share-url');
    dom.btnCopyMd = $('btn-copy-md');
    dom.btnExportCsv = $('btn-export-csv');
    dom.btnTheme = $('btn-theme');
    dom.themeIcon = $('theme-icon');
    dom.btnCriteria = $('btn-criteria');
    dom.criteriaDialog = $('criteria-dialog');
    dom.btnCloseCriteria = $('btn-close-criteria');
    dom.criteriaTagTable = $('criteria-tag-table');
    dom.toast = $('toast');

    initTheme();
    loadFavorites();

    try {
      const resp = await fetch('data.json', { cache: 'no-cache' });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      state.data = await resp.json();
    } catch (err) {
      dom.contentArea.innerHTML = `<div class="empty-state"><p>データの読み込みに失敗しました（${escapeHtml(err.message)}）。</p></div>`;
      return;
    }

    for (const t of state.data.tags) state.tagMap.set(t.id, t);
    for (const r of state.data.regions) state.regionMap.set(r.id, r.label);
    for (const c of state.data.categories) state.categoryMap.set(c.id, c.label);

    // Precompute normalized search index and stable order
    state.data.entries.forEach((e, idx) => {
      e._order = idx;
      const tagLabels = e.tags.map((tid) => state.tagMap.get(tid).label).join(' ');
      e._search = normalizeText([
        e.institution,
        e.institution_reading,
        e.prefecture,
        state.regionMap.get(e.region),
        state.categoryMap.get(e.category),
        e.unit || '',
        e.researchers.join(' '),
        tagLabels,
      ].join(' '));
    });

    // Populate KPIs & static dropdowns
    const g = state.data.generated;
    dom.kpiInsts.textContent = String(g.institution_count);
    dom.kpiEntries.textContent = String(g.entry_count);
    dom.kpiPeople.textContent = String(g.researcher_count);
    dom.kpiUpdated.textContent = g.last_updated || '-';

    dom.categorySelect.innerHTML =
      '<option value="all">すべて</option>' +
      state.data.categories.map((c) => `<option value="${c.id}">${escapeHtml(c.label)}</option>`).join('');

    parseUrlParams();
    dom.searchInput.value = state.query;
    dom.categorySelect.value = state.category;
    dom.sectionSelect.value = state.section;
    updatePrefectureOptions();
    syncSegmentedButtons();
    populateCriteriaModal();
    bindEvents();
    renderAll();
  }

  document.addEventListener('DOMContentLoaded', init);
})();
