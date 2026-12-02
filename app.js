(() => {
  const STORAGE_FAV = 'danang_housing_fav_v1';
  const STORAGE_CMP = 'danang_housing_cmp_v1';
  const DEFAULT_MAX_PRICE = 800;
  const MIN_PRICE = 240;

  const state = {
    meta: null,
    listings: [],
    source: 'all',
    zone: 'all',
    type: 'all',
    freeCancelOnly: false,
    maxPrice: DEFAULT_MAX_PRICE,
    sort: 'curated',
    favoritesOnly: false,
    favorites: new Set(loadJson(STORAGE_FAV, [])),
    compare: loadJson(STORAGE_CMP, []),
    expanded: new Set(),
    activeId: null,
    mobileView: 'list',
    desktopMapVisible: true,
    lightbox: { open: false, listingId: null, index: 0 },
    hasAnimatedEntrance: false,
  };

  let map = null;
  let markersLayer = null;
  const markerMap = new Map();
  let homeMarker = null;
  let mapHasFitted = false;
  let toastTimer = null;

  // Helpers
  function loadJson(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch {
      return fallback;
    }
  }

  function saveJson(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch {
      // ignore storage quota errors
    }
  }

  function esc(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function showToast(msg) {
    const el = document.getElementById('toast');
    el.textContent = msg;
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      el.hidden = true;
    }, 2400);
  }

  function syncSliderFill(val) {
    const slider = document.getElementById('priceRange');
    if (!slider) return;
    const pct = Math.max(0, Math.min(100, ((val - MIN_PRICE) / (DEFAULT_MAX_PRICE - MIN_PRICE)) * 100));
    slider.style.setProperty('--pct', `${pct}%`);
  }

  function normRating(item) {
    if (item.rating == null) return -1;
    return item.rating_scale === 5 ? item.rating * 2 : item.rating;
  }

  function formatRating(item) {
    if (item.rating == null) return 'Прямой оффер';
    const scale = item.rating_scale === 5 ? '/5' : '/10';
    return `${item.rating}${scale} (${item.reviews_count})`;
  }

  function shortSource(src) {
    if (src === 'WhatsApp Agent') return 'WhatsApp';
    if (src === 'FB Marketplace') return 'FB';
    return src;
  }

  function ctaLabel(item) {
    if (item.source === 'Booking') return 'Открыть Booking';
    if (item.source === 'Airbnb') return 'Открыть Airbnb';
    if (item.source === 'FB Marketplace') return 'Открыть FB';
    if (item.url && item.url.includes('maps.app.goo.gl')) return 'Точка на карте';
    return 'Открыть';
  }

  function formatNight(val) {
    return Number.isInteger(val) ? `$${val}` : `$${val.toFixed(1)}`;
  }

  function parseContactLinks(contact) {
    if (!contact) return [];
    const links = [];
    const waMatch = contact.match(/\+84[\d\s\-]+/);
    if (waMatch) {
      const digits = waMatch[0].replace(/\D/g, '');
      links.push({ label: 'WhatsApp', href: `https://wa.me/${digits}` });
    }
    const tgMatch = contact.match(/@([A-Za-z0-9_]+)/);
    if (tgMatch) {
      links.push({ label: 'Telegram', href: `https://t.me/${tgMatch[1]}` });
    }
    return links;
  }

  function getFilteredListings() {
    const list = state.listings.filter((item) => {
      if (state.favoritesOnly && !state.favorites.has(item.id)) return false;
      if (state.source !== 'all' && item.source !== state.source) return false;
      if (state.zone !== 'all' && item.zone_tag !== state.zone) return false;
      if (state.type !== 'all' && item.type !== state.type) return false;
      if (state.freeCancelOnly && !item.free_cancel) return false;
      if (item.price_total_usd > state.maxPrice) return false;
      return true;
    });

    const sorted = [...list];
    switch (state.sort) {
      case 'curated':
        break;
      case 'work_desc':
        sorted.sort((a, b) => b.work_score - a.work_score || b.design_score - a.design_score || a.price_total_usd - b.price_total_usd);
        break;
      case 'price_asc':
        sorted.sort((a, b) => a.price_total_usd - b.price_total_usd);
        break;
      case 'price_desc':
        sorted.sort((a, b) => b.price_total_usd - a.price_total_usd);
        break;
      case 'design_desc':
        sorted.sort((a, b) => b.design_score - a.design_score || a.price_total_usd - b.price_total_usd);
        break;
      case 'value_desc':
        sorted.sort((a, b) => b.value_score - a.value_score || a.price_total_usd - b.price_total_usd);
        break;
      case 'area_desc':
        sorted.sort((a, b) => b.area_sqm - a.area_sqm || a.price_total_usd - b.price_total_usd);
        break;
      case 'beach_asc':
        sorted.sort((a, b) => a.walk_to_beach_min - b.walk_to_beach_min || a.price_total_usd - b.price_total_usd);
        break;
      case 'rating_desc':
        sorted.sort((a, b) => normRating(b) - normRating(a) || b.reviews_count - a.reviews_count);
        break;
    }
    return sorted;
  }

  function activeFilterCount() {
    let n = 0;
    if (state.type !== 'all') n++;
    if (state.freeCancelOnly) n++;
    if (state.maxPrice < DEFAULT_MAX_PRICE) n++;
    return n;
  }

  function hasAnyFilter() {
    return (
      state.source !== 'all' ||
      state.zone !== 'all' ||
      state.type !== 'all' ||
      state.freeCancelOnly ||
      state.maxPrice < DEFAULT_MAX_PRICE ||
      state.favoritesOnly
    );
  }

  // Rendering cards
  function renderCard(item, index, animate) {
    const isFav = state.favorites.has(item.id);
    const isCmp = state.compare.includes(item.id);
    const isExpanded = state.expanded.has(item.id);
    const isHighlighted = state.activeId === item.id;
    const areaText = `${item.area_exact ? '' : '~'}${item.area_sqm} м²`;
    const contactLinks = parseContactLinks(item.contact);
    const idxLabel = String(index + 1).padStart(2, '0');
    const staggerMs = animate && index < 6 ? index * 45 : 0;

    const slidesHtml = item.photos
      .map(
        (p, i) => `
        <div class="slider-slide" data-slide-idx="${i}">
          <img src="${esc(p)}" alt="${esc(item.title)} — фото ${i + 1}" loading="${index < 4 && i === 0 ? 'eager' : 'lazy'}" decoding="async" />
        </div>`
      )
      .join('');

    const dotsHtml = item.photos
      .map((_, i) => `<span class="slider-dot${i === 0 ? ' is-active' : ''}"></span>`)
      .join('');

    return `
      <article class="card${isHighlighted ? ' is-highlighted' : ''}${animate && index < 6 ? ' is-entering' : ''}" style="--stagger:${staggerMs}ms" data-id="${esc(item.id)}" id="card-${esc(item.id)}">
        <div class="card-media" data-slider-id="${esc(item.id)}">
          <div class="slider-track">${slidesHtml}</div>
          <button type="button" class="slider-arrow slider-prev" data-slide-dir="-1" aria-label="Предыдущее фото">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="15 18 9 12 15 6"/></svg>
          </button>
          <button type="button" class="slider-arrow slider-next" data-slide-dir="1" aria-label="Следующее фото">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 18 15 12 9 6"/></svg>
          </button>

          <div class="media-top-left">
            <span class="source-tag">${esc(shortSource(item.source))}</span>
            ${item.badge ? `<span class="badge-tag">${esc(item.badge)}</span>` : ''}
          </div>

          <div class="media-top-right">
            <button type="button" class="media-action${isFav ? ' is-fav' : ''}" data-action="fav" data-id="${esc(item.id)}" aria-label="${isFav ? 'Убрать из избранного' : 'В избранное'}" title="В избранное">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z"/></svg>
            </button>
            <button type="button" class="media-action${isCmp ? ' is-cmp' : ''}" data-action="cmp" data-id="${esc(item.id)}" aria-label="${isCmp ? 'Убрать из сравнения' : 'Добавить к сравнению'}" title="Сравнить">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="7" height="16" rx="1"/><rect x="14" y="4" width="7" height="16" rx="1"/></svg>
            </button>
          </div>

          <div class="media-bottom">
            <div class="slider-dots">${dotsHtml}</div>
            <span class="slider-counter mono">1/${item.photos.length}</span>
          </div>
        </div>

        <div class="card-body">
          <div class="card-head">
            <div class="card-title-wrap">
              <div class="card-index-row">
                <span class="card-index mono">${idxLabel}</span>
                <h2 class="card-title">${esc(item.title)}</h2>
              </div>
              <p class="card-loc">${esc(item.district)} · ${esc(item.zone_tag)}</p>
            </div>
            <div class="card-price">
              <div class="price-main mono">$${item.price_total_usd}</div>
              <div class="price-sub mono">${esc(item.price_vnd_approx)} · ${formatNight(item.price_per_night_usd)}/ночь</div>
            </div>
          </div>

          <div class="metrics-strip">
            <span class="metric-item"><strong class="mono">${esc(areaText)}</strong></span>
            <span class="metric-item"><strong>${esc(item.type)}</strong></span>
            <span class="metric-item" title="Пешком до пляжа">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M2 16c2-2 4-2 6 0s4 2 6 0 4-2 6 0"/><path d="M2 20c2-2 4-2 6 0s4 2 6 0 4-2 6 0"/><path d="M12 12V3"/><path d="m8 7 4-4 4 4"/></svg>
              <span class="mono">${item.walk_to_beach_min} мин</span> пляж
            </span>
            <span class="metric-item" title="На байке до Brio Ventura">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M3 10.5 12 3l9 7.5"/><path d="M5 10v10h14V10"/></svg>
              <span class="mono">${item.bike_to_brio_min} мин</span> Brio
            </span>
            <span class="metric-item">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>
              <span class="mono">${esc(formatRating(item))}</span>
            </span>
          </div>

          ${
            item.desk_note
              ? `<div class="desk-callout">
                  <div class="desk-callout-icon" aria-hidden="true">
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="12" rx="2"/><path d="M2 20h20"/><path d="M9 16v4"/><path d="M15 16v4"/></svg>
                  </div>
                  <div class="desk-callout-body">
                    <span class="desk-callout-label">Рабочее место</span>
                    <p class="desk-callout-text">${esc(item.desk_note)}</p>
                  </div>
                </div>`
              : ''
          }

          <div class="scores-grid">
            ${renderScoreCell('Дизайн', item.design_score, false)}
            ${renderScoreCell('Цена / кач.', item.value_score, false)}
            ${renderScoreCell('Работа', item.work_score, true)}
          </div>

          <div class="card-notes">
            <div class="price-note-row">
              ${item.free_cancel ? '<span class="cancel-dot" title="Бесплатная отмена"></span>' : ''}
              <span>${esc(item.price_note)}</span>
            </div>
            <p class="verdict">${esc(item.verdict)}</p>
          </div>

          <div class="card-details"${isExpanded ? '' : ' hidden'}>
            <div class="amenities-row">
              ${item.amenities.map((a) => `<span class="amenity-chip">${esc(a)}</span>`).join('')}
            </div>

            <div class="pros-cons">
              ${
                item.pros?.length
                  ? `<ul class="pc-list pc-pros">${item.pros.map((p) => `<li>${esc(p)}</li>`).join('')}</ul>`
                  : ''
              }
              ${
                item.cons?.length
                  ? `<ul class="pc-list pc-cons">${item.cons.map((c) => `<li>${esc(c)}</li>`).join('')}</ul>`
                  : ''
              }
            </div>

            ${
              item.contact
                ? `<div class="contact-box">
                    <span class="contact-text mono">${esc(item.contact)}</span>
                    <div class="contact-actions">
                      ${contactLinks
                        .map(
                          (l) =>
                            `<a class="btn-glass-sm" href="${esc(l.href)}" target="_blank" rel="noopener">${esc(l.label)}</a>`
                        )
                        .join('')}
                      <button type="button" class="btn-glass-sm" data-copy="${esc(item.contact)}">Копировать</button>
                    </div>
                  </div>`
                : ''
            }
          </div>

          <div class="card-footer">
            <button type="button" class="btn-glass-sm" data-action="locate" data-id="${esc(item.id)}">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z"/><circle cx="12" cy="10" r="3"/></svg>
              <span>На карте</span>
            </button>
            <button type="button" class="btn-glass-sm" data-action="expand" data-id="${esc(item.id)}" aria-expanded="${isExpanded}">
              <span>${isExpanded ? 'Свернуть' : 'Детали'}</span>
            </button>
            ${
              item.url
                ? `<a class="btn-primary" href="${esc(item.url)}" target="_blank" rel="noopener">
                    <span>${esc(ctaLabel(item))}</span>
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><line x1="7" y1="17" x2="17" y2="7"/><polyline points="7 7 17 7 17 17"/></svg>
                  </a>`
                : ''
            }
          </div>
        </div>
      </article>
    `;
  }

  function renderScoreCell(label, score, isAccent) {
    const pct = Math.max(0, Math.min(100, Math.round(score * 10)));
    return `
      <div class="score-cell${isAccent ? ' is-accent' : ''}">
        <div class="score-head">
          <span>${esc(label)}</span>
          <span class="score-val mono">${score.toFixed(1)}</span>
        </div>
        <div class="score-bar"><div class="score-fill" style="width:${pct}%"></div></div>
      </div>
    `;
  }

  function renderAll() {
    const filtered = getFilteredListings();
    const grid = document.getElementById('catalogGrid');
    const empty = document.getElementById('emptyState');

    document.getElementById('resultsCount').textContent = `${filtered.length} из ${state.listings.length}`;
    document.getElementById('resetFiltersBtn').hidden = !hasAnyFilter();
    document.getElementById('favCount').textContent = String(state.favorites.size);
    document.getElementById('favFilterBtn').setAttribute('aria-pressed', String(state.favoritesOnly));

    const secCount = activeFilterCount();
    const badge = document.getElementById('activeFilterCount');
    badge.textContent = String(secCount);
    badge.hidden = secCount === 0;

    const animate = !state.hasAnimatedEntrance;
    state.hasAnimatedEntrance = true;

    if (filtered.length === 0) {
      grid.innerHTML = '';
      empty.hidden = false;
    } else {
      empty.hidden = true;
      grid.innerHTML = filtered.map((item, idx) => renderCard(item, idx, animate)).join('');
      bindCardSliders();
    }

    syncMapMarkers(filtered);
    renderCompareDock();
  }

  // Sliders
  function bindCardSliders() {
    document.querySelectorAll('.card-media').forEach((media) => {
      const id = media.dataset.sliderId;
      const track = media.querySelector('.slider-track');
      const dots = media.querySelectorAll('.slider-dot');
      const counter = media.querySelector('.slider-counter');
      const total = dots.length;
      let raf = null;

      const updateIndicator = () => {
        const w = track.clientWidth || 1;
        const idx = Math.max(0, Math.min(total - 1, Math.round(track.scrollLeft / w)));
        dots.forEach((d, i) => d.classList.toggle('is-active', i === idx));
        counter.textContent = `${idx + 1}/${total}`;
      };

      track.addEventListener(
        'scroll',
        () => {
          if (raf) return;
          raf = requestAnimationFrame(() => {
            raf = null;
            updateIndicator();
          });
        },
        { passive: true }
      );

      media.querySelectorAll('.slider-arrow').forEach((btn) => {
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          const dir = Number(btn.dataset.slideDir);
          const w = track.clientWidth || 1;
          const cur = Math.round(track.scrollLeft / w);
          const next = (cur + dir + total) % total;
          track.scrollTo({ left: next * w, behavior: 'smooth' });
        });
      });

      let downX = 0;
      let downY = 0;
      track.addEventListener('pointerdown', (e) => {
        downX = e.clientX;
        downY = e.clientY;
      });

      track.addEventListener('click', (e) => {
        if (Math.hypot(e.clientX - downX, e.clientY - downY) > 10) return;
        const slide = e.target.closest('.slider-slide');
        if (!slide) return;
        const idx = Number(slide.dataset.slideIdx) || 0;
        openLightbox(id, idx);
      });
    });
  }

  // Map — OSM tiles styled into Apple Maps dark mode via CSS
  function initMap() {
    const home = state.meta.anchor_home;
    map = L.map('map', {
      center: [home.lat - 0.006, home.lng + 0.002],
      zoom: 14,
      zoomControl: false,
    });

    L.control.zoom({ position: 'bottomright' }).addTo(map);

    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap',
      maxZoom: 19,
    }).addTo(map);

    const homeIcon = L.divIcon({
      className: '',
      html: `<div class="home-pin">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 10.5 12 3l9 7.5"/><path d="M5 10v10h14V10"/></svg>
        <span>Brio</span>
      </div>`,
      iconSize: [72, 28],
      iconAnchor: [36, 14],
    });

    homeMarker = L.marker([home.lat, home.lng], { icon: homeIcon, zIndexOffset: 900 })
      .addTo(map)
      .bindPopup(
        `<div class="map-popup">
          <div class="map-popup-body">
            <p class="map-popup-title">${esc(home.name)}</p>
            <p class="map-popup-meta">${esc(home.address)}</p>
          </div>
        </div>`
      );

    markersLayer = L.layerGroup().addTo(map);

    map.on('click', () => {
      document.getElementById('mapPreviewCard').hidden = true;
    });
  }

  function makePriceIcon(item) {
    const isActive = state.activeId === item.id;
    const isFav = state.favorites.has(item.id);
    return L.divIcon({
      className: '',
      html: `<div class="price-pin${isActive ? ' is-active' : ''}">$${item.price_total_usd}${isFav ? '<span class="pin-fav-dot"></span>' : ''}</div>`,
      iconSize: [56, 28],
      iconAnchor: [28, 14],
    });
  }

  function syncMapMarkers(filtered) {
    if (!map || !markersLayer) return;
    markersLayer.clearLayers();
    markerMap.clear();

    filtered.forEach((item) => {
      const m = L.marker([item.lat, item.lng], {
        icon: makePriceIcon(item),
        zIndexOffset: state.activeId === item.id ? 1000 : 100,
      });

      const popupHtml = `
        <div class="map-popup">
          <img src="${esc(item.photos[0])}" alt="${esc(item.title)}" />
          <div class="map-popup-body">
            <p class="map-popup-title">${esc(item.title)}</p>
            <p class="map-popup-meta mono">$${item.price_total_usd} · ${item.area_exact ? '' : '~'}${item.area_sqm} м² · ${item.walk_to_beach_min} мин пляж</p>
            <div class="map-popup-actions">
              <button type="button" class="map-popup-btn" data-popup-scroll="${esc(item.id)}">К карточке</button>
              <a class="map-popup-btn primary" href="${esc(item.url)}" target="_blank" rel="noopener">Открыть</a>
            </div>
          </div>
        </div>
      `;

      m.bindPopup(popupHtml, { closeButton: false, maxWidth: 248, offset: [0, -8] });

      m.on('popupopen', () => {
        if (window.matchMedia('(max-width: 1024px)').matches) {
          m.closePopup();
        }
      });

      m.on('click', () => {
        selectListing(item.id, { fromMap: true });
      });

      m.addTo(markersLayer);
      markerMap.set(item.id, m);
    });

    if (!mapHasFitted && filtered.length > 0) {
      fitMapToVisible(filtered);
      mapHasFitted = true;
    }
  }

  function fitMapToVisible(filtered = getFilteredListings()) {
    if (!map) return;
    const pts = filtered.map((x) => [x.lat, x.lng]);
    if (state.meta?.anchor_home) {
      pts.push([state.meta.anchor_home.lat, state.meta.anchor_home.lng]);
    }
    if (pts.length > 0) {
      map.fitBounds(pts, { padding: [48, 48], maxZoom: 15 });
    }
  }

  function selectListing(id, { fromMap = false, fromCard = false } = {}) {
    state.activeId = id;
    const item = state.listings.find((x) => x.id === id);
    if (!item) return;

    markerMap.forEach((marker, mId) => {
      const mItem = state.listings.find((x) => x.id === mId);
      if (!mItem) return;
      marker.setIcon(makePriceIcon(mItem));
      marker.setZIndexOffset(mId === id ? 1000 : 100);
    });

    document.querySelectorAll('.card.is-highlighted').forEach((c) => c.classList.remove('is-highlighted'));
    const cardEl = document.getElementById(`card-${id}`);
    if (cardEl) cardEl.classList.add('is-highlighted');

    const isMobileLayout = window.matchMedia('(max-width: 1024px)').matches;

    if (fromMap) {
      if (isMobileLayout && state.mobileView === 'map') {
        renderMapPreview(item);
      } else if (cardEl) {
        cardEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
    }

    if (fromCard) {
      if (isMobileLayout) {
        setMobileView('map');
        setTimeout(() => {
          const marker = markerMap.get(id);
          if (marker) {
            map.setView([item.lat, item.lng], 15, { animate: true });
            renderMapPreview(item);
          }
        }, 80);
      } else {
        if (!state.desktopMapVisible) {
          setDesktopMapVisible(true);
        }
        const marker = markerMap.get(id);
        if (marker) {
          map.setView([item.lat, item.lng], Math.max(map.getZoom(), 15), { animate: true });
          marker.openPopup();
        }
      }
    }
  }

  function renderMapPreview(item) {
    const el = document.getElementById('mapPreviewCard');
    el.innerHTML = `
      <img src="${esc(item.photos[0])}" alt="${esc(item.title)}" data-preview-photo="${esc(item.id)}" />
      <div class="map-preview-info">
        <div class="map-preview-title">${esc(item.title)}</div>
        <div class="map-preview-sub mono">$${item.price_total_usd} · ${item.area_exact ? '' : '~'}${item.area_sqm} м² · ${item.walk_to_beach_min} мин пляж</div>
        <div class="map-preview-btns">
          <button type="button" class="btn-glass-sm" data-preview-card="${esc(item.id)}">К карточке</button>
          <a class="btn-primary" style="height:32px;padding:0 12px" href="${esc(item.url)}" target="_blank" rel="noopener">Открыть</a>
        </div>
      </div>
    `;
    el.hidden = false;
  }

  // Lightbox
  function openLightbox(listingId, index = 0) {
    const item = state.listings.find((x) => x.id === listingId);
    if (!item) return;
    state.lightbox = { open: true, listingId, index };
    renderLightbox();
    document.getElementById('lightbox').hidden = false;
    document.body.style.overflow = 'hidden';
  }

  function closeLightbox() {
    state.lightbox.open = false;
    document.getElementById('lightbox').hidden = true;
    if (document.getElementById('compareModal').hidden) {
      document.body.style.overflow = '';
    }
  }

  function stepLightbox(dir) {
    const item = state.listings.find((x) => x.id === state.lightbox.listingId);
    if (!item) return;
    const total = item.photos.length;
    state.lightbox.index = (state.lightbox.index + dir + total) % total;
    renderLightbox();
  }

  function renderLightbox() {
    const item = state.listings.find((x) => x.id === state.lightbox.listingId);
    if (!item) return;
    const idx = state.lightbox.index;
    document.getElementById('lbTitle').textContent = `${item.title} · $${item.price_total_usd}`;
    document.getElementById('lbCounter').textContent = `${idx + 1} / ${item.photos.length}`;
    const img = document.getElementById('lbImg');
    img.src = item.photos[idx];
    img.alt = `${item.title} — фото ${idx + 1}`;

    const thumbs = document.getElementById('lbThumbs');
    thumbs.innerHTML = item.photos
      .map(
        (p, i) => `
        <button type="button" class="lb-thumb${i === idx ? ' is-active' : ''}" data-lb-idx="${i}" aria-label="Фото ${i + 1}">
          <img src="${esc(p)}" alt="" />
        </button>`
      )
      .join('');
  }

  // Compare
  function toggleCompare(id) {
    const idx = state.compare.indexOf(id);
    if (idx >= 0) {
      state.compare.splice(idx, 1);
    } else {
      if (state.compare.length >= 4) {
        showToast('Для сравнения можно выбрать до 4 вариантов');
        return;
      }
      state.compare.push(id);
    }
    saveJson(STORAGE_CMP, state.compare);
    renderAll();
  }

  function renderCompareDock() {
    const dock = document.getElementById('compareDock');
    const items = state.compare
      .map((id) => state.listings.find((x) => x.id === id))
      .filter(Boolean);

    if (items.length === 0) {
      dock.hidden = true;
      return;
    }

    dock.hidden = false;
    document.getElementById('compareDockItems').innerHTML = items
      .map(
        (item) => `
        <span class="dock-pill">
          <img src="${esc(item.photos[0])}" alt="" />
          <span class="mono">$${item.price_total_usd}</span>
          <span>${esc(item.title.slice(0, 18))}${item.title.length > 18 ? '…' : ''}</span>
          <button type="button" class="dock-pill-remove" data-dock-remove="${esc(item.id)}" aria-label="Убрать">&times;</button>
        </span>`
      )
      .join('');

    const openBtn = document.getElementById('openCompareBtn');
    if (items.length < 2) {
      openBtn.disabled = true;
      openBtn.textContent = 'Выберите ещё 1';
    } else {
      openBtn.disabled = false;
      openBtn.textContent = `Сравнить (${items.length})`;
    }
  }

  function openCompareModal() {
    const items = state.compare
      .map((id) => state.listings.find((x) => x.id === id))
      .filter(Boolean);
    if (items.length < 2) return;

    const minPrice = Math.min(...items.map((x) => x.price_total_usd));
    const maxArea = Math.max(...items.map((x) => x.area_sqm));
    const minBeach = Math.min(...items.map((x) => x.walk_to_beach_min));
    const minBrio = Math.min(...items.map((x) => x.bike_to_brio_min));
    const maxRating = Math.max(...items.map((x) => normRating(x)));
    const maxDesign = Math.max(...items.map((x) => x.design_score));
    const maxValue = Math.max(...items.map((x) => x.value_score));
    const maxWork = Math.max(...items.map((x) => x.work_score));

    const rows = [
      {
        label: 'Рабочее место',
        rowClass: 'row-desk',
        cells: items.map((x) => ({
          html: esc(x.desk_note || '—'),
        })),
      },
      {
        label: 'Для работы',
        cells: items.map((x) => ({
          html: `<span class="mono">${x.work_score.toFixed(1)} / 10</span>`,
          best: x.work_score === maxWork,
        })),
      },
      {
        label: 'За 30 ночей (1 мес)',
        cells: items.map((x) => ({
          html: `<span class="mono" style="font-size:15px">$${x.price_total_usd}</span><br><span class="mono" style="font-size:12px;color:var(--ink-2)">${esc(x.price_vnd_approx)}</span>`,
          best: x.price_total_usd === minPrice,
        })),
      },
      {
        label: 'За ночь',
        cells: items.map((x) => ({
          html: `<span class="mono">${formatNight(x.price_per_night_usd)}</span>`,
          best: x.price_total_usd === minPrice,
        })),
      },
      {
        label: 'Источник',
        cells: items.map((x) => ({
          html: `${esc(x.source)}${x.badge ? `<br><span style="color:var(--ink-2);font-size:12px">${esc(x.badge)}</span>` : ''}`,
        })),
      },
      {
        label: 'Условия',
        cells: items.map((x) => ({ html: esc(x.price_note) })),
      },
      {
        label: 'Отмена',
        cells: items.map((x) => ({
          html: x.free_cancel ? 'Бесплатная' : 'По условиям площадки',
          best: x.free_cancel && items.some((y) => !y.free_cancel),
        })),
      },
      {
        label: 'Тип и площадь',
        cells: items.map((x) => ({
          html: `<span class="mono">${x.area_exact ? '' : '~'}${x.area_sqm} м²</span> · ${esc(x.type)}`,
          best: x.area_sqm === maxArea,
        })),
      },
      {
        label: 'Район и зона',
        cells: items.map((x) => ({
          html: `${esc(x.district)}<br><span style="color:var(--ink-2);font-size:12px">${esc(x.zone_tag)}</span>`,
        })),
      },
      {
        label: 'Пешком до пляжа',
        cells: items.map((x) => ({
          html: `<span class="mono">${x.walk_to_beach_min} мин</span>`,
          best: x.walk_to_beach_min === minBeach,
        })),
      },
      {
        label: 'На байке до Brio',
        cells: items.map((x) => ({
          html: `<span class="mono">${x.bike_to_brio_min} мин</span>`,
          best: x.bike_to_brio_min === minBrio,
        })),
      },
      {
        label: 'Рейтинг',
        cells: items.map((x) => ({
          html: `<span class="mono">${esc(formatRating(x))}</span>`,
          best: maxRating > 0 && normRating(x) === maxRating,
        })),
      },
      {
        label: 'Дизайн',
        cells: items.map((x) => ({
          html: `<span class="mono">${x.design_score.toFixed(1)} / 10</span>`,
          best: x.design_score === maxDesign,
        })),
      },
      {
        label: 'Цена / качество',
        cells: items.map((x) => ({
          html: `<span class="mono">${x.value_score.toFixed(1)} / 10</span>`,
          best: x.value_score === maxValue,
        })),
      },
      {
        label: 'Плюсы',
        cells: items.map((x) => ({
          html: `<ul class="pc-list pc-pros">${x.pros.map((p) => `<li>${esc(p)}</li>`).join('')}</ul>`,
        })),
      },
      {
        label: 'Минусы',
        cells: items.map((x) => ({
          html: `<ul class="pc-list pc-cons">${x.cons.map((c) => `<li>${esc(c)}</li>`).join('')}</ul>`,
        })),
      },
      {
        label: 'Вердикт',
        cells: items.map((x) => ({ html: esc(x.verdict) })),
      },
      {
        label: 'Ссылка / контакт',
        cells: items.map((x) => ({
          html: `${x.url ? `<a class="btn-primary" style="height:32px;padding:0 12px" href="${esc(x.url)}" target="_blank" rel="noopener">${esc(ctaLabel(x))}</a>` : ''}${x.contact ? `<div class="mono" style="margin-top:8px;font-size:11px;color:var(--ink-2)">${esc(x.contact)}</div>` : ''}`,
        })),
      },
    ];

    const thead = `
      <thead>
        <tr>
          <th class="row-label">Параметр</th>
          ${items
            .map(
              (x) => `
            <th>
              <div class="cmp-head-card">
                <img src="${esc(x.photos[0])}" alt="${esc(x.title)}" data-cmp-photo="${esc(x.id)}" />
                <div class="cmp-head-top">
                  <span class="cmp-head-title">${esc(x.title)}</span>
                  <button type="button" class="link-btn" data-cmp-remove="${esc(x.id)}">Убрать</button>
                </div>
              </div>
            </th>`
            )
            .join('')}
        </tr>
      </thead>
    `;

    const tbody = `
      <tbody>
        ${rows
          .map(
            (r) => `
          <tr${r.rowClass ? ` class="${r.rowClass}"` : ''}>
            <th class="row-label">${esc(r.label)}</th>
            ${r.cells.map((c) => `<td class="${c.best ? 'cmp-best' : ''}">${c.html}</td>`).join('')}
          </tr>`
          )
          .join('')}
      </tbody>
    `;

    document.getElementById('compareTableWrap').innerHTML = `<table class="compare-table">${thead}${tbody}</table>`;
    document.getElementById('compareModal').hidden = false;
    document.body.style.overflow = 'hidden';
  }

  function closeCompareModal() {
    document.getElementById('compareModal').hidden = true;
    document.body.style.overflow = '';
  }

  // View toggles
  function setMobileView(view) {
    state.mobileView = view;
    document.getElementById('workspace').dataset.mobileView = view;
    document.querySelectorAll('.view-btn').forEach((b) => {
      const active = b.dataset.view === view;
      b.classList.toggle('is-active', active);
      b.setAttribute('aria-selected', String(active));
    });
    if (view === 'map' && map) {
      setTimeout(() => {
        map.invalidateSize();
        fitMapToVisible();
      }, 60);
    }
  }

  function setDesktopMapVisible(visible) {
    state.desktopMapVisible = visible;
    const ws = document.getElementById('workspace');
    ws.classList.toggle('is-map-hidden', !visible);
    const btn = document.getElementById('toggleMapDesktop');
    btn.setAttribute('aria-pressed', String(visible));
    btn.querySelector('span').textContent = visible ? 'Скрыть карту' : 'Показать карту';
    if (visible && map) {
      setTimeout(() => map.invalidateSize(), 60);
    }
  }

  function resetFilters() {
    state.source = 'all';
    state.zone = 'all';
    state.type = 'all';
    state.freeCancelOnly = false;
    state.maxPrice = DEFAULT_MAX_PRICE;
    state.favoritesOnly = false;

    document.querySelectorAll('#sourceFilters .chip').forEach((c) => c.classList.toggle('is-active', c.dataset.source === 'all'));
    document.querySelectorAll('#zoneFilters .chip').forEach((c) => c.classList.toggle('is-active', c.dataset.zone === 'all'));
    document.querySelectorAll('#typeFilters .chip').forEach((c) => c.classList.toggle('is-active', c.dataset.type === 'all'));
    document.getElementById('freeCancelOnly').checked = false;
    document.getElementById('priceRange').value = String(DEFAULT_MAX_PRICE);
    document.getElementById('priceMaxLabel').textContent = `$${DEFAULT_MAX_PRICE}`;
    syncSliderFill(DEFAULT_MAX_PRICE);

    renderAll();
  }

  // Event wiring
  function bindEvents() {
    document.getElementById('sourceFilters').addEventListener('click', (e) => {
      const btn = e.target.closest('.chip');
      if (!btn) return;
      state.source = btn.dataset.source;
      document.querySelectorAll('#sourceFilters .chip').forEach((c) => c.classList.toggle('is-active', c === btn));
      renderAll();
    });

    document.getElementById('zoneFilters').addEventListener('click', (e) => {
      const btn = e.target.closest('.chip');
      if (!btn) return;
      state.zone = btn.dataset.zone;
      document.querySelectorAll('#zoneFilters .chip').forEach((c) => c.classList.toggle('is-active', c === btn));
      renderAll();
    });

    document.getElementById('typeFilters').addEventListener('click', (e) => {
      const btn = e.target.closest('.chip');
      if (!btn) return;
      state.type = btn.dataset.type;
      document.querySelectorAll('#typeFilters .chip').forEach((c) => c.classList.toggle('is-active', c === btn));
      renderAll();
    });

    document.getElementById('sortSelect').addEventListener('change', (e) => {
      state.sort = e.target.value;
      renderAll();
    });

    document.getElementById('freeCancelOnly').addEventListener('change', (e) => {
      state.freeCancelOnly = e.target.checked;
      renderAll();
    });

    document.getElementById('priceRange').addEventListener('input', (e) => {
      state.maxPrice = Number(e.target.value);
      document.getElementById('priceMaxLabel').textContent = `$${state.maxPrice}`;
      syncSliderFill(state.maxPrice);
      renderAll();
    });

    document.getElementById('favFilterBtn').addEventListener('click', () => {
      state.favoritesOnly = !state.favoritesOnly;
      renderAll();
    });

    document.getElementById('resetFiltersBtn').addEventListener('click', resetFilters);
    document.getElementById('emptyResetBtn').addEventListener('click', resetFilters);

    document.getElementById('moreFiltersBtn').addEventListener('click', (e) => {
      const panel = document.getElementById('secondaryFilters');
      const open = panel.classList.toggle('is-open');
      e.currentTarget.setAttribute('aria-expanded', String(open));
    });

    document.querySelectorAll('.view-btn').forEach((btn) => {
      btn.addEventListener('click', () => setMobileView(btn.dataset.view));
    });

    document.getElementById('toggleMapDesktop').addEventListener('click', () => {
      setDesktopMapVisible(!state.desktopMapVisible);
    });

    document.getElementById('fitMapBtn').addEventListener('click', () => fitMapToVisible());

    // Delegated card actions
    document.getElementById('catalogGrid').addEventListener('click', (e) => {
      const copyBtn = e.target.closest('[data-copy]');
      if (copyBtn) {
        navigator.clipboard?.writeText(copyBtn.dataset.copy).then(() => showToast('Контакт скопирован'));
        return;
      }

      const btn = e.target.closest('[data-action]');
      if (!btn) return;
      const { action, id } = btn.dataset;

      if (action === 'fav') {
        if (state.favorites.has(id)) state.favorites.delete(id);
        else state.favorites.add(id);
        saveJson(STORAGE_FAV, [...state.favorites]);
        renderAll();
      } else if (action === 'cmp') {
        toggleCompare(id);
      } else if (action === 'expand') {
        if (state.expanded.has(id)) state.expanded.delete(id);
        else state.expanded.add(id);
        const card = document.getElementById(`card-${id}`);
        if (card) {
          const details = card.querySelector('.card-details');
          const open = state.expanded.has(id);
          details.hidden = !open;
          btn.setAttribute('aria-expanded', String(open));
          btn.querySelector('span').textContent = open ? 'Свернуть' : 'Детали';
        }
      } else if (action === 'locate') {
        selectListing(id, { fromCard: true });
      }
    });

    // Map popup & mobile preview delegation
    document.getElementById('map').addEventListener('click', (e) => {
      const scrollBtn = e.target.closest('[data-popup-scroll]');
      if (scrollBtn) {
        const id = scrollBtn.dataset.popupScroll;
        const card = document.getElementById(`card-${id}`);
        if (card) card.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
    });

    document.getElementById('mapPreviewCard').addEventListener('click', (e) => {
      const toCard = e.target.closest('[data-preview-card]');
      if (toCard) {
        const id = toCard.dataset.previewCard;
        state.expanded.add(id);
        setMobileView('list');
        renderAll();
        setTimeout(() => {
          const el = document.getElementById(`card-${id}`);
          if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }, 60);
        return;
      }
      const photo = e.target.closest('[data-preview-photo]');
      if (photo) {
        openLightbox(photo.dataset.previewPhoto, 0);
      }
    });

    // Compare dock
    document.getElementById('compareDockItems').addEventListener('click', (e) => {
      const rem = e.target.closest('[data-dock-remove]');
      if (rem) toggleCompare(rem.dataset.dockRemove);
    });

    document.getElementById('clearCompareBtn').addEventListener('click', () => {
      state.compare = [];
      saveJson(STORAGE_CMP, state.compare);
      renderAll();
    });

    document.getElementById('openCompareBtn').addEventListener('click', openCompareModal);

    // Compare modal
    document.getElementById('closeCompareModal').addEventListener('click', closeCompareModal);
    document.getElementById('compareModal').addEventListener('click', (e) => {
      if (e.target.id === 'compareModal') {
        closeCompareModal();
        return;
      }
      const rem = e.target.closest('[data-cmp-remove]');
      if (rem) {
        toggleCompare(rem.dataset.cmpRemove);
        if (state.compare.length < 2) closeCompareModal();
        else openCompareModal();
        return;
      }
      const photo = e.target.closest('[data-cmp-photo]');
      if (photo) {
        openLightbox(photo.dataset.cmpPhoto, 0);
      }
    });

    // Lightbox events
    document.getElementById('lbClose').addEventListener('click', closeLightbox);
    document.getElementById('lbPrev').addEventListener('click', () => stepLightbox(-1));
    document.getElementById('lbNext').addEventListener('click', () => stepLightbox(1));
    document.getElementById('lbThumbs').addEventListener('click', (e) => {
      const btn = e.target.closest('.lb-thumb');
      if (!btn) return;
      state.lightbox.index = Number(btn.dataset.lbIdx);
      renderLightbox();
    });

    const lbStage = document.getElementById('lbStage');
    lbStage.addEventListener('click', (e) => {
      if (e.target === lbStage) closeLightbox();
    });

    let touchStartX = 0;
    lbStage.addEventListener(
      'touchstart',
      (e) => {
        touchStartX = e.changedTouches[0].clientX;
      },
      { passive: true }
    );
    lbStage.addEventListener(
      'touchend',
      (e) => {
        const dx = e.changedTouches[0].clientX - touchStartX;
        if (Math.abs(dx) > 40) stepLightbox(dx < 0 ? 1 : -1);
      },
      { passive: true }
    );

    document.addEventListener('keydown', (e) => {
      if (state.lightbox.open) {
        if (e.key === 'Escape') closeLightbox();
        else if (e.key === 'ArrowLeft') stepLightbox(-1);
        else if (e.key === 'ArrowRight') stepLightbox(1);
      } else if (!document.getElementById('compareModal').hidden && e.key === 'Escape') {
        closeCompareModal();
      }
    });
  }

  async function boot() {
    try {
      syncSliderFill(DEFAULT_MAX_PRICE);
      const res = await fetch('./data.json?v=6', { cache: 'no-store' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      state.meta = data.meta;
      state.listings = data.listings;

      const validIds = new Set(state.listings.map((x) => x.id));
      state.favorites = new Set([...state.favorites].filter((id) => validIds.has(id)));
      state.compare = state.compare.filter((id) => validIds.has(id)).slice(0, 4);

      initMap();
      bindEvents();
      renderAll();
    } catch (err) {
      document.getElementById('catalogGrid').innerHTML =
        `<div class="empty-state"><p class="empty-title">Не удалось загрузить данные</p><p class="empty-sub">${esc(err.message)}</p></div>`;
    }
  }

  boot();
})();
