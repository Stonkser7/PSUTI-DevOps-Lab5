'use strict';

const API_BASE = '/api/v1';
const FAVORITES_KEY = 'kazan-events:favorites:v1';
const PAGE_SIZE = 24;
const AUTO_REFRESH_MS = 60_000;

const state = {
  tab: 'favorites',
  favoriteIds: readFavorites(),
  favoriteEvents: [],
  catalogEvents: [],
  catalogPage: 1,
  catalogTotal: 0,
  catalogHasMore: false,
  catalogLoading: false,
  favoritesLoading: false,
  refreshing: false,
  search: '',
  updatedAt: null,
};

const elements = {
  grid: document.querySelector('#event-grid'),
  search: document.querySelector('#search-input'),
  count: document.querySelector('#result-count'),
  loadMoreWrap: document.querySelector('#load-more-wrap'),
  loadMore: document.querySelector('#load-more-button'),
  refresh: document.querySelector('#refresh-button'),
  sidebarCount: document.querySelector('#sidebar-favorite-count'),
  summaryFavorites: document.querySelector('#summary-favorites'),
  summaryAvailable: document.querySelector('#summary-available'),
  summaryUpdated: document.querySelector('#summary-updated'),
  pageTitle: document.querySelector('#page-title'),
  pageSubtitle: document.querySelector('#page-subtitle'),
  sectionKicker: document.querySelector('#section-kicker'),
  sectionTitle: document.querySelector('#section-title'),
  breadcrumb: document.querySelector('#breadcrumb-current'),
  connectionDot: document.querySelector('#connection-dot'),
  connectionLabel: document.querySelector('#connection-label'),
  today: document.querySelector('#today-label'),
  toast: document.querySelector('#toast'),
};

function readFavorites() {
  try {
    const parsed = JSON.parse(localStorage.getItem(FAVORITES_KEY) || '[]');
    return Array.isArray(parsed) ? [...new Set(parsed.filter((id) => typeof id === 'string' && id.length > 0))] : [];
  } catch (error) {
    console.warn('Не удалось прочитать список избранного:', error);
    return [];
  }
}

function saveFavorites() {
  try {
    localStorage.setItem(FAVORITES_KEY, JSON.stringify(state.favoriteIds));
  } catch (error) {
    showToast('Браузер не разрешил сохранить избранное. Проверь настройки хранилища.');
    console.error('Не удалось сохранить избранное:', error);
  }
}

async function apiGet(path) {
  const response = await fetch(`${API_BASE}${path}`, {
    method: 'GET',
    headers: { Accept: 'application/json' },
    cache: 'no-store',
  });

  let payload;
  try {
    payload = await response.json();
  } catch {
    throw new Error(`Сервер вернул некорректный ответ (${response.status}).`);
  }

  if (!response.ok) {
    const message = payload?.error?.message || payload?.detail || `Ошибка HTTP ${response.status}`;
    throw new Error(message);
  }
  return payload;
}

function setConnection(online, message) {
  elements.connectionDot.classList.toggle('online', online);
  elements.connectionDot.classList.toggle('offline', !online);
  elements.connectionLabel.textContent = message;
}

function showToast(message) {
  elements.toast.textContent = message;
  elements.toast.classList.add('show');
  window.clearTimeout(showToast.timeoutId);
  showToast.timeoutId = window.setTimeout(() => elements.toast.classList.remove('show'), 2800);
}

function setLoading(isLoading) {
  elements.refresh.classList.toggle('is-loading', isLoading);
  elements.refresh.disabled = isLoading;
}

function formatDate(value, options = {}) {
  if (!value) return 'Дата не указана';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return 'Дата не указана';
  return new Intl.DateTimeFormat('ru-RU', {
    timeZone: 'Europe/Moscow',
    day: 'numeric',
    month: 'long',
    ...(options.year ? { year: 'numeric' } : {}),
    ...(options.time ? { hour: '2-digit', minute: '2-digit' } : {}),
  }).format(date);
}

function formatTime(value) {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat('ru-RU', {
    timeZone: 'Europe/Moscow', hour: '2-digit', minute: '2-digit',
  }).format(date);
}

function formatMoney(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '—';
  if (value === 0) return 'Бесплатно';
  return `${new Intl.NumberFormat('ru-RU').format(value)} ₽`;
}

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (char) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[char]);
}

function genreLabel(code) {
  const labels = {
    concert: 'КОНЦЕРТ', theatre: 'ТЕАТР', standup: 'СТЕНДАП', festival: 'ФЕСТИВАЛЬ',
    cinema: 'КИНО', workshop: 'МАСТЕР-КЛАСС', excursion: 'ЭКСКУРСИЯ', exhibition: 'ВЫСТАВКА',
    other: 'СОБЫТИЕ',
  };
  return labels[code] || 'СОБЫТИЕ';
}

function statusInfo(status) {
  const map = {
    published: ['Опубликовано', ''],
    cancelled: ['Отменено', 'cancelled'],
    archived: ['В архиве', 'archived'],
    draft: ['Черновик', 'draft'],
  };
  return map[status] || ['Статус неизвестен', 'draft'];
}

function eventHue(event) {
  const source = `${event.id || ''}${event.genre_code || ''}`;
  let hash = 0;
  for (let index = 0; index < source.length; index += 1) hash = ((hash << 5) - hash + source.charCodeAt(index)) | 0;
  return 220 + (Math.abs(hash) % 115);
}

function eventMatchesSearch(event, query) {
  if (!query) return true;
  const haystack = [event.title, event.description, event.artist?.name, event.venue?.name,
    event.venue?.formatted_address, genreLabel(event.genre_code)].join(' ').toLocaleLowerCase('ru-RU');
  return haystack.includes(query.toLocaleLowerCase('ru-RU'));
}

function renderEventCard(event, isFavorite) {
  const artistName = event.artist?.name || 'Исполнитель не указан';
  const venueName = event.venue?.formatted_address || event.venue?.name || 'Площадка не указана';
  const status = statusInfo(event.status);
  const tickets = Number.isFinite(event.available_tickets) ? event.available_tickets : null;
  const ticketsClass = tickets === null ? '' : tickets <= 0 ? 'none' : tickets <= 10 ? 'low' : '';
  const ticketsText = tickets === null ? 'Нет данных' : tickets <= 0 ? 'Билетов нет' : `Осталось ${new Intl.NumberFormat('ru-RU').format(tickets)}`;
  const posterTitle = escapeHtml(event.title || 'Событие');
  const id = escapeHtml(event.id);
  const statusLabel = escapeHtml(status[0]);
  const safeHue = eventHue(event);

  return `
    <article class="event-card">
      <div class="poster" style="--poster-hue:${safeHue}">
        <span class="poster-genre">${escapeHtml(genreLabel(event.genre_code))}</span>
        <span class="poster-pattern" aria-hidden="true">✦</span>
        <div class="poster-label">${posterTitle}</div>
        <button class="favorite-toggle ${isFavorite ? 'selected' : ''}" type="button"
          data-action="toggle-favorite" data-id="${id}" aria-label="${isFavorite ? 'Убрать из избранного' : 'Добавить в избранное'}"
          aria-pressed="${isFavorite ? 'true' : 'false'}">${isFavorite ? '♥' : '♡'}</button>
      </div>
      <div class="event-body">
        <div class="event-date">
          <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3.5" y="5" width="17" height="16" rx="2"/><path d="M7.5 3v4M16.5 3v4M4 9.5h16"/></svg>
          ${escapeHtml(formatDate(event.starts_at, { year: true }))} · ${escapeHtml(formatTime(event.starts_at))}
        </div>
        <h3 class="event-title">${posterTitle}</h3>
        <div class="event-artist">${escapeHtml(artistName)}</div>
        <div class="event-venue">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M19 10c0 5-7 11-7 11S5 15 5 10a7 7 0 1 1 14 0Z"/><circle cx="12" cy="10" r="2.2"/></svg>
          <span>${escapeHtml(venueName)}</span>
        </div>
        <div class="event-divider"></div>
        <div class="event-bottom">
          <div><span class="price-label">ЦЕНА БИЛЕТА</span><strong class="event-price">${escapeHtml(formatMoney(event.price_rub))}</strong></div>
          <div><span class="tickets-label">ДОСТУПНОСТЬ</span><span class="tickets-value ${ticketsClass}"><i class="tickets-dot"></i>${escapeHtml(ticketsText)}</span></div>
        </div>
        <span class="event-status ${status[1]}">${statusLabel}</span>
      </div>
    </article>`;
}

function renderSummary() {
  const events = state.favoriteEvents;
  const availableCount = events.filter((event) => Number(event.available_tickets) > 0 && event.status === 'published').length;
  elements.sidebarCount.textContent = String(state.favoriteIds.length);
  elements.summaryFavorites.textContent = String(state.favoriteIds.length);
  elements.summaryAvailable.textContent = String(availableCount);
  elements.summaryUpdated.textContent = state.updatedAt ? formatTime(state.updatedAt) : '—';
}

function render() {
  const isFavorites = state.tab === 'favorites';
  const source = isFavorites ? state.favoriteEvents : state.catalogEvents;
  const visible = source.filter((event) => eventMatchesSearch(event, state.search));

  document.querySelectorAll('[data-tab]').forEach((button) => {
    button.classList.toggle('active', button.dataset.tab === state.tab);
  });

  elements.pageTitle.innerHTML = isFavorites ? 'Твоё избранное<span class="title-period">.</span>' : 'Открой Казань<span class="title-period">.</span>';
  elements.pageSubtitle.textContent = isFavorites
    ? 'Все события, которые ты сохранил, в одном месте.'
    : 'Выбирай интересные события и добавляй их в избранное.';
  elements.sectionKicker.textContent = isFavorites ? 'ТВОЯ ПОДБОРКА' : 'СОБЫТИЯ ГОРОДА';
  elements.sectionTitle.textContent = isFavorites ? 'Сохранённые события' : 'Каталог событий';
  elements.breadcrumb.textContent = isFavorites ? 'Избранное' : 'Каталог событий';
  elements.count.textContent = isFavorites
    ? `${visible.length} из ${state.favoriteIds.length} сохранённых`
    : `${visible.length} из ${state.catalogTotal} событий на странице`;

  if (!visible.length) {
    const isFiltered = Boolean(state.search);
    const title = isFiltered ? 'Ничего не найдено' : isFavorites ? 'Пока здесь пусто' : 'События не найдены';
    const message = isFiltered
      ? 'Попробуй изменить поисковый запрос.'
      : isFavorites
        ? 'Открой каталог, найди интересное событие и нажми на сердечко. Оно появится здесь.'
        : 'В каталоге пока нет опубликованных событий. Попробуй обновить список позже.';
    const action = !isFiltered && isFavorites
      ? '<button class="primary-button" type="button" data-action="open-catalog">Перейти в каталог</button>'
      : !isFiltered
        ? '<button class="secondary-button" type="button" data-action="reload-catalog">Обновить каталог</button>'
        : '';
    elements.grid.innerHTML = `<div class="empty-state"><div class="empty-illustration">${isFavorites ? '♡' : '⌕'}</div><strong>${title}</strong><p>${message}</p>${action}</div>`;
  } else {
    elements.grid.innerHTML = visible.map((event) => renderEventCard(event, state.favoriteIds.includes(event.id))).join('');
  }

  elements.loadMoreWrap.hidden = isFavorites || !state.catalogHasMore;
  elements.loadMore.disabled = state.catalogLoading;
  elements.loadMore.textContent = state.catalogLoading ? 'Загрузка…' : 'Показать ещё события ↓';
  renderSummary();
}

async function loadCatalog({ append = false } = {}) {
  if (state.catalogLoading) return;
  state.catalogLoading = true;
  if (!append) {
    state.catalogPage = 1;
    state.catalogEvents = [];
    elements.grid.innerHTML = '<div class="loading-state"><span class="loader"></span><span>Загружаем каталог…</span></div>';
  }
  render();

  try {
    const page = append ? state.catalogPage + 1 : 1;
    const params = new URLSearchParams({
      page: String(page), page_size: String(PAGE_SIZE), include: 'venue,artist',
      status: 'published', sort: 'starts_at',
    });
    if (state.search) params.set('q', state.search);
    const result = await apiGet(`/events?${params.toString()}`);
    const batch = Array.isArray(result.data) ? result.data : [];
    state.catalogEvents = append ? [...state.catalogEvents, ...batch] : batch;
    state.catalogPage = page;
    state.catalogTotal = Number(result.meta?.total ?? state.catalogEvents.length);
    state.catalogHasMore = state.catalogEvents.length < state.catalogTotal && batch.length > 0;
    setConnection(true, 'Соединение с API активно');
  } catch (error) {
    console.error('Ошибка загрузки каталога:', error);
    if (!append) {
      elements.grid.innerHTML = `<div class="error-state"><strong>Не удалось загрузить каталог</strong><p>${escapeHtml(error.message)}</p><button class="secondary-button" type="button" data-action="reload-catalog">Повторить запрос</button></div>`;
    }
    setConnection(false, 'Нет соединения с API');
    showToast('Не удалось получить события с сервера. Проверь, запущен ли backend.');
  } finally {
    state.catalogLoading = false;
    render();
  }
}

async function loadFavorites({ silent = false } = {}) {
  if (state.favoritesLoading) return;
  state.favoritesLoading = true;
  if (!silent && state.tab === 'favorites' && state.favoriteIds.length === 0) render();

  try {
    const results = await Promise.all(state.favoriteIds.map(async (id) => {
      try {
        return await apiGet(`/events/${encodeURIComponent(id)}?include=venue,artist`);
      } catch (error) {
        if (/404|not found/i.test(error.message)) return null;
        throw error;
      }
    }));
    state.favoriteEvents = results.filter(Boolean);
    const returnedIds = new Set(state.favoriteEvents.map((event) => event.id));
    const stale = state.favoriteIds.filter((id) => !returnedIds.has(id));
    if (stale.length) {
      state.favoriteIds = state.favoriteIds.filter((id) => returnedIds.has(id));
      saveFavorites();
      if (!silent) showToast('Некоторые удалённые события убраны из избранного.');
    }
    state.updatedAt = new Date();
    setConnection(true, 'Соединение с API активно');
  } catch (error) {
    console.error('Ошибка обновления избранного:', error);
    setConnection(false, 'Нет соединения с API');
    if (!silent) showToast('Не удалось обновить сведения о цене и билетах.');
  } finally {
    state.favoritesLoading = false;
    render();
  }
}

async function refreshAll({ silent = false } = {}) {
  if (state.refreshing) return;
  state.refreshing = true;
  setLoading(true);
  try {
    const jobs = [loadFavorites({ silent: true })];
    if (state.tab === 'catalog') jobs.push(loadCatalog());
    await Promise.all(jobs);
    if (!silent) showToast('Цены и доступность билетов обновлены.');
  } finally {
    state.refreshing = false;
    setLoading(false);
  }
}

function toggleFavorite(id) {
  if (!id) return;
  const exists = state.favoriteIds.includes(id);
  state.favoriteIds = exists
    ? state.favoriteIds.filter((favoriteId) => favoriteId !== id)
    : [...state.favoriteIds, id];
  saveFavorites();

  if (exists) {
    state.favoriteEvents = state.favoriteEvents.filter((event) => event.id !== id);
    showToast('Событие удалено из избранного.');
  } else {
    const event = state.catalogEvents.find((item) => item.id === id);
    if (event && !state.favoriteEvents.some((item) => item.id === id)) state.favoriteEvents.unshift(event);
    showToast('Событие добавлено в избранное.');
  }
  render();

  if (!exists) {
    apiGet(`/events/${encodeURIComponent(id)}?include=venue,artist`)
      .then((event) => {
        const index = state.favoriteEvents.findIndex((item) => item.id === id);
        if (index >= 0) state.favoriteEvents[index] = event;
        else if (state.favoriteIds.includes(id)) state.favoriteEvents.unshift(event);
        state.updatedAt = new Date();
        render();
      })
      .catch((error) => console.warn('Не удалось получить свежие данные добавленного события:', error));
  }
}

function switchTab(tab) {
  if (!['favorites', 'catalog'].includes(tab)) return;
  state.tab = tab;
  state.search = '';
  elements.search.value = '';
  if (tab === 'catalog' && state.catalogEvents.length === 0) loadCatalog();
  render();
}

let searchTimeout;
elements.search.addEventListener('input', () => {
  state.search = elements.search.value.trim();
  if (state.tab === 'catalog') {
    window.clearTimeout(searchTimeout);
    searchTimeout = window.setTimeout(() => loadCatalog(), 280);
  } else {
    render();
  }
});

document.addEventListener('click', (event) => {
  const tabButton = event.target.closest('[data-tab]');
  if (tabButton) {
    switchTab(tabButton.dataset.tab);
    return;
  }

  const actionButton = event.target.closest('[data-action]');
  if (!actionButton) return;
  const { action, id } = actionButton.dataset;
  if (action === 'toggle-favorite') toggleFavorite(id);
  if (action === 'open-catalog') switchTab('catalog');
  if (action === 'reload-catalog') loadCatalog();
});

elements.refresh.addEventListener('click', () => refreshAll());
elements.loadMore.addEventListener('click', () => loadCatalog({ append: true }));

document.addEventListener('keydown', (event) => {
  if (event.key === '/' && !['INPUT', 'TEXTAREA'].includes(document.activeElement.tagName)) {
    event.preventDefault();
    elements.search.focus();
  }
  if (event.key === 'Escape' && document.activeElement === elements.search) {
    elements.search.value = '';
    state.search = '';
    if (state.tab === 'catalog') loadCatalog();
    else render();
  }
});

function init() {
  elements.today.textContent = new Intl.DateTimeFormat('ru-RU', {
    timeZone: 'Europe/Moscow', weekday: 'long', day: 'numeric', month: 'long',
  }).format(new Date());
  render();
  loadFavorites();
  window.setInterval(() => {
    if (document.visibilityState === 'visible') refreshAll({ silent: true });
  }, AUTO_REFRESH_MS);
}

init();
