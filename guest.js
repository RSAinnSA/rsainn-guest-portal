'use strict';

const main = document.getElementById('main');
const nav = document.getElementById('nav');

const owner = location.pathname.endsWith('/preview.html');
const token = new URLSearchParams(location.hash.slice(1)).get('g');

let portal;
let tab = 'home';
let busy = false;
let confirming = false;
let arrivalStarted = false;
let confirmationDialog = null;
let rawSnapshot = '';
let galleryOpen = false;
let activeApplianceId = null;
const mediaCache = new Map();
let mediaGeneration = 0;


const arrivalKeys = [
    'key-collection',
    'directions',
    'check-in'
];

const el = (tag, text, cls) => {
    const n = document.createElement(tag);
    if (text != null) n.textContent = text;
    if (cls) n.className = cls;
    return n;
};

function link(label, url) {
    try {
        const u = new URL(url);

        if (!['https:', 'http:', 'tel:', 'mailto:'].includes(u.protocol)) {
            return null;
        }

        const a = el('a', label, 'action');
        a.href = u.href;
        a.rel = 'noopener noreferrer';

        if (u.protocol.startsWith('http')) {
            a.target = '_blank';
        }

        return a;
    } catch {
        return null;
    }
}

function addLink(root, label, url) {
    const a = link(label, url);
    if (a) root.append(a);
}

function image(root, url, alt) {
    if (!url) return;
    if (url.startsWith('private:')) {
        const i = el('img');
        i.dataset.mediaPath = url.slice(8);
        i.alt = alt || '';
        i.loading = 'lazy';
        i.referrerPolicy = 'no-referrer';
        i.hidden = true;
        root.append(i);
        return;
    }
    try {
        const u = new URL(url, location.href);
        if (u.protocol !== 'https:' && u.origin !== location.origin) return;
        const i = el('img');
        i.src = u.href;
        i.alt = alt || '';
        i.loading = 'lazy';
        i.referrerPolicy = 'no-referrer';
        root.append(i);
    } catch {}
}

function bindMedia(root, scope, key, photoAnchor = null) {
    let running = false;
    let complete = false;
    const hydrate = async () => {
        if (running || complete || !root.isConnected || !portal) return;
        running = true;
        const generation = mediaGeneration;
        const data = portal;
        try {
            const result = await resolveMedia(data, scope, key);
            if (!root.isConnected || generation !== mediaGeneration || !portal || isExpired(portal)) return;
            for (const img of root.querySelectorAll('img[data-media-path]')) {
                const url = result.urls[img.dataset.mediaPath];
                if (url) {
                    img.addEventListener('error', async () => {
                        if (!img.isConnected || !portal || isExpired(portal)) return;
                        try {
                            mediaCache.delete(scope + ':' + (key || ''));
                            const fresh = await resolveMedia(portal, scope, key);
                            if (img.isConnected && generation === mediaGeneration && fresh.urls[img.dataset.mediaPath]) img.src = fresh.urls[img.dataset.mediaPath];
                        } catch {}
                    }, {once:true});
                    img.src = url; img.hidden = false;
                }
            }
            if (photoAnchor) {
                for (const r of result.extra || []) {
                    const url = result.urls[r.storage_path];
                    if (!url) continue;
                    const figure = el('div');
                    image(figure, url, r.caption);
                    const photo = figure.querySelector('img');
                    if (photo) photo.loading = 'eager';
                    if (r.caption) figure.append(el('p', r.caption));
                    photoAnchor.append(figure);
                }
            }
            complete = true;
        } catch (e) {
            console.warn('Selected media unavailable', e);
            if (root.isConnected && generation === mediaGeneration) {
                const retry = styledButton('Retry photographs', () => { retry.remove(); hydrate(); }, true);
                root.append(retry);
            }
        } finally { running = false; }
    };
    if (root.tagName === 'DETAILS') {
        root.addEventListener('toggle', () => { if (root.open) hydrate(); });
    } else {
        queueMicrotask(hydrate);
    }
}

function greeting() {
    const hour = Number(new Intl.DateTimeFormat('en-GB', {timeZone:'Africa/Johannesburg',hour:'2-digit',hourCycle:'h23'}).format(new Date()));
    return (hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening') + ', ' + (portal.guest.first_name || 'guest');
}
/* =========================================
   HERO WEATHER \u2014 independent of portal rendering
   ========================================= */
let weatherState = null;
let weatherPending = null;
let weatherRetryAt = 0;
let weatherEpoch = 0;

function clearWeather() {
    weatherEpoch++;
    weatherState = null;
    weatherPending = null;
    weatherRetryAt = 0;
}

function paintWeatherDetails() {
    const root = main.querySelector('.weather-details');
    if (!root) return;
    const state = weatherState;
    const w = state?.weather;
    const age = Date.now() - Date.parse(state?.fetched_at);
    const valid = portal && !isExpired(portal) && state?.slug === portal.property.slug && Number.isFinite(w?.current?.temperature) && age <= 3600000;
    const key = valid ? state.fetched_at + ':' + (Date.now() >= Date.parse(state.expires_at)) : 'unavailable';
    if (root.dataset.weatherKey === key) return;
    root.dataset.weatherKey = key;
    root.replaceChildren();
    if (!valid) {
        root.append(el('p', 'Current weather is temporarily unavailable. Please try again shortly.'));
        return;
    }
    const c = w.current;
    const fmt = (n, suffix = '') => Number.isFinite(n) ? Math.round(n) + suffix : 'Unavailable';
    const temp = n => fmt(n, '\u00b0C');
    const icon = (url, alt) => {
        const img = el('img'); img.alt = alt || 'Weather'; img.referrerPolicy = 'no-referrer';
        try { const u = new URL(url); if (u.protocol === 'https:' && u.hostname === 'cdn.weatherapi.com') img.src = u.href; } catch {}
        return img;
    };
    const metric = (label, value) => { const item = el('div'); item.append(el('small', label), el('strong', value)); return item; };
    const date = new Intl.DateTimeFormat('en-CA', {timeZone:'Africa/Johannesburg',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date());
    const part = t => date.find(p => p.type === t)?.value;
    const today = `${part('year')}-${part('month')}-${part('day')}`;
    const days = (w.forecast || []).filter(d => d.date >= today).slice(0,3);
    const day = days.find(d => d.date === today);
    root.append(el('h2', 'Weather in ' + (w.location?.name || portal.property.name)));
    const card = el('div', null, 'weather-current');
    card.append(el('small', 'CURRENT CONDITIONS'));
    const top = el('div', null, 'weather-current-top');
    const words = el('div'); words.append(el('strong', temp(c.temperature), 'weather-temperature'), el('div', c.condition || 'Weather'), el('small', 'Feels like ' + temp(c.feels_like)));
    top.append(words, icon(c.icon,c.condition)); card.append(top);
    const metrics = el('div', null, 'weather-metrics');
    metrics.append(metric('Wind', fmt(c.wind_speed,' km/h') + ' ' + (c.wind_direction || '')), metric('Humidity',fmt(c.humidity,'%')),metric('Rain chance today',fmt(day?.rain_chance,'%')),metric('Current UV index',fmt(c.uv_index)));
    card.append(metrics); root.append(card,el('h3','3-day forecast'));
    for (const d of days) {
        const row = el('div',null,'weather-day'); const label = el('div');
        label.append(el('strong',d.date === today ? 'Today' : new Intl.DateTimeFormat('en-GB',{weekday:'long',day:'numeric',month:'short',timeZone:'UTC'}).format(new Date(d.date+'T12:00:00Z'))),el('small',d.condition || 'Weather'));
        const values = el('div',null,'weather-day-values'); values.append(el('strong',temp(d.max_temperature)+' / '+temp(d.min_temperature)),el('small',fmt(d.rain_chance,'%')+' rain'));
        row.append(label,icon(d.icon,d.condition),values); root.append(row);
    }
    if (!days.length) root.append(el('p','Forecast temporarily unavailable.'));
    if (day) {
        root.append(el('h3','Plan your day')); const sun = el('div',null,'weather-sun'); sun.append(metric('Sunrise',day.sunrise || 'Unavailable'),metric('Sunset',day.sunset || 'Unavailable')); root.append(sun);
        if (day.uv_index >= 3) root.append(el('p','Forecast UV index: '+fmt(day.uv_index)+'. Use sunscreen, protective clothing and shade.','weather-advice'));
    }
    root.append(el('small','Data retrieved: '+new Intl.DateTimeFormat('en-GB',{timeZone:'Africa/Johannesburg',dateStyle:'medium',timeStyle:'short'}).format(new Date(state.fetched_at))+' SAST'+(state.stale || Date.now() >= Date.parse(state.expires_at) ? ' (cached)' : ''),'weather-note'),el('small','Forecasts may change. Check local warnings and lifeguard advice before swimming or outdoor activities.','weather-note'));
    const credit = el('a','Weather data by WeatherAPI.com','weather-detail-credit'); credit.href='https://www.weatherapi.com/'; credit.target='_blank'; credit.rel='noopener noreferrer'; root.append(credit);
}

function paintWeather() {
    paintWeatherDetails();
    const pill = main.querySelector('.hero-weather');
    if (!pill) return;
    const credit = main.querySelector('.page-weather-credit');
    const state = weatherState;
    const w = state?.weather;
    if (!portal || isExpired(portal) || state?.slug !== portal.property.slug ||
        !Number.isFinite(w?.current?.temperature) ||
        Date.now() - Date.parse(state.fetched_at) > 60 * 60 * 1000) {
        pill.hidden = true;
        if (credit) credit.hidden = true;
        return;
    }
    const today = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Africa/Johannesburg', year: 'numeric', month: '2-digit', day: '2-digit'
    }).formatToParts(new Date());
    const part = type => today.find(p => p.type === type)?.value;
    const day = w.forecast?.find(d => d.date === `${part('year')}-${part('month')}-${part('day')}`);
    const stale = state.stale || Date.now() >= Date.parse(state.expires_at);
    const icon = el('img');
    icon.alt = w.current.condition || 'Weather';
    icon.referrerPolicy = 'no-referrer';
    try {
        const u = new URL(w.current.icon);
        if (u.protocol === 'https:' && u.hostname === 'cdn.weatherapi.com') icon.src = u.href;
    } catch {}
    pill.replaceChildren();
    if (icon.hasAttribute('src')) pill.append(icon);
    pill.append(el('strong', `${Math.round(w.current.temperature)}\u00b0C`));
    if (Number.isFinite(day?.rain_chance)) {
        pill.append(el('span', '\u00b7', 'weather-separator'), el('span', `${day.rain_chance}% rain`));
    }
    if (stale) pill.append(el('span', 'Updated earlier', 'weather-stale'));
    pill.title = `${w.current.condition || 'Weather'} \u00b7 Today's rain probability \u00b7 WeatherAPI.com`;
    pill.hidden = false;
    if (credit) credit.hidden = false;
}

async function refreshWeather() {
    if (!portal || isExpired(portal) || document.hidden || !main.querySelector('.hero-weather, .weather-details')) return;
    const slug = portal.property.slug;
    paintWeather();
    if (weatherPending || Date.now() < weatherRetryAt ||
        (weatherState?.slug === slug && Date.parse(weatherState.expires_at) > Date.now())) return;
    const epoch = weatherEpoch;
    weatherRetryAt = Date.now() + 60000;
    const request = (async () => {
        const headers = {'Content-Type': 'application/json', apikey: RSAINN_CONFIG.supabaseKey};
        let body = {token};
        if (owner) {
            const session = check(await db.auth.getSession()).session;
            if (!session?.access_token) throw Error('Staff session unavailable');
            headers.Authorization = `Bearer ${session.access_token}`;
            body = {preview: true, property_slug: slug};
        }
        const response = await fetch(RSAINN_CONFIG.supabaseUrl + '/functions/v1/portal-weather', {
            method: 'POST', headers, body: JSON.stringify(body), signal: AbortSignal.timeout(12000)
        });
        if (!response.ok) throw Error('Weather unavailable');
        const result = await response.json();
        if (!result.success || !Number.isFinite(result.weather?.current?.temperature) ||
            !Number.isFinite(Date.parse(result.fetched_at)) || !Number.isFinite(Date.parse(result.expires_at))) throw Error('Weather unavailable');
        if (epoch !== weatherEpoch || !portal || isExpired(portal) || portal.property.slug !== slug) return;
        weatherState = {...result, slug};
        if (result.stale) weatherRetryAt = Date.now() + 5 * 60000;
        paintWeather();
    })();
    weatherPending = request;
    try { await request; } catch {
        if (epoch === weatherEpoch) paintWeather();
    } finally {
        if (weatherPending === request) weatherPending = null;
    }
}
/* =========================================
   V6 \u2014 DYNAMIC STAY STATUS
   ========================================= */

function getStayStatus() {

    const g = portal?.guest;

    if (!g) return null;

    if (owner) {
        return {
            stage: 'stay',
            icon: '\u2713',
            text: '3 nights remaining \u00b7 Enjoy your stay!'
        };
    }

    if (g.check_out_status === 'confirmed') {
        return {stage: 'departed', icon: '\u2713', text: 'Checked out \u00b7 Thank you for staying with RSAinn!'};
    }

    const now = Date.now();

    const checkIn = Date.parse(
        g.check_in_date + 'T' +
        (g.check_in_time || '14:00').slice(0, 5) +
        ':00+02:00'
    );

    const today = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Africa/Johannesburg',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit'
    }).formatToParts(new Date());

    const part = type =>
        today.find(p => p.type === type)?.value;

    const todayDate =
        `${part('year')}-${part('month')}-${part('day')}`;

    const nightsRemaining = Math.max(
        0,
        Math.round(
            (
                Date.parse(g.check_out_date + 'T00:00:00Z') -
                Date.parse(todayDate + 'T00:00:00Z')
            ) / 86400000
        )
    );

    if (
        g.check_out_date &&
        todayDate >= g.check_out_date
    ) {
        return {
            stage: 'departure',
            icon: '\u2713',
            text: hasCheckedIn() ? 'Check-out today \u00b7 Confirm departure \u203a' : 'Departure day \u00b7 Contact your host if needed'
        };
    }

    if (hasCheckedIn()) {

        if (nightsRemaining === 1) {
            return {
                stage: 'stay',
                icon: '\u263e',
                text: '1 night remaining \u00b7 Enjoy your final night!'
            };
        }

        if (Number.isFinite(nightsRemaining)) {
            return {
                stage: 'stay',
                icon: '\u263e',
                text: `${nightsRemaining} nights remaining \u00b7 Enjoy your stay!`
            };
        }

        return {
            stage: 'stay',
            icon: '\u2713',
            text: 'Checked in \u00b7 Enjoy your stay!'
        };
    }

    if (!Number.isFinite(checkIn)) {
        return {
            stage: 'arrival',
            icon: '\u25f7',
            text: 'We look forward to welcoming you!'
        };
    }

    if (now < checkIn) {

        const remaining = Math.ceil(
            (checkIn - now) / 1000
        );

        const days = Math.floor(remaining / 86400);

        const hours = Math.floor(
            (remaining % 86400) / 3600
        );

        const minutes = Math.floor(
            (remaining % 3600) / 60
        );

        const seconds = remaining % 60;

        const pad = n => String(n).padStart(2, '0');

        const countdown =
            (days > 0 ? `${days}d ` : '') +
            `${pad(hours)}h ` +
            `${pad(minutes)}m ` +
            `${pad(seconds)}s`;

        return {
            stage: 'arrival',
            icon: '\u25f7',
            text: 'Check-in opens in ' + countdown
        };
    }

    return {
        stage: 'ready',
        icon: '\u2713',
        text: 'Check-in is open \u00b7 Your getaway awaits!'
    };
}


function appendStayStatus(root) {

    const bar = el('button', null, 'stay-status-bar');

    bar.type = 'button';

    bar.append(
        el('span', '', 'status-icon'),
        el('span', '', 'status-text')
    );

    bar.onclick = () => {

        if (!portal || owner) return;

        if (isExpired(portal)) {
            showExpiredPortal();
            return;
        }

        const status = getStayStatus();

        if (status?.stage === 'departure' && hasCheckedIn()) {
            go('stay', 'check-out');
            showCheckOutConfirmation();
        }

        if (status?.stage === 'ready') {
            startArrival();
        }
    };

    root.append(bar);

    updateStayStatus();
}


function updateStayStatus() {

    const bar = main.querySelector('.stay-status-bar');

    if (!bar || !portal || isExpired(portal)) return;

    const status = getStayStatus();

    if (!status) return;

    bar.dataset.stage = status.stage;

    bar.querySelector('.status-icon').textContent =
        status.icon;

    bar.querySelector('.status-text').textContent =
        status.text;

    const actionable = !owner && (
        status.stage === 'ready' ||
        (status.stage === 'departure' && hasCheckedIn())
    );

    bar.disabled = !actionable;

    bar.style.cursor =
        actionable ? 'pointer' : 'default';

    bar.style.opacity = '1';
}
function welcomeImage(root) {
    const frame = el('div', null, 'daily-hero');
    const h = portal.hero;
    if (h?.image_url) image(frame, h.image_url, h.alt_text || h.title);
    const photo = frame.querySelector('img');
    if (photo) { photo.loading = 'eager'; photo.fetchPriority = 'high'; }
    const overlay = el('div', null, 'hero-overlay');
    overlay.append(el('small', 'YOUR SOUTH COAST ESCAPE'), el('h1', greeting(), 'hero-greeting'), el('p', portal.property.name + (portal.property.name === 'Driftsands 108' ? ' \u2013 Uvongo Beach' : '')));
    frame.append(overlay);
    const clickable = hasCheckedIn() && portal.sections.some(s => s.tab === 'info' && s.section_key === 'weather');
    const pill = el(clickable ? 'button' : 'div', null, 'hero-weather');
    if (clickable) { pill.type = 'button'; pill.onclick = () => go('info', 'weather'); pill.setAttribute('aria-label', 'Open weather forecast'); }
    pill.hidden = true;
    frame.append(pill);
    root.append(frame);
appendStayStatus(root);
    queueMicrotask(refreshWeather);
    if (h?.image_url) bindMedia(frame, 'hero');
}
function appendWeatherCredit() {
    if (!main.querySelector('.hero-weather')) return;
    const attribution = el('a', 'Weather data by WeatherAPI.com', 'page-weather-credit');
    attribution.href = 'https://www.weatherapi.com/';
    attribution.target = '_blank';
    attribution.rel = 'noopener noreferrer';
    attribution.hidden = true;
    const footer = el('footer', null, 'page-weather-footer');
    footer.append(attribution);
    main.append(footer);
    paintWeather();
}
function galleryPanel() {
    const s = portal.sections.find(s => s.tab === 'home' && s.section_key === 'gallery');
    return styledButton(s?.title || 'Property Gallery', () => { galleryOpen = true; render(); window.scrollTo(0,0); });
}
let galleryViewer = null;
function closeGalleryViewer() {
    if (galleryViewer) galleryViewer.close();
}
function renderNavigation() {
    nav.replaceChildren();
    for (
        const [t, icon, label] of [
            ['home', '\u2302', 'Home'],
            ['stay', '\u25a3', 'Stay'],
            ['explore', '\u25c7', 'Explore'],
            ['info', '\u24d8', 'Info']
        ]
    ) {
        const b = el('button');

        b.append(
            el('span', icon),
            document.createTextNode(label)
        );

        b.setAttribute(
            'aria-current',
            tab === t ? 'page' : 'false'
        );

        b.onclick = () => go(t);

        nav.append(b);
    }
}

function renderGallery() {
    closeGalleryViewer();
    main.replaceChildren();
    nav.hidden = !hasCheckedIn();
    if (!nav.hidden) renderNavigation();
    const heading = el('div', null, 'gallery-heading');
    const back = el('button', '\u2190', 'gallery-back');
    back.type = 'button'; back.setAttribute('aria-label', 'Back to welcome');
    back.onclick = () => { galleryOpen = false; render(); window.scrollTo(0,0); };
    heading.append(back, el('h1', 'Gallery'));
    main.append(heading);
    const status = el('p', 'Loading photographs\u2026', 'muted');
    const photos = el('div', null, 'gallery-photos');
    main.append(status, photos);
    const generation = mediaGeneration;
    const data = portal;
    const valid = () => photos.isConnected && generation === mediaGeneration && portal && !isExpired(portal);
    let pending = null;
    function getMedia(force = false) {
        if (!valid()) return Promise.reject(Error('Gallery unavailable'));
        if (pending) return pending;
        if (force) mediaCache.delete('section:gallery');
        pending = resolveMedia(data, 'section', 'gallery').finally(() => { pending = null; });
        return pending;
    }
    let items = [];
    function openViewer(index, trigger) {
        if (!valid() || galleryViewer) return;
        const d = el('dialog', null, 'gallery-viewer');
        d.setAttribute('aria-label', 'Property photograph viewer');
        const top = el('div', null, 'gallery-viewer-top');
        const counter = el('span'); counter.setAttribute('aria-live','polite');
        const close = el('button', '\u00d7'); close.setAttribute('aria-label','Close photograph viewer');
        top.append(counter, close);
        const stage = el('div', null, 'gallery-stage');
        const photo = el('img'); photo.referrerPolicy = 'no-referrer';
        const prev = el('button', '\u2039', 'gallery-prev'); prev.setAttribute('aria-label','Previous photograph');
        const next = el('button', '\u203a', 'gallery-next'); next.setAttribute('aria-label','Next photograph');
        stage.append(photo, prev, next);
        const caption = el('p', '', 'gallery-viewer-caption');
        d.append(top, stage, caption);
        let serial = 0;
        let start = null;
        const oldOverflow = document.body.style.overflow;
        const scroll = window.scrollY;
        function cleanup() {
            serial++; d.remove(); galleryViewer = null;
            document.body.style.overflow = oldOverflow;
            if (trigger.isConnected) { trigger.focus({preventScroll:true}); window.scrollTo(0,scroll); }
        }
        d.addEventListener('close', cleanup, {once:true});
        async function show(i) {
            if (!valid() || !d.open) return;
            index = (i + items.length) % items.length;
            const item = items[index], seq = ++serial;
            counter.textContent = `${index+1} / ${items.length}`;
            caption.textContent = item.caption || '';
            photo.alt = item.caption || `Property photograph ${index+1}`;
            photo.removeAttribute('src'); photo.onerror = null;
            try {
                const result = await getMedia();
                if (!valid() || !d.open || seq !== serial) return;
                const url = result.urls[item.storage_path];
                if (!url) throw Error('Photograph unavailable');
                photo.onerror = async () => {
                    photo.onerror = null;
                    try {
                        const fresh = await getMedia(true);
                        if (valid() && d.open && seq === serial && fresh.urls[item.storage_path]) photo.src = fresh.urls[item.storage_path];
                    } catch {}
                };
                photo.src = url;
                for (const offset of [-1,1]) {
                    const adjacent = items[(index+offset+items.length)%items.length];
                    if (adjacent !== item && result.urls[adjacent.storage_path]) {
                        const preload = new Image(); preload.referrerPolicy='no-referrer'; preload.src=result.urls[adjacent.storage_path];
                    }
                }
            } catch { if (d.open && seq === serial) caption.textContent = 'Photograph unavailable. Try another photograph.'; }
        }
        close.onclick = () => d.close();
        prev.onclick = () => show(index-1); next.onclick = () => show(index+1);
        prev.hidden = next.hidden = items.length < 2;
        d.addEventListener('keydown', e => {
            if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { e.preventDefault(); show(index+(e.key==='ArrowLeft'?-1:1)); }
        });
        stage.addEventListener('touchstart', e => { start = e.touches.length===1 ? [e.touches[0].clientX,e.touches[0].clientY] : null; }, {passive:true});
        stage.addEventListener('touchend', e => {
            if (!start) return;
            const t=e.changedTouches[0], dx=t.clientX-start[0], dy=t.clientY-start[1]; start=null;
            if (Math.abs(dx)>45 && Math.abs(dx)>Math.abs(dy)*1.3) show(index+(dx<0?1:-1));
        }, {passive:true});
        stage.addEventListener('touchcancel', () => {start=null;});
        document.body.append(d); galleryViewer=d; document.body.style.overflow='hidden';
        d.showModal(); close.focus(); show(index);
    }
    async function fetchPhotos() {
        status.textContent='Loading photographs\u2026'; photos.replaceChildren();
        try {
            const result=await getMedia();
            if (!valid()) return;
            items=(result.extra||[]).filter(r=>result.urls[r.storage_path]);
            status.textContent=items.length ? `${items.length} photographs \u00b7 Tap to enlarge` : 'No photographs are available yet.';
            items.forEach((r,i)=>{
                const b=el('button',null,'gallery-thumb'); b.type='button';
                b.setAttribute('aria-label',`Open photograph ${i+1}${r.caption ? ': '+r.caption : ''}`);
                const img=el('img'); img.alt=r.caption||`Property photograph ${i+1}`; img.loading='lazy'; img.decoding='async'; img.referrerPolicy='no-referrer';
                img.addEventListener('error',async()=>{
                    try { const fresh=await getMedia(true); if(valid() && img.isConnected && fresh.urls[r.storage_path]) img.src=fresh.urls[r.storage_path]; } catch {}
                },{once:true});
                img.src=result.urls[r.storage_path]; b.append(img); b.onclick=()=>openViewer(i,b);
                const card=el('figure',null,'gallery-card');
                card.append(b);
                if(r.caption) card.append(el('figcaption',r.caption));
                photos.append(card);
            });
        } catch { if(valid()) { status.textContent='Photographs could not be loaded.'; photos.append(styledButton('Retry photographs',fetchPhotos,true)); } }
    }
    fetchPhotos();
}

function check(r) {
    if (r.error) throw r.error;
    return r.data;
}

function date(s) {
    if (!s) return 'Not specified';

    return new Intl.DateTimeFormat('en-ZA', {
        day: 'numeric',
        month: 'long',
        year: 'numeric',
        timeZone: 'UTC'
    }).format(new Date(s + 'T00:00:00Z'));
}

function phone(s) {
    return String(s || '').replace(/[^+\d]/g, '');
}

function isExpired(data) {
    if (owner || !data?.expires_at) return false;

    const expiry = Date.parse(data.expires_at);

    return Number.isFinite(expiry) &&
        Date.now() >= expiry;
}

function hasCheckedIn() {
    return owner || [
        'confirmed',
        'issue_reported'
    ].includes(portal?.guest?.check_in_status);
}

function styledButton(label, callback, secondary = false) {
    const b = el('button', label);

    b.type = 'button';
    b.style.display = 'block';
    b.style.width = '100%';
    b.style.padding = '14px 16px';
    b.style.margin = '8px 0';
    b.style.borderRadius = '10px';
    b.style.fontWeight = '600';
    b.style.cursor = 'pointer';
    b.style.whiteSpace = 'normal';

    b.style.background = secondary
        ? '#F4EFE6'
        : '#0F2B26';

    b.style.color = secondary
        ? '#0F2B26'
        : '#D4AF37';

    b.style.border = secondary
        ? '1px solid #0F2B26'
        : '1px solid #D4AF37';

    b.onclick = callback;

    return b;
}

function contact(root) {
    const h = portal.host || {};
    const p = phone(h.phone);
    const valid = /^\+?[0-9]{7,15}$/.test(p);
    const panel = el('div');
    Object.assign(panel.style, {
        background: '#071d17', color: '#F4EFE6', padding: '16px',
        border: '1px solid #28483e', borderRadius: '20px',
        display: 'grid', gap: '14px', minWidth: '0'
    });
    panel.append(el('strong', 'How can we help?'),
        el('p', 'Contact your host for assistance with access, security, water supply, electrical problems or other concerns.'));
    const topics = el('div');
    Object.assign(topics.style, {display:'flex', flexWrap:'wrap', gap:'8px'});
    const wa = valid && p.startsWith('+') ? 'https://wa.me/' + p.slice(1) : null;
    let selected = '';
    const topicButtons = [];
    const messageUrl = () => wa + (selected ? '?text=' + encodeURIComponent('Hi, I need assistance with: ' + selected + '.') : '');
    const whatsapp = wa ? link('Message on WhatsApp', wa) : null;
    for (const topic of ['Access problems','Security concerns','Water supply issues','Electrical problems','Other urgent concerns']) {
        const chip = el('button', topic);
        chip.type = 'button';
        chip.setAttribute('aria-pressed','false');
        Object.assign(chip.style, {background:'transparent',color:'#F4EFE6',border:'1px solid #416055',borderRadius:'12px',padding:'9px 11px',margin:'0',fontSize:'13px',whiteSpace:'normal'});
        chip.onclick = () => {
            selected = selected === topic ? '' : topic;
            for (const item of topicButtons) {
                const active = item.textContent === selected;
                item.setAttribute('aria-pressed', String(active));
                item.style.borderColor = active ? '#D4AF37' : '#416055';
                item.style.color = active ? '#D4AF37' : '#F4EFE6';
            }
            if (whatsapp) whatsapp.href = messageUrl();
        };
        if (!wa) chip.disabled = true;
        topicButtons.push(chip); topics.append(chip);
    }
    if (wa) panel.append(topics);
    const card = el('div');
    Object.assign(card.style,{background:'#04120e',border:'1px solid #28483e',borderRadius:'16px',padding:'14px',display:'grid',gap:'8px'});
    card.append(el('strong','Host: ' + (h.name || 'RSAinn Holiday Getaways')));
    if (valid) {
        card.append(el('span','Contact Number:'));
        const number = el('strong', String(h.phone || p));
        Object.assign(number.style,{color:'#D4AF37',fontSize:'22px',overflowWrap:'anywhere'});
        card.append(number);
    }
    panel.append(card);
    const actions = el('div');
    Object.assign(actions.style,{display:'grid',gridTemplateColumns:'repeat(2,minmax(0,1fr))',gap:'10px'});
    function styleAction(node, background, full = false) {
        if (!node) return;
        Object.assign(node.style,{display:'flex',alignItems:'center',justifyContent:'center',textAlign:'center',background,color:'#FFFFFF',border:'1px solid #416055',borderRadius:'12px',padding:'13px 8px',margin:'0',fontWeight:'600',fontSize:'14px',textDecoration:'none',whiteSpace:'normal',minWidth:'0',boxSizing:'border-box'});
        if (full) node.style.gridColumn = '1 / -1';
        actions.append(node);
    }
    if (valid) {
        const copy = el('button','Copy Number');
        copy.type = 'button';
        copy.onclick = async () => {
            try { await navigator.clipboard.writeText(p); copy.textContent = 'Copied'; }
            catch { copy.textContent = 'Copy manually'; }
        };
        styleAction(copy,'#1E433B');
        styleAction(link('Call host','tel:' + p),'#8C1D18');
    }
    styleAction(whatsapp,'#14532D',true);
    if (h.email) styleAction(link('Email host','mailto:' + h.email),'#1E433B',true);
    if (!valid && !h.email) styleAction(link('Contact RSAinn','https://wa.me/27678908034'),'#14532D',true);
    panel.append(actions);
    root.append(panel);
}

/* =========================================
   APPLIANCE GUIDES
   ========================================= */

function applianceRows(value) {
    return (Array.isArray(value) ? value : [])
        .filter(row => row && row.visible !== false)
        .sort((a, b) => (Number(a.sort_order) || 0) - (Number(b.sort_order) || 0));
}

function availableAppliances() {
    return applianceRows(portal?.appliances).filter(a => a.id && a.name);
}

function applianceSectionAvailable() {
    return portal?.sections?.some(s => s.tab === 'stay' && s.section_key === 'appliances' && s.visible !== false);
}

function applianceSymbol(icon) {
    const name = String(icon || '').toLowerCase().replace(/[^a-z]/g, '');
    return ({
        flame: '\u{1F525}', braai: '\u{1F525}', grill: '\u{1F525}', gas: '\u{1F525}',
        microwave: '\u25A6', oven: '\u25A6', stove: '\u25A6', hob: '\u25A6',
        kettle: '\u2615', coffee: '\u2615', toaster: '\u25A4',
        fridge: '\u2744', refrigerator: '\u2744', aircon: '\u2744',
        fan: '\u2733', tv: '\u25A3', television: '\u25A3',
        washingmachine: '\u25CE', dishwasher: '\u25CE'
    })[name] || '\u2699';
}

function openAppliance(id) {
    if (!portal || !hasCheckedIn() || !applianceSectionAvailable()) return;
    if (isExpired(portal)) { showExpiredPortal(); return; }
    if (!availableAppliances().some(a => a.id === id)) return;
    closeGalleryViewer();
    galleryOpen = false;
    activeApplianceId = id;
    tab = 'stay';
    render();
    window.scrollTo(0, 0);
    main.querySelector('#appliance-guide-title')?.focus({preventScroll:true});
}

function renderApplianceMenu(root) {
    const items = availableAppliances();
    if (!Array.isArray(portal.appliances)) {
        root.append(el('p', 'Appliance guides are temporarily unavailable. Please contact your host if you need assistance.', 'muted'));
        return;
    }
    if (!items.length) {
        root.append(el('p', 'No appliance guides are available yet.', 'muted'));
        return;
    }

    const search = el('input');
    search.type = 'search';
    search.placeholder = 'Search appliances';
    search.setAttribute('aria-label', 'Search appliances');
    search.autocomplete = 'off';
    Object.assign(search.style, {
        display:'block', width:'100%', padding:'13px 14px', margin:'14px 0 8px',
        border:'1px solid #C9C3B6', borderRadius:'12px',
        background:'#FFFFFF', color:'#0F2B26', font:'inherit', fontSize:'16px'
    });

    const status = el('p', '', 'muted');
    status.setAttribute('role', 'status');
    status.style.margin = '8px 0';
    const list = el('div');
    Object.assign(list.style, {display:'grid', gap:'10px'});

    function filter() {
        const words = search.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
        list.replaceChildren();
        const matches = items.filter(a => {
            const haystack = [a.name, a.brand, a.model, a.subtitle, a.description, a.icon,
                ...applianceRows(a.instructions).map(i => [i.title, i.description].filter(Boolean).join(' '))
            ].filter(Boolean).join(' ').toLowerCase();
            return words.every(word => haystack.includes(word));
        });
        status.textContent = matches.length
            ? matches.length + (matches.length === 1 ? ' appliance guide' : ' appliance guides')
            : 'No matching appliances. Try another search.';
        for (const a of matches) {
            const b = el('button');
            b.type = 'button';
            Object.assign(b.style, {
                display:'flex', alignItems:'center', gap:'12px', textAlign:'left',
                width:'100%', minHeight:'82px', margin:'0', padding:'12px',
                borderRadius:'14px', background:'#F4EFE6', color:'#0F2B26',
                border:'1px solid #D9D1C2', whiteSpace:'normal'
            });
            const thumb = el('div');
            Object.assign(thumb.style, {width:'66px',height:'66px',flex:'0 0 66px',
                borderRadius:'10px',overflow:'hidden',background:'#0F2B26',
                color:'#D4AF37',display:'grid',placeItems:'center',fontSize:'26px'});
            const symbol = el('span', applianceSymbol(a.icon));
            symbol.setAttribute('aria-hidden','true');
            thumb.append(symbol);
            // Private photographs load only when the guest opens their guide.
            if (typeof a.image_url === 'string' && !a.image_url.startsWith('private:')) {
                image(thumb, a.image_url, '');
                const img = thumb.querySelector('img');
                if (img) {
                    Object.assign(img.style, {width:'66px',height:'66px',objectFit:'cover',borderRadius:'0'});
                    img.hidden = true;
                    img.loading = 'eager';
                    img.addEventListener('load', () => { symbol.hidden = true; img.hidden = false; });
                    img.addEventListener('error', () => { img.hidden = true; symbol.hidden = false; });
                    if (img.complete && img.naturalWidth) { symbol.hidden = true; img.hidden = false; }
                }
            }
            const copy = el('div');
            Object.assign(copy.style,{flex:'1',minWidth:'0',overflowWrap:'anywhere'});
            const title = el('strong', a.name);
            title.style.fontSize = '15px';
            copy.append(title);
            const subtitle = a.subtitle || [a.brand, a.model].filter(Boolean).join(' ');
            if (subtitle) {
                const small = el('small', subtitle);
                Object.assign(small.style,{fontSize:'12px',lineHeight:'1.5',fontWeight:'400',marginTop:'4px'});
                copy.append(small);
            }
            const arrow = el('span','\u203A');
            arrow.setAttribute('aria-hidden','true');
            Object.assign(arrow.style,{fontSize:'25px',color:'#1E433B',flex:'0 0 auto'});
            b.append(thumb, copy, arrow);
            b.onclick = () => openAppliance(a.id);
            list.append(b);
        }
    }

    search.addEventListener('input', filter);
    root.append(search, status, list);
    filter();
}

function appliancePhoto(root, url, caption, applianceId, hero = false, showCaption = false) {
    if (typeof url !== 'string' || !url) return;
    const wrap = el('figure');
    Object.assign(wrap.style, {margin:'12px 0',minWidth:'0'});
    const trigger = el('button');
    trigger.type = 'button';
    trigger.setAttribute('aria-label', 'Enlarge photograph: ' + (caption || 'Appliance'));
    Object.assign(trigger.style, {
        display:'block',width:'100%',margin:'0',padding:'0',overflow:'hidden',
        background:'#E8E2D8',border:'1px solid #D9D1C2',borderRadius:'12px',
        color:'#0F2B26',cursor:'zoom-in'
    });
    image(trigger, url, caption || 'Appliance photograph');
    const img = trigger.querySelector('img');
    if (!img) return;
    img.decoding = 'async';
    if (hero || url.startsWith('private:')) img.loading = 'eager';
    Object.assign(img.style, {
        width:'100%',maxHeight:hero ? '340px' : '450px',
        objectFit:hero ? 'cover' : 'contain',borderRadius:'0'
    });
    const hint = el('small','Tap to enlarge');
    Object.assign(hint.style,{padding:'7px',fontSize:'11px',background:'#F4EFE6'});
    trigger.append(hint);
    if (url.startsWith('private:')) hint.textContent = 'Loading photograph...';
    trigger.disabled = true;
    function loaded() { trigger.disabled = false; hint.textContent = 'Tap to enlarge'; }
    img.addEventListener('load',loaded);
    img.addEventListener('error',() => { trigger.disabled = true; hint.textContent = 'Photograph unavailable'; });
    if (img.complete && img.naturalWidth) loaded();
    trigger.onclick = () => zoomAppliancePhoto(img, caption, applianceId, trigger);
    wrap.append(trigger);
    if (showCaption && caption) {
        const label = el('figcaption',caption,'muted');
        label.style.marginTop = '5px';
        wrap.append(label);
    }
    root.append(wrap);
}

function zoomAppliancePhoto(source, caption, applianceId, trigger) {
    if (!portal || isExpired(portal) || !source.isConnected || !source.src) return;
    if (main.querySelector('dialog.appliance-viewer[open]')) return;
    const generation = mediaGeneration;
    const dialog = el('dialog', null, 'gallery-viewer appliance-viewer');
    dialog.setAttribute('aria-label', 'Appliance photograph viewer');
    const top = el('div', null, 'gallery-viewer-top');
    const close = el('button','\u00D7');
    close.type = 'button';
    close.setAttribute('aria-label','Close photograph viewer');
    top.append(el('span','Appliance photograph'),close);
    const stage = el('div',null,'gallery-stage');
    const enlarged = el('img');
    enlarged.alt = source.alt;
    enlarged.referrerPolicy = 'no-referrer';
    stage.append(enlarged);
    const note = el('p',caption || '', 'gallery-viewer-caption');
    dialog.append(top,stage,note);
    const valid = () => dialog.isConnected && dialog.open && portal && !isExpired(portal)
        && generation === mediaGeneration && activeApplianceId === applianceId;
    dialog.addEventListener('close',() => {
        dialog.remove();
        if (trigger.isConnected) trigger.focus({preventScroll:true});
    },{once:true});
    close.onclick = () => dialog.close();
    main.append(dialog);
    dialog.showModal();
    close.focus();
    enlarged.src = source.src;
    enlarged.onerror = async () => {
        enlarged.onerror = null;
        if (!valid()) return;
        const path = source.dataset.mediaPath;
        if (path) {
            try {
                mediaCache.delete('appliance:' + applianceId);
                const fresh = await resolveMedia(portal,'appliance',applianceId);
                if (!valid()) return;
                const url = fresh.urls[path];
                if (url) { enlarged.src = url; return; }
            } catch {}
        }
        if (valid()) note.textContent = 'Photograph unavailable. Please close and try again.';
    };
}

function renderApplianceGuide(a) {
    document.title = a.name + ' | RSAinn';
    const back = styledButton('\u2190 Back to appliances', () => go('stay','appliances'), true);
    back.style.marginTop = '0';
    main.append(back);

    const guide = el('div');
    const cover = el('article');
    Object.assign(cover.style,{padding:'18px',margin:'14px 0'});
    const heading = el('h1',a.name);
    heading.id = 'appliance-guide-title';
    heading.tabIndex = -1;
    Object.assign(heading.style,{margin:'0 0 8px',fontSize:'30px',overflowWrap:'anywhere'});
    cover.append(heading);
    const model = [a.brand,a.model].filter(Boolean).join(' ');
    if (model && model !== a.name) cover.append(el('small',model,'muted'));
    if (a.subtitle) cover.append(el('p',a.subtitle));
    appliancePhoto(cover,a.image_url,a.name,a.id,true);
    if (a.description) cover.append(el('p',a.description));
    guide.append(cover);

    const instructions = applianceRows(a.instructions);
    const groups = [
        ['control','Know your controls'],
        ['operation','How to use'],
        ['do','Do'],
        ['dont','Do not'],
        ['reminder','Important reminders']
    ];

    for (const [type,label] of groups) {
        const rows = instructions.filter(i => i.instruction_type === type);
        if (!rows.length) continue;
        const block = el('section');
        const title = el('h2',label);
        Object.assign(title.style,{margin:'24px 0 10px',color:'#0F2B26'});
        block.append(title);
        rows.forEach((row,index) => {
            const card = el('article');
            card.style.margin = '10px 0';
            if (type === 'dont' || type === 'reminder') {
                card.style.borderLeft = '4px solid ' + (type === 'dont' ? '#8C1D18' : '#D4AF37');
            }
            const top = el('div');
            Object.assign(top.style,{display:'flex',alignItems:'center',gap:'10px'});
            const badge = el('span',type === 'operation' ? String(index+1) :
                type === 'do' ? '\u2713' : type === 'dont' ? '\u2715' : type === 'reminder' ? '!' : applianceSymbol(row.icon));
            badge.setAttribute('aria-hidden','true');
            Object.assign(badge.style,{display:'grid',placeItems:'center',width:'34px',height:'34px',
                flex:'0 0 34px',borderRadius:'50%',background:type === 'dont' ? '#8C1D18' : '#0F2B26',
                color:'#F4EFE6',fontWeight:'700'});
            const labelText = row.title || (type === 'operation' ? 'Step ' + (index+1) : label);
            const h = el('h3',labelText);
            if (type === 'operation') h.setAttribute('aria-label','Step ' + (index+1) + ': ' + labelText);
            Object.assign(h.style,{margin:'0',fontSize:'19px',overflowWrap:'anywhere'});
            top.append(badge,h);
            card.append(top);
            appliancePhoto(card,row.image_url,labelText,a.id);
            if (row.description) {
                const wording = el('p',row.description);
                wording.style.margin = '12px 0 0';
                card.append(wording);
            }
            block.append(card);
        });
        guide.append(block);
    }
    if (!instructions.length) guide.append(el('p','Instructions will be added soon. Please contact your host for assistance.','muted'));

    const extra = applianceRows(a.images);
    if (extra.length) {
        const block = el('article');
        block.append(el('h2','Additional photographs'));
        for (const pic of extra) appliancePhoto(block,pic.image_url,pic.caption || a.name,a.id,false,true);
        guide.append(block);
    }

    const help = el('article');
    help.append(el('h2','Need assistance?'), el('p','If you are unsure how to use this appliance, please contact your host.'));
    contact(help);
    guide.append(help);
    guide.append(styledButton('Back to appliances', () => go('stay','appliances'),true));
    main.append(guide);
    if (guide.querySelector('img[data-media-path]')) bindMedia(guide,'appliance',a.id);
}

async function previewAppliances(propertyId) {
    try {
        const items = check(await db.from('property_appliances').select('*')
            .eq('property_id',propertyId).eq('visible',true).order('sort_order').order('name').order('id'));
        if (!items.length) return [];
        const ids = items.map(a => a.id);
        const [steps, photos] = await Promise.all(
            ['appliance_instructions','appliance_images'].map(t => db.from(t).select('*')
                .in('appliance_id',ids).eq('visible',true).order('sort_order').order('id').then(check))
        );
        return items.map(a => ({
            id:a.id,name:a.name,brand:a.brand,model:a.model,subtitle:a.subtitle,
            description:a.description,icon:a.icon,image_url:a.image_url,sort_order:a.sort_order,
            instructions:steps.filter(i => i.appliance_id === a.id),
            images:photos.filter(i => i.appliance_id === a.id).map(i => ({
                id:i.id,image_url:i.storage_path ? 'private:' + i.storage_path : null,
                caption:i.caption,sort_order:i.sort_order
            }))
        }));
    } catch (e) {
        console.warn('Appliance guides unavailable in staff preview',e);
        return null;
    }
}

/* =========================================
   STANDARD PORTAL SECTIONS
   ========================================= */

function section(s) {
    const d = el('details');

    d.id = 'section-' + s.section_key;

    d.append(el('summary', s.title));

    if (s.section_key === 'emergency') {
        renderEmergencyInformation(d);
        return d;
    }

    if (s.tab === 'info' && s.section_key === 'weather') {
        d.append(el('div', 'Loading weather...', 'weather-details'));
        d.addEventListener('toggle', () => { if (d.open) void refreshWeather(); });
        queueMicrotask(refreshWeather);
        return d;
    }
    if (s.subtitle) {
        d.append(el('p', s.subtitle));
    }

    if (s.image_url) {
        image(d, s.image_url, s.title);
    }

    if (s.content) {
        d.append(el('p', s.content));
    }

    const photoAnchor = el('div');
    d.append(photoAnchor);
    bindMedia(d, 'section', s.section_key, photoAnchor);

    if (s.action_url) {
        addLink(
            d,
            s.action_label || 'Open link',
            s.action_url
        );
    }

    if (s.tab === 'stay' && s.section_key === 'appliances') {
        renderApplianceMenu(d);
        return d;
    }

    // V9 - policy documents (public static HTML, no guest token).
    if (s.tab === 'info' && s.section_key === 'policies') {
        const documents = [
            ['Guest Policies & House Rules', 'house-rules.html'],
            ['Terms & Conditions', 'terms-and-conditions.html'],
            ['Safety & Liability Notice', 'safety-liability.html'],
            ['Cancellation & Refund Policy', 'cancellation-refund.html'],
            ['Pricing & Fees Notice', 'pricing-fees.html'],
            ['Privacy & POPIA Notice', 'privacy-popia.html'],
            ['POPIA Information', 'popia-information.html'],
            ['Photo Disclaimer', 'photo-disclaimer.html'],
            ['Copyright & Content Notice', 'copyright-content.html'],
            ['Contact & Business Information', 'contact-business.html']
        ];
        const list = el('div');
        list.style.display = 'grid';
        list.style.gap = '8px';
        for (const [label, filename] of documents) {
            const url = new URL('policies/' + filename, location.href);
            const a = link(label, url.href);
            if (!a) continue;
            Object.assign(a.style, {
                display: 'block', padding: '14px 16px',
                borderRadius: '10px', background: '#0F2B26',
                color: '#D4AF37', border: '1px solid #D4AF37',
                textDecoration: 'none', fontWeight: '600'
            });
            list.append(a);
        }
        d.append(list);
    }

    const p = portal.property;
    const g = portal.guest;
        if (s.tab === 'info' && s.section_key === 'faq') {

        const questions = [

            [
                'What time is check-in?',
                'Your scheduled check-in time is ' +
                (g.check_in_time || '14:00').slice(0, 5) +
                '. Early check-in may be arranged with your host, subject to availability.'
            ],

            [
                'What time is check-out?',
                'Your scheduled check-out time is ' +
                (g.check_out_time || '10:00').slice(0, 5) +
                '. Please follow the check-out instructions under the Stay tab.'
            ],

            [
                'What is the Wi-Fi password?',
                'Your Wi-Fi network name and password are available under the Wi-Fi section of the Info tab.',
                'info', 'wifi'
            ],

            [
                'Where should I park?',
                'Please park only in your allocated parking bay. For Driftsands 108, use parking bay 108. Reversing into the parking bay is recommended.',
                'stay', 'check-in'
            ],

            [
                'Where do I return the keys?',
                'Please return your keys to the designated key return box near the complex gate, against the wall. Refer to your check-out instructions.',
                'stay', 'check-out'
            ],

            [
                'How do I contact the host?',
                'Your host is available through the Contact Host section, where you can call, send a WhatsApp message or email.',
                'info', 'contact'
            ],

            [
                'How do I use the gas braai?',
                'Please follow the appliance instructions. Never leave the braai unattended and ensure the gas supply is switched off after use.',
                'stay', 'appliances'
            ],

            [
                'Where is the nearest shop?',
                'Please visit the Explore tab for local recommendations or contact your host for assistance.',
                'explore'
            ],

            [
                'Can I arrange a late check-out?',
                'Late check-out may be available by prior arrangement with your host. Additional charges may apply.',
                'info', 'contact'
            ],

            [
                'What if there is a power or water outage?',
                'Please contact your host for assistance and updates regarding any interruption to essential services.',
                'info', 'contact'
            ],

            [
                'What if something is damaged or not working?',
                'Please notify your host as soon as possible so that we can assist you.',
                'info', 'contact'
            ],

            [
                'Where can I find nearby beaches and restaurants?',
                'Visit the Explore tab for local beaches, restaurants, activities and attractions.',
                'explore'
            ],

            [
                'Where can I find the house rules?',
                'The applicable guest policies, house rules and other important information are available under Policies.',
                'info', 'policies'
            ],

            [
                'How do I book another stay?',
                'We would love to welcome you back! Visit rsainn.co.za to explore our accommodation options and book your next South Coast getaway.'
            ]

        ];

        const faqList = el('div');

        Object.assign(faqList.style, {
            display: 'grid',
            gap: '10px',
            marginTop: '16px'
        });

        function addQuestion(item) {

            const [question, answer, targetTab, targetKey] = item;

            const card = el('details');

            Object.assign(card.style, {
                margin: '0',
                padding: '14px',
                border: '1px solid rgba(128,128,128,0.35)',
                borderRadius: '12px',
                background: 'transparent',
                color: 'inherit',
                boxShadow: 'none'
            });

            const heading = el('summary', question);

            Object.assign(heading.style, {
                cursor: 'pointer',
                fontWeight: '600',
                fontSize: '15px',
                color: 'inherit'
            });

            const description = el('p', answer);

            Object.assign(description.style, {
                marginTop: '12px',
                marginBottom: '4px',
                lineHeight: '1.6',
                fontSize: '14px'
            });

            card.append(heading, description);

            if (targetTab) {

                const button = styledButton(
                    'View information',
                    () => go(targetTab, targetKey)
                );

                card.append(button);

            }

            if (question === 'How do I book another stay?') {

                addLink(
                    card,
                    'Visit RSAinn website',
                    'https://rsainn.co.za'
                );

            }

            card.addEventListener('toggle', () => {

                if (!card.open) return;

                for (const other of faqList.querySelectorAll('details')) {

                    if (other !== card) {
                        other.open = false;
                    }

                }

            });

            faqList.append(card);

        }

        questions.slice(0, 6).forEach(addQuestion);

        let expanded = false;

        const more = styledButton(
            'Show more questions',
            () => {

                expanded = !expanded;

                faqList.replaceChildren();

                questions
                    .slice(0, expanded ? questions.length : 6)
                    .forEach(addQuestion);

                more.textContent = expanded
                    ? 'Show fewer questions'
                    : 'Show more questions';

            }
        );

        d.append(faqList, more);

    }

    if (s.section_key === 'wifi') {
        d.append(
            el(
                'p',
                p.wifi_name
                    ? 'Network: ' + p.wifi_name
                    : 'Wi-Fi details not yet configured.'
            )
        );

        if (p.wifi_password) {
            d.append(
                el('p', 'Password: ' + p.wifi_password)
            );

            const b = el('button', 'Copy password');

            b.onclick = async () => {
                try {
                    await navigator.clipboard.writeText(
                        p.wifi_password
                    );

                    b.textContent = 'Copied';
                } catch {
                    b.textContent = 'Copy manually';
                }
            };

            d.append(b);
        }
    }

    if (s.section_key === 'contact') {
        contact(d);
    }

    if (s.section_key === 'directions') {
        d.append(el('p', p.address));

        if (
            p.directions_url &&
            p.directions_url !== s.action_url
        ) {
            addLink(
                d,
                'Open directions',
                p.directions_url
            );
        }
    }

    if (
        s.section_key === 'check-in' ||
        s.section_key === 'check-out'
    ) {
        const time =
            s.section_key === 'check-in'
                ? g.check_in_time
                : g.check_out_time;

        d.append(el('p', (time || '').slice(0, 5)));
        if (s.section_key === 'check-out' && !owner) {
            if (g.check_out_status === 'confirmed') {
                d.append(el('p', '\u2713 Your departure has been confirmed. Thank you for staying!'));
            } else if (hasCheckedIn()) {
                const b = styledButton('Confirm your departure', showCheckOutConfirmation);
                d.append(b);
            }
        }
    }

    if (tab === 'explore') {
      const cats = {
    beaches: ['beach', 'beaches'],
    restaurants: ['restaurant', 'restaurants'],
    activities: ['activity', 'activities'],
    attractions: ['attraction', 'attractions'],
    family: ['family'],
    shopping: ['shopping', 'shop']
};

        for (const a of portal.attractions || []) {
            if (
                !(cats[s.section_key] || []).includes(
                    String(a.category).toLowerCase()
                )
            ) continue;

            const c = el('article');

            c.append(el('h3', a.name));

            if (a.image_url) {
                image(c, a.image_url, a.name);
            }

            c.append(
                el(
                    'p',
                    [
                        a.description,
                        a.address,
                        a.distance
                    ].filter(Boolean).join('\n')
                )
            );

            addLink(c, 'Website', a.website_url);
            addLink(c, 'Directions', a.directions_url);

            d.append(c);
        }
    }

    if (d.children.length === 1) {
        d.append(
            el(
                'p',
                'Information will be added soon.',
                'muted'
            )
        );
    }

    return d;
}

/* =========================================
   BOOKING DATES
   ========================================= */

function bookingDates(g) {
    const dates = el('div', null, 'dates');

    for (
        const [label, d, t] of [
            [
                'Check-in',
                g.check_in_date,
                g.check_in_time
            ],
            [
                'Check-out',
                g.check_out_date,
                g.check_out_time
            ]
        ]
    ) {
        const box = el('div');

        box.append(
            el('small', label),
            el('strong', date(d)),
            el('small', (t || '').slice(0, 5))
        );

        dates.append(box);
    }

    return dates;
}

/* =========================================
   PRE-CHECK-IN ARRIVAL EXPERIENCE
   ========================================= */

function startArrival() {
    if (!portal) return;

    if (isExpired(portal)) {
        showExpiredPortal();
        return;
    }

    arrivalStarted = true;
    tab = 'stay';

    render();

    window.scrollTo(0, 0);

    const first = document.getElementById(
        'section-key-collection'
    );

    if (first) first.open = true;
}

function renderArrival() {
    if (!portal) return;

    main.replaceChildren();
    nav.replaceChildren();
    nav.hidden = true;

    const g = portal.guest;
    const p = portal.property;

    if (!arrivalStarted) {


        const hero = el('article', null, 'panel');

        welcomeImage(main);

        hero.append(
            el('h2', 'Your coastal getaway awaits'),

            el(
                'p',
                g.personalised_message ||
                'Welcome to RSAinn. We look forward to welcoming you to the beautiful South Coast.'
            ),

            bookingDates(g),

            el(
                'p',
                'Follow your arrival journey for key collection, directions and parking instructions.'
            ),

            styledButton(
                'Start your journey \u2192',
                startArrival
            )
        );

        main.append(hero);
        if (portal.sections.some(s => s.tab === 'home' && s.section_key === 'gallery')) main.append(galleryPanel());

    } else {
        main.append(
            el('h1', 'Your arrival journey'),

            el(
                'p',
                'Follow the instructions below to collect your keys and arrive safely at your accommodation.'
            )
        );

        const arrivalSections = arrivalKeys
            .map(key =>
                portal.sections.find(
                    s =>
                        s.tab === 'stay' &&
                        s.section_key === key
                )
            )
            .filter(Boolean);

        for (const s of arrivalSections) {
            const d = section(s);

            const nextIndex =
                arrivalSections.indexOf(s) + 1;

            const next =
                arrivalSections[nextIndex];

            if (next) {
                d.append(
                    styledButton(
                        'Continue \u2192',
                        () => {
                            d.open = false;

                            const target =
                                document.getElementById(
                                    'section-' +
                                    next.section_key
                                );

                            if (target) {
                                target.open = true;

                                target.scrollIntoView({
                                    behavior: 'smooth',
                                    block: 'start'
                                });
                            }
                        }
                    )
                );
            }

            main.append(d);
        }

        const confirmation = el(
            'article',
            null,
            'panel'
        );

        confirmation.append(
            el('h2', 'Ready to settle in?'),

            el(
                'p',
                'Once you have arrived at your accommodation, please confirm your check-in to unlock your full guest portal.'
            ),

            styledButton(
                'Confirm your check-in',
                showCheckInConfirmation
            )
        );

        main.append(confirmation);

        main.append(
            styledButton(
                'Back to welcome',
                () => {
                    arrivalStarted = false;
                    tab = 'home';
                    render();
                    window.scrollTo(0, 0);
                },
                true
            )
        );
    }

    /* Host and emergency assistance remain available. */

    const assistance = el('article', null, 'panel');
    assistance.id = 'arrival-host-assistance';

    assistance.append(
        el('h2', 'Need assistance?')
    );

    contact(assistance);

    main.append(assistance);

    for (
        const s of portal.sections.filter(
            s =>
                [
                    'emergency',
                    'emergency-info',
                    'emergency-information'
                ].includes(s.section_key)
        )
    ) {
        main.append(section(s));
    }

    const promo = el('article', null, 'promo');

    addLink(
        promo,
        'Visit rsainn.co.za',
        'https://rsainn.co.za'
    );

    main.append(promo);
    appendWeatherCredit();
}

/* =========================================
   CHECK-IN CONFIRMATION POP-UP
   ========================================= */

function closeConfirmation() {
    if (confirmationDialog) {
        confirmationDialog.remove();
        confirmationDialog = null;
    }
}

/* V7 \u2014 guest departure confirmation */
function showCheckOutConfirmation() {
    if (!portal || owner || !hasCheckedIn() || confirmationDialog) return;
    if (isExpired(portal)) { showExpiredPortal(); return; }
    if (portal.guest.check_out_status === 'confirmed') return;
    const dialog = el('dialog');
    confirmationDialog = dialog;
    dialog.setAttribute('aria-label', 'Confirm your check-out');
    Object.assign(dialog.style, {
        width: 'calc(100% - 32px)', maxWidth: '440px', maxHeight: '85vh',
        overflowY: 'auto', padding: '24px', borderRadius: '18px',
        border: '1px solid #D4AF37', background: '#F4EFE6', color: '#0F2B26',
        boxShadow: '0 10px 50px rgba(0,0,0,.35)'
    });
    const heading = el('h2', 'Confirm your check-out');
    dialog.append(heading);
    const cancel = styledButton('Close', () => { if (!confirming) closeConfirmation(); }, true);
    dialog.addEventListener('cancel', e => { e.preventDefault(); if (!confirming) closeConfirmation(); });
    if (getStayStatus()?.stage !== 'departure') {
        dialog.append(el('p', 'Departure confirmation becomes available on your scheduled check-out date.'), cancel);
    } else {
        dialog.append(el('p', 'We hope you had a wonderful stay at ' + portal.property.name + '.'));
        function checkbox(text) {
            const label = el('label');
            const input = el('input'); input.type = 'checkbox';
            Object.assign(label.style, {display:'flex', gap:'10px', alignItems:'flex-start', margin:'14px 0'});
            label.append(input, el('span', text)); dialog.append(label); return input;
        }
        const vacated = checkbox('We have vacated the apartment.');
        const keys = checkbox('We have returned the keys to the designated key box.');
        const label = el('label', 'Additional notes (optional)'); label.htmlFor = 'checkout-notes';
        const notes = el('textarea'); notes.id = 'checkout-notes'; notes.rows = 4; notes.maxLength = 2000;
        notes.placeholder = 'Anything you would like to bring to our attention?';
        Object.assign(notes.style, {display:'block', width:'100%', padding:'12px', border:'1px solid #0F2B26', borderRadius:'10px', fontSize:'16px', margin:'8px 0'});
        const feedback = el('p'); feedback.setAttribute('role','status');
        const submit = styledButton('Confirm check-out', async () => {
            if (confirming || !vacated.checked || !keys.checked || !portal) return;
            if (isExpired(portal)) { showExpiredPortal(); return; }
            if (busy) { feedback.textContent = 'The portal is updating. Please try again shortly.'; return; }
            confirming = true;
            for (const control of [vacated, keys, notes, submit, cancel]) control.disabled = true;
            feedback.textContent = 'Saving your departure confirmation\u2026';
            try {
                const result = check(await db.rpc('confirm_guest_check_out', {
                    p_token: token, p_apartment_vacated: vacated.checked,
                    p_keys_returned: keys.checked, p_notes: notes.value.trim() || null
                }));
                if (!portal || isExpired(portal) || result?.message === 'Your guest portal has expired.') {
                    showExpiredPortal(); return;
                }
                if (!result?.success || result.check_out_status !== 'confirmed') {
                    feedback.textContent = result?.message || 'Unable to confirm departure. Please try again.'; return;
                }
                Object.assign(portal.guest, {
                    check_out_status: result.check_out_status,
                    check_out_confirmed_at: result.check_out_confirmed_at,
                    check_out_keys_returned: result.check_out_keys_returned
                });
                rawSnapshot = JSON.stringify(portal);
                closeConfirmation(); tab = 'home'; render(); window.scrollTo(0,0);
                const thanks = el('dialog'); confirmationDialog = thanks;
                thanks.setAttribute('aria-label', 'Departure confirmed');
                Object.assign(thanks.style, {width:'calc(100% - 32px)', maxWidth:'440px', padding:'24px', borderRadius:'18px', border:'1px solid #D4AF37', background:'#F4EFE6', color:'#0F2B26', textAlign:'center'});
                thanks.append(el('h2', '\u2713 Thank you for staying with RSAinn!'), el('p', 'Your departure has been confirmed. Safe travels!'), styledButton('Continue', closeConfirmation));
                thanks.addEventListener('cancel', e => { e.preventDefault(); closeConfirmation(); });
                document.body.append(thanks); thanks.showModal();
            } catch (error) {
                if (feedback.isConnected) feedback.textContent = 'Unable to save your confirmation. Please try again or contact your host.';
            } finally {
                confirming = false;
                for (const control of [vacated, keys, notes, cancel]) control.disabled = false;
                sync();
            }
        });
        function sync() { submit.disabled = confirming || !vacated.checked || !keys.checked; submit.style.opacity = submit.disabled ? '.55' : '1'; }
        vacated.onchange = keys.onchange = sync;
        dialog.append(label, notes, submit, cancel, feedback); sync();
    }
    document.body.append(dialog); dialog.showModal();
}

function showCheckInConfirmation() {
    if (!portal || hasCheckedIn()) return;

    if (isExpired(portal)) {
        showExpiredPortal();
        return;
    }

    if (confirmationDialog) return;

    const dialog = el('dialog');

    confirmationDialog = dialog;

    dialog.setAttribute(
        'aria-label',
        'Confirm your check-in'
    );

    Object.assign(dialog.style, {
        width: 'calc(100% - 32px)',
        maxWidth: '440px',
        maxHeight: '85vh',
        overflowY: 'auto',
        padding: '24px',
        borderRadius: '18px',
        border: '1px solid #D4AF37',
        background: '#F4EFE6',
        color: '#0F2B26',
        boxSizing: 'border-box',
        textAlign: 'center',
        boxShadow: '0 10px 50px rgba(0,0,0,.35)'
    });

    const brand = el('h2', 'RSAinn');

    brand.style.color = '#D4AF37';
    brand.style.fontSize = '30px';

    const heading = el(
        'h2',
        'Have you settled in?'
    );

    const description = el(
        'p',
        'Please confirm that you have arrived safely and that everything is in order at your accommodation.'
    );

    const actions = el('div');

    const feedback = el('p');

    feedback.setAttribute('role', 'status');
    feedback.style.color = '#8C1D18';

    const successButton = styledButton(
        '\u2713 Checked in \u2013 Everything is in order',
        () => submitCheckIn(
            'confirmed',
            null,
            dialog,
            feedback
        )
    );

    const issueButton = styledButton(
        'Report an issue',
        () => showIssueForm(
            dialog,
            actions,
            feedback
        ),
        true
    );

    const cancelButton = styledButton(
        'Not yet \u2013 Continue arrival',
        () => {
            if (!confirming) closeConfirmation();
        },
        true
    );

    actions.append(
        successButton,
        issueButton,
        cancelButton
    );

    dialog.append(
        brand,
        heading,
        description,
        actions,
        feedback
    );

    dialog.addEventListener('cancel', event => {
        event.preventDefault();

        if (!confirming) {
            closeConfirmation();
        }
    });

    document.body.append(dialog);

    dialog.showModal();
}

/* =========================================
   REPORT AN ARRIVAL ISSUE
   ========================================= */

function showIssueForm(dialog, actions, feedback) {
    if (confirming) return;

    actions.replaceChildren();

    feedback.textContent = '';

    const heading = el(
        'h3',
        'How can we assist?'
    );

    const description = el(
        'p',
        'Please tell us if anything is missing, damaged or not working correctly.'
    );

    const issue = el('textarea');

    issue.placeholder =
        'Describe the issue here (optional)';

    issue.setAttribute(
        'aria-label',
        'Describe your arrival issue'
    );

    issue.maxLength = 2000;
    issue.rows = 5;

    Object.assign(issue.style, {
        width: '100%',
        padding: '12px',
        border: '1px solid #0F2B26',
        borderRadius: '10px',
        boxSizing: 'border-box',
        fontSize: '16px',
        background: '#ffffff',
        color: '#0F2B26'
    });

    actions.append(
        heading,
        description,
        issue,

        styledButton(
            'Save issue and continue',
            () => submitCheckIn(
                'issue_reported',
                issue.value,
                dialog,
                feedback
            )
        ),

        styledButton(
            'Back',
            () => {
                closeConfirmation();
                showCheckInConfirmation();
            },
            true
        )
    );

    issue.focus();
}

/* =========================================
   SAVE CHECK-IN CONFIRMATION TO SUPABASE
   ========================================= */

async function submitCheckIn(
    status,
    issue,
    dialog,
    feedback
) {
    if (
        confirming ||
        owner ||
        !portal ||
        hasCheckedIn()
    ) return;

    if (isExpired(portal)) {
        showExpiredPortal();
        return;
    }

    if (busy) {
        feedback.textContent =
            'The portal is updating. Please try again in a moment.';

        return;
    }

    confirming = true;

    const buttons = [
        ...dialog.querySelectorAll('button')
    ];

    for (const b of buttons) {
        b.disabled = true;
    }

    feedback.textContent =
        'Saving your check-in confirmation...';

    try {
        const result = check(
            await db.rpc(
                'confirm_guest_check_in',
                {
                    p_token: token,
                    p_status: status,
                    p_issue: issue || null
                }
            )
        );

        if (!result?.success) {
            const message =
                result?.message ||
                'Unable to confirm your check-in.';

            if (
                message ===
                    'Your guest portal has expired.' ||
                message ===
                    'This guest link is unavailable.'
            ) {
                closeConfirmation();
                fail(message);
                return;
            }

            throw Error(message);
        }

        if (
            !portal ||
            isExpired(portal)
        ) {
            closeConfirmation();
            await load();
            return;
        }

        if (
            ![
                'confirmed',
                'issue_reported'
            ].includes(result.check_in_status)
        ) {
            throw Error(
                'Unable to verify your check-in status.'
            );
        }

        portal.guest.check_in_status =
            result.check_in_status;

        portal.guest.check_in_confirmed_at =
            result.check_in_confirmed_at;

        rawSnapshot = JSON.stringify(portal);
        arrivalStarted = false;
        tab = 'home';

        closeConfirmation();

        render();

        window.scrollTo(0, 0);

        showCheckInSuccess(
            result.check_in_status,
            result.already_confirmed ? null : issue
        );

    } catch (error) {
        console.warn(
            'Check-in confirmation failed:',
            error
        );

        if (feedback.isConnected) {
            feedback.textContent =
                'Your confirmation could not be saved. Please try again or contact your host.';
        }

    } finally {
        confirming = false;

        for (const b of buttons) {
            b.disabled = false;
        }
    }
}

/* =========================================
   CHECK-IN SUCCESS MESSAGE
   ========================================= */

function showCheckInSuccess(status, issue) {
    if (!portal || isExpired(portal)) return;

    closeConfirmation();

    const dialog = el('dialog');

    confirmationDialog = dialog;

    dialog.setAttribute(
        'aria-label',
        'Check-in complete'
    );

    Object.assign(dialog.style, {
        width: 'calc(100% - 32px)',
        maxWidth: '440px',
        maxHeight: '85vh',
        overflowY: 'auto',
        padding: '24px',
        borderRadius: '18px',
        border: '1px solid #D4AF37',
        background: '#F4EFE6',
        color: '#0F2B26',
        boxSizing: 'border-box',
        textAlign: 'center'
    });

    const brand = el('h2', 'RSAinn');

    brand.style.color = '#D4AF37';

    dialog.append(brand);

    if (status === 'issue_reported') {
        dialog.append(
            el('h2', 'Your issue has been recorded'),

            el(
                'p',
                'Your full guest portal is now available. Please contact your host on WhatsApp if you require assistance.'
            )
        );

        let number = phone(
            portal.host?.phone
        );

        if (
            /^0[0-9]{9}$/.test(number)
        ) {
            number = '+27' + number.slice(1);
        }

        if (
            !/^\+[0-9]{7,15}$/.test(number)
        ) {
            number = '+27678908034';
        }

        const message = [
            'Hi, I have checked in at ' +
                portal.property.name + '.',

            'Guest: ' +
                portal.guest.first_name,

            issue
                ? 'Issue: ' + issue
                : 'I require assistance with my accommodation.'
        ].join('\n\n');

        addLink(
            dialog,
            'Contact host on WhatsApp',
            'https://wa.me/' +
                number.slice(1) +
                '?text=' +
                encodeURIComponent(message)
        );

    } else {
        const tick = el('p', '\u2713');

        tick.style.fontSize = '48px';
        tick.style.color = '#1E433B';

        dialog.append(
            tick,

            el('h2', "You're checked in!"),

            el(
                'p',
                'Make yourself at home and enjoy your stay on the beautiful South Coast.'
            ),

            el(
                'p',
                'Your full guest portal is now available for the duration of your stay.'
            )
        );
    }

    dialog.append(
        styledButton(
            'Explore your guest portal \u2192',
            () => {
                closeConfirmation();

                if (portal && !isExpired(portal)) {
                    tab = 'home';
                    render();
                    window.scrollTo(0, 0);
                }
            }
        )
    );

    dialog.addEventListener('cancel', event => {
        event.preventDefault();
        closeConfirmation();
    });

    document.body.append(dialog);

    dialog.showModal();
}

/* =========================================
   RSAinn AI GUEST CONCIERGE
   ========================================= */

let conciergeLauncher = null;
let conciergeDialog = null;
let conciergeView = null;
let conciergeContext = '';
let conciergeMessages = [];
let conciergePending = null;
let conciergeController = null;
let conciergeEpoch = 0;
let conciergeHeader = null;
let conciergeOldPosition = '';

function installConciergeStyles() {
    if (document.getElementById('rsa-concierge-styles')) return;
    const style = el('style');
    style.id = 'rsa-concierge-styles';
    style.textContent = `
        header.rsa-concierge-header {padding-inline-end:clamp(105px,31vw,138px)}
        .rsa-concierge-launch {
            position:absolute;top:50%;right:12px;transform:translateY(-50%);
            display:inline-flex;align-items:center;justify-content:center;gap:6px;
            margin:0;padding:9px 10px;min-height:40px;border:1px solid #D4AF37;
            border-radius:999px;background:#1E433B;color:#F4EFE6;
            font:600 12px/1.2 Montserrat,Arial,sans-serif;
            box-shadow:0 2px 10px #0002;white-space:nowrap;cursor:pointer;z-index:3;
        }
        .rsa-concierge-launch .rsa-concierge-spark {font-size:17px;color:#D4AF37;line-height:1}
        .rsa-concierge-launch.rsa-concierge-fallback {
            position:fixed;right:12px;left:auto;top:auto;bottom:85px;transform:none
        }
        dialog.rsa-concierge-dialog {
            position:fixed;inset:auto 14px 14px auto;margin:0;
            width:420px;max-width:calc(100vw - 28px);
            height:690px;max-height:calc(100vh - 28px);max-height:calc(100dvh - 28px);
            padding:0;border:1px solid #D4AF37;border-radius:20px;
            background:#F4EFE6;color:#0F2B26;overflow:hidden;
            box-shadow:0 16px 60px #0004;
            font:15px/1.6 Montserrat,Arial,sans-serif;box-sizing:border-box;
        }
        dialog.rsa-concierge-dialog[open]{display:flex;flex-direction:column}
        dialog.rsa-concierge-dialog::backdrop{background:#04120e91}
        .rsa-concierge-top {
            flex-shrink:0;display:flex;justify-content:space-between;align-items:center;gap:10px;
            padding:17px 14px;background:#0F2B26;color:#F4EFE6;
            border-bottom:2px solid #D4AF37;
        }
        .rsa-concierge-name {display:flex;gap:9px;align-items:center;min-width:0}
        .rsa-concierge-mark {
            display:grid;place-items:center;width:36px;height:36px;flex:0 0 36px;
            border:1px solid #D4AF37;border-radius:50%;color:#D4AF37;font-size:24px
        }
        .rsa-concierge-title {font:600 20px/1.2 'Playfair Display',Georgia,serif;color:#D4AF37;margin:0}
        .rsa-concierge-top small {font-size:10px;color:#F4EFE6;line-height:1.4;margin-top:4px}
        .rsa-concierge-top .rsa-concierge-close {
            display:grid;place-items:center;flex:0 0 42px;height:42px;margin:0;padding:0;
            border-radius:50%;border:1px solid #48635B;background:#ffffff0d;color:#fff;font-size:27px
        }
        .rsa-concierge-log {
            flex:1;min-height:0;overflow:auto;overscroll-behavior:contain;
            display:flex;flex-direction:column;gap:12px;padding:16px;scrollbar-width:thin
        }
        .rsa-concierge-bubble {
            align-self:flex-start;max-width:100%;padding:12px 14px;margin:0;
            border-radius:14px 14px 14px 4px;border:1px solid #E3DCCE;
            background:#fff;color:#0F2B26;overflow-wrap:anywhere;white-space:pre-wrap;
            font-size:14px;line-height:1.6;
        }
        .rsa-concierge-bubble.rsa-concierge-user {
            align-self:flex-end;max-width:86%;background:#1E433B;color:#fff;
            border:0;border-radius:14px 14px 4px 14px
        }
        .rsa-concierge-prompts,.rsa-concierge-links {display:flex;flex-wrap:wrap;gap:7px}
        .rsa-concierge-prompts button,.rsa-concierge-links button {
            background:#F4EFE6;color:#0F2B26;border:1px solid #B7A678;
            padding:8px 10px;margin:0;border-radius:10px;text-align:left;
            font:600 12px/1.4 Montserrat,Arial,sans-serif;white-space:normal;min-height:38px
        }
        .rsa-concierge-links button {background:#fff;color:#1E433B}
        .rsa-concierge-status {font-size:12px;color:#53665E;margin:0}
        .rsa-concierge-footer {
            display:flex;flex-direction:column;gap:7px;flex-shrink:0;
            padding:12px 14px max(12px,env(safe-area-inset-bottom));
            background:#fff;border-top:1px solid #DDD6C9
        }
        .rsa-concierge-form {display:flex;align-items:flex-end;gap:8px;margin:0}
        .rsa-concierge-input {
            flex:1;min-width:0;resize:none;color:#0F2B26;background:#F4EFE6;
            padding:11px;border:1px solid #C9C1B1;border-radius:12px;min-height:52px;max-height:105px;
            box-sizing:border-box;font:400 16px/1.4 Montserrat,Arial,sans-serif
        }
        .rsa-concierge-send {
            flex-shrink:0;background:#0F2B26;color:#D4AF37;border:1px solid #D4AF37;
            border-radius:12px;min-height:52px;padding:10px 14px;margin:0;font-weight:600;
        }
        .rsa-concierge-send:disabled,.rsa-concierge-prompts button:disabled,.rsa-concierge-tools button:disabled{opacity:.54;cursor:not-allowed}
        .rsa-concierge-tools {display:flex;align-items:center;justify-content:space-between;gap:8px}
        .rsa-concierge-tools button {
            background:transparent;color:#1E433B;min-height:34px;padding:4px 0;margin:0;
            text-decoration:underline;border:0;border-radius:0;font:600 11px/1.4 Montserrat,Arial,sans-serif
        }
        .rsa-concierge-disclaimer {font-size:10px;line-height:1.45;text-align:left;color:#53665E;margin:0}
        @media(max-width:480px) {
            dialog.rsa-concierge-dialog {
                inset:auto 0 0 0;width:100%;max-width:100%;height:84vh;height:84dvh;
                max-height:100dvh;border-radius:20px 20px 0 0;
            }
            .rsa-concierge-top {padding:13px 12px}
            .rsa-concierge-log {padding:13px}
            .rsa-concierge-title {font-size:18px}
        }
        @media(max-width:360px) {
            .rsa-concierge-launch {right:8px;padding:8px;font-size:11px;gap:4px}
            .rsa-concierge-launch .rsa-concierge-spark {font-size:15px}
        }
        @media(max-height:450px) {
            dialog.rsa-concierge-dialog {height:95dvh;max-height:95dvh}
            .rsa-concierge-top {padding:8px 12px}
            .rsa-concierge-footer {gap:3px;padding:6px 10px}
        }
    `;
    document.head.append(style);
}

function removeConciergeLauncher() {
    if (conciergeLauncher) conciergeLauncher.remove();
    conciergeLauncher = null;
    if (conciergeHeader) {
        conciergeHeader.classList.remove('rsa-concierge-header');
        conciergeHeader.style.position = conciergeOldPosition;
    }
    conciergeHeader = null;
    conciergeOldPosition = '';
}

function closeConciergeDialog() {
    const d = conciergeDialog;
    conciergeDialog = null;
    conciergeView = null;
    if (d) {
        if (d.open) d.close();
        d.remove();
    }
}

function clearConcierge(hideLauncher = false) {
    conciergeEpoch++;
    if (conciergeController) conciergeController.abort();
    conciergeController = null;
    conciergePending = null;
    conciergeMessages = [];
    conciergeContext = '';
    closeConciergeDialog();
    if (hideLauncher) removeConciergeLauncher();
}

function syncConcierge() {
    if (!portal || isExpired(portal)) {clearConcierge(true);return;}
    installConciergeStyles();
    const context = (owner ? 'owner:' : 'guest:') + portal.property.slug + ':' + String(hasCheckedIn());
    if (context !== conciergeContext) {
        clearConcierge(false);
        conciergeContext = context;
    }
    if (conciergeLauncher?.isConnected) return;
    const button = el('button',null,'rsa-concierge-launch');
    button.id = 'rsa-concierge-launch';
    button.type = 'button';
    button.setAttribute('aria-haspopup','dialog');
    button.setAttribute('aria-label','Open RSAinn AI Guest Concierge');
    const spark = el('span','\u2726','rsa-concierge-spark');
    spark.setAttribute('aria-hidden','true');
    button.append(spark,el('span','AI Concierge'));
    button.onclick = openConcierge;
    const header = document.querySelector('header');
    if (header) {
        conciergeHeader = header;
        conciergeOldPosition = header.style.position;
        if (getComputedStyle(header).position === 'static') header.style.position = 'relative';
        header.classList.add('rsa-concierge-header');
        header.append(button);
    } else {
        button.classList.add('rsa-concierge-fallback');
        document.body.append(button);
    }
    conciergeLauncher = button;
}

function conciergeRouteValid(route) {
    if (!route || !portal || isExpired(portal) || typeof route.key !== 'string'
        || typeof route.tab !== 'string' || !['home','stay','info','explore'].includes(route.tab)) return false;
    const found = portal.sections.some(s => s.tab === route.tab && s.section_key === route.key && s.visible !== false);
    if (!found) return false;
    if (!hasCheckedIn() && !arrivalKeys.includes(route.key) && !['contact','emergency','emergency-info','emergency-information'].includes(route.key)) return false;
    if (route.appliance_id != null) {
        return hasCheckedIn() && route.tab === 'stay' && route.key === 'appliances'
            && availableAppliances().some(a => a.id === route.appliance_id);
    }
    return true;
}

function openConciergeDestination(route) {
    if (!conciergeRouteValid(route)) return;
    closeConciergeDialog();
    if (route.appliance_id) {
        openAppliance(route.appliance_id);
        return;
    }
    if (!hasCheckedIn()) {
        if (arrivalKeys.includes(route.key)) startArrival();
        const target = document.getElementById(route.key === 'contact'
            ? 'arrival-host-assistance' : 'section-' + route.key);
        if (target) {
            if (target.tagName === 'DETAILS') target.open = true;
            target.scrollIntoView({behavior:'smooth',block:'start'});
        }
        return;
    }
    go(route.tab,route.key);
}

function conciergeHostHelp() {
    if (!portal || isExpired(portal)) return;
    closeConciergeDialog();
    if (!hasCheckedIn()) {
        document.getElementById('arrival-host-assistance')?.scrollIntoView({behavior:'smooth',block:'start'});
        return;
    }
    const s = portal.sections.find(s => s.section_key === 'contact');
    if (s) go(s.tab,s.section_key);
    else {
        const p = phone(portal.host?.phone);
        if (/^\+[0-9]{7,15}$/.test(p)) {
            const a = link('Contact host','https://wa.me/' + p.slice(1));
            if (a) {document.body.append(a);a.click();a.remove();}
        } else if (portal.host?.email) {
            const a = link('Email host','mailto:' + portal.host.email);
            if (a) {document.body.append(a);a.click();a.remove();}
        } else {
            go('info');
            main.append(el('p','Host contact details are temporarily unavailable. Please visit rsainn.co.za.'));
        }
    }
}

function paintConcierge() {
    if (!conciergeView || !conciergeDialog?.isConnected) return;
    const {log,input,send,clear} = conciergeView;
    log.replaceChildren();
    const welcome = el('p',
        'Welcome to RSAinn! I can help with questions about your stay. How can I assist you?',
        'rsa-concierge-bubble');
    log.append(welcome);
    if (!conciergeMessages.length) {
        const prompts = el('div',null,'rsa-concierge-prompts');
        const questions = hasCheckedIn()
            ? ['How do I use the braai?','How do I connect to Wi-Fi?','What can we do nearby?','What time is check-out?']
            : ['How do I collect my keys?','What time is check-in?','Where should I park?','How do I contact my host?'];
        for (const question of questions) {
            const b = el('button',question);
            b.type = 'button';
            b.disabled = !!conciergePending;
            b.onclick = () => sendConciergeMessage(question);
            prompts.append(b);
        }
        log.append(prompts);
    }
    for (const entry of conciergeMessages) {
        const bubble = el('p',entry.text,'rsa-concierge-bubble' +
            (entry.role === 'user' ? ' rsa-concierge-user' : ''));
        bubble.setAttribute('aria-label',entry.role === 'user' ? 'Your message' : 'Concierge');
        log.append(bubble);
        const routes = (entry.links || []).filter(conciergeRouteValid);
        if (routes.length) {
            const actions = el('div',null,'rsa-concierge-links');
            for (const route of routes.slice(0,3)) {
                const b = el('button',String(route.label || 'View information').slice(0,100) + ' \u203A');
                b.type = 'button';
                b.onclick = () => openConciergeDestination(route);
                actions.append(b);
            }
            log.append(actions);
        }
    }
    if (conciergePending) {
        const status = el('p','The concierge is checking your question...','rsa-concierge-status');
        status.setAttribute('role','status');
        log.append(status);
    }
    send.disabled = !!conciergePending || !input.value.trim();
    clear.disabled = !!conciergePending;
    log.scrollTop = log.scrollHeight;
}

function openConcierge() {
    if (!portal || isExpired(portal)) return;
    if (confirmationDialog?.isConnected || galleryViewer || main.querySelector('dialog[open]')) return;
    syncConcierge();
    if (conciergeDialog?.open) return;
    const d = el('dialog',null,'rsa-concierge-dialog');
    d.id = 'rsa-concierge-dialog';
    d.setAttribute('aria-labelledby','rsa-concierge-heading');
    const top = el('div',null,'rsa-concierge-top');
    const brand = el('div',null,'rsa-concierge-name');
    const mark = el('span','\u2726','rsa-concierge-mark');
    mark.setAttribute('aria-hidden','true');
    const words = el('div');
    const name = el('h2','RSAinn Concierge','rsa-concierge-title');
    name.id = 'rsa-concierge-heading';
    words.append(name,el('small','YOUR AI GUEST ASSISTANT'));
    brand.append(mark,words);
    const close = el('button','\u00d7','rsa-concierge-close');
    close.type = 'button';
    close.setAttribute('aria-label','Close concierge');
    close.onclick = () => d.close();
    top.append(brand,close);
    const log = el('div',null,'rsa-concierge-log');
    log.setAttribute('role','log');
    log.setAttribute('aria-live','polite');
    const foot = el('div',null,'rsa-concierge-footer');
    const form = el('form',null,'rsa-concierge-form');
    const input = el('textarea',null,'rsa-concierge-input');
    input.placeholder = 'Ask about your stay...';
    input.setAttribute('aria-label','Your question');
    input.rows = 2;
    input.maxLength = 1000;
    input.autocomplete = 'off';
    const send = el('button','Send','rsa-concierge-send');
    send.type = 'submit';
    send.disabled = true;
    form.append(input,send);
    form.onsubmit = e => {
        e.preventDefault();
        const value = input.value.trim();
        if (!value || conciergePending) return;
        input.value = '';
        sendConciergeMessage(value);
    };
    input.addEventListener('input',() => {send.disabled = !!conciergePending || !input.value.trim();});
    input.addEventListener('keydown',e => {
        if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
            e.preventDefault();
            if (!send.disabled) form.requestSubmit();
        }
    });
    const tools = el('div',null,'rsa-concierge-tools');
    const clear = el('button','New chat');
    clear.type = 'button';
    clear.onclick = () => {
        if (conciergePending) return;
        conciergeMessages = [];
        input.value = '';
        paintConcierge();
    };
    const host = el('button','Contact host');
    host.type = 'button';
    host.onclick = conciergeHostHelp;
    tools.append(clear,host);
    foot.append(form,tools,el('small',
        'AI may make mistakes. For urgent help, contact your host or emergency services. Please do not enter passwords or personal details.',
        'rsa-concierge-disclaimer'));
    d.append(top,log,foot);
    d.addEventListener('close',() => {
        const dismissed = conciergeDialog === d;
        if (dismissed) {
            conciergeDialog = null;
            conciergeView = null;
        }
        d.remove();
        if (dismissed && conciergeLauncher?.isConnected) conciergeLauncher.focus({preventScroll:true});
    },{once:true});
    document.body.append(d);
    conciergeDialog = d;
    conciergeView = {log,input,send,clear};
    d.showModal();
    paintConcierge();
    close.focus({preventScroll:true});
}

async function sendConciergeMessage(value) {
    if (!portal || isExpired(portal) || conciergePending) return;
    const message = String(value || '').trim().slice(0,1000);
    if (!message) return;
    const history = conciergeMessages
        .filter(m => m.sendable !== false)
        .slice(-4)
        .map(m => ({role:m.role,text:m.text.slice(0,500)}));
    conciergeMessages.push({role:'user',text:message,links:[]});
    // Keep only a short in-memory transcript; no localStorage or database writes.
    if (conciergeMessages.length > 50) conciergeMessages.splice(0,conciergeMessages.length - 50);
    const epoch = conciergeEpoch;
    const context = conciergeContext;
    const controller = new AbortController();
    conciergeController = controller;
    conciergePending = true;
    const valid = () => epoch === conciergeEpoch && context === conciergeContext && portal && !isExpired(portal);
    const timer = setTimeout(() => controller.abort(),32000);
    paintConcierge();
    try {
        const headers = {'Content-Type':'application/json',apikey:RSAINN_CONFIG.supabaseKey};
        let body = {token,message,history};
        if (owner) {
            const session = check(await db.auth.getSession()).session;
            if (!session?.access_token) throw Error('Staff session unavailable');
            if (!valid()) return;
            headers.Authorization = 'Bearer ' + session.access_token;
            body = {preview:true,property_slug:portal.property.slug,message,history};
        }
        if (!valid()) return;
        const response = await fetch(RSAINN_CONFIG.supabaseUrl + '/functions/v1/portal-concierge',{
            method:'POST',headers,body:JSON.stringify(body),signal:controller.signal,cache:'no-store'
        });
        const result = await response.json();
        if (!valid()) return;
        if (response.status === 403) {
            conciergeMessages.push({role:'assistant',text:'This guest portal may have expired. Please refresh or contact your host.',links:[],sendable:false});
            void load();
        } else if (!response.ok || !result?.success || typeof result.answer !== 'string') {
            conciergeMessages.push({role:'assistant',text:typeof result?.message === 'string'
                ? result.message.slice(0,1000) : 'The concierge is temporarily unavailable. Please contact your host.',
                links:[],sendable:false});
        } else {
            conciergeMessages.push({role:'assistant',text:result.answer.slice(0,2400),
                links:Array.isArray(result.links) ? result.links.filter(conciergeRouteValid).slice(0,3) : []});
        }
    } catch {
        if (valid()) conciergeMessages.push({role:'assistant',
            text:'I could not connect right now. Please try again or contact your host.',links:[],sendable:false});
    } finally {
        clearTimeout(timer);
        if (valid()) {
            conciergePending = null;
            conciergeController = null;
            paintConcierge();
        }
    }
}


/* =========================================
   PORTAL NAVIGATION
   ========================================= */

function go(t, key) {
    if (!portal) return;

    if (isExpired(portal)) {
        showExpiredPortal();
        return;
    }

    if (!hasCheckedIn()) {
        startArrival();
        return;
    }

    closeGalleryViewer();
    galleryOpen = false;
    activeApplianceId = null;
    tab = t;

    render();

    window.scrollTo(0, 0);

    if (key) {
        const d = document.getElementById(
            'section-' + key
        );

        if (d) {
            d.open = true;
            d.scrollIntoView();
        }
    }
}

/* =========================================
   FULL GUEST PORTAL
   ========================================= */

function render() {
    if (!portal) return;

    if (isExpired(portal)) {
        showExpiredPortal();
        return;
    }

    syncConcierge();
    document.title = 'Guest Portal | RSAinn';
    if (galleryOpen) { renderGallery(); return; }

    if (!hasCheckedIn()) {
        activeApplianceId = null;
        renderArrival();
        return;
    }

    if (activeApplianceId && tab === 'stay' && applianceSectionAvailable()) {
        const appliance = availableAppliances().find(a => a.id === activeApplianceId);
        if (appliance) {
            main.replaceChildren();
            nav.hidden = false;
            renderNavigation();
            renderApplianceGuide(appliance);
            return;
        }
    }
    activeApplianceId = null;

    main.replaceChildren();
    nav.replaceChildren();

    nav.hidden = false;

    const p = portal.property;
    const g = portal.guest;

    if (owner) {
        const staff = el('article', null, 'panel');

        staff.append(
            el('strong', 'Staff preview \u2014 sample guest')
        );

        addLink(
            staff,
            'Staff administration',
            new URL('admin.html', location.href).href
        );

        main.append(staff);
    }

    if (tab === 'home') {


        const hero = el('article');

        welcomeImage(main);

        hero.append(
            el('h2', 'Your coastal getaway awaits'),

            el(
                'p',
                g.personalised_message ||
                'Welcome to RSAinn. Enjoy your stay on the South Coast.'
            ),

            bookingDates(g)
        );

        main.append(hero);

        const grid = el('div', null, 'grid');

        for (
            const [label, t, k] of [
                ['Check-in guide', 'stay', 'check-in'],
                ['Directions', 'stay', 'directions'],
                ['Wi-Fi', 'info', 'wifi'],
                ['Contact host', 'info', 'contact'],
                ['Explore', 'explore'],
                ['Check-out', 'stay', 'check-out']
            ]
        ) {
            const b = el('button', label);

            b.onclick = () => go(t, k);

            grid.append(b);
        }

        main.append(grid);

        if (portal.sections.some(s => s.tab === 'home' && s.section_key === 'gallery')) main.append(galleryPanel());

        for (
            const s of portal.sections.filter(
                s =>
                    s.tab === 'home' &&
                    !['welcome', 'gallery']
                        .includes(s.section_key)
            )
        ) {
            main.append(section(s));
        }

    } else {
        main.append(
            el('h1', {
                stay: 'Your stay',
                explore: 'Explore the South Coast',
                info: 'Useful information'
            }[tab])
        );

        for (
            const s of portal.sections.filter(
                s => s.tab === tab
            )
        ) {
            main.append(section(s));
        }
    }

    const promo = el('article', null, 'promo');

    promo.append(
        el('h2', 'Discover more with RSAinn'),
        el('p', 'Plan your next South Coast escape.')
    );

    addLink(
        promo,
        'Visit rsainn.co.za',
        'https://rsainn.co.za'
    );

    main.append(promo);
    appendWeatherCredit();

    renderNavigation();
}

/* =========================================
   PERMANENT STAFF PREVIEW
   ========================================= */

async function preview() {
    const user = check(
        await db.auth.getUser()
    ).user;

    if (!user) {
        throw Error(
            'Sign in to the staff portal first.'
        );
    }

    const staff = check(
        await db
            .from('staff_profiles')
            .select('active')
            .eq('user_id', user.id)
            .maybeSingle()
    );

    if (!staff?.active) {
        throw Error('Staff access required.');
    }

    const p = check(
        await db
            .from('properties')
            .select('*')
            .eq('slug', RSAINN_CONFIG.defaultProperty)
            .single()
    );

    const [sections, gallery, attractions] =
        await Promise.all(
            [
                'portal_sections',
                'property_gallery',
                'local_attractions'
            ].map(
                t => db
                    .from(t)
                    .select('*')
                    .eq('property_id', p.id)
                    .eq('visible', true)
                    .order('sort_order')
                    .then(check)
            )
        );

    const [hero, appliances] = await Promise.all([
        db.rpc('get_daily_property_hero', {p_property_id:p.id}).then(check),
        previewAppliances(p.id)
    ]);
    return {
        success: true,
        hero,
        property: p,

        guest: {
            first_name: 'Sample guest',
            check_in_time: p.check_in_time,
            check_out_time: p.check_out_time,
            check_in_status: 'confirmed',
            personalised_message:
                'This is your permanent staff preview.'
        },

        host: {
            name: p.host_name,
            phone: p.host_phone,
            email: p.host_email
        },

        sections,
        gallery,
        attractions,
        appliances
    };
}

/* =========================================
   EXPIRED GUEST PORTAL LANDING PAGE
   ========================================= */

function showExpiredPortal() {
    clearConcierge(true);
    closeGalleryViewer();
    closeConfirmation();

    galleryOpen = false;
    activeApplianceId = null;
    clearWeather();
    portal = null;
    rawSnapshot = '';
    mediaGeneration++;
    mediaCache.clear();
    tab = 'home';
    arrivalStarted = false;

    nav.hidden = true;
    nav.replaceChildren();

    main.replaceChildren();

    document.title = 'Thank you for staying | RSAinn';

    const card = el('article', null, 'panel');

    card.style.textAlign = 'center';
    card.style.padding = '32px 20px';
    card.style.maxWidth = '600px';
    card.style.margin = '20px auto';

    const brand = el('h1', 'RSAinn');

    brand.style.color = '#D4AF37';
    brand.style.fontSize = '36px';
    brand.style.marginBottom = '8px';

    const tagline = el(
        'p',
        'YOUR COASTAL GETAWAY'
    );

    tagline.style.letterSpacing = '2px';
    tagline.style.fontSize = '12px';

    card.append(
        brand,
        tagline,

        el(
            'h2',
            'Thank you for staying with us!'
        ),

        el(
            'p',
            'We hope you enjoyed your stay and created wonderful memories on the South Coast.'
        ),

        el(
            'p',
            'Your personalised guest portal has now expired, but we would love to welcome you back again soon.'
        )
    );

    const actions = el('div');

    actions.style.display = 'grid';
    actions.style.gap = '12px';
    actions.style.margin = '28px 0';

    addLink(
        actions,
        '\u2605 Leave us a review',
        'https://g.page/r/CQaT1bSjSBAHEAE/review'
    );

    addLink(
        actions,
        'Contact us on WhatsApp',
        'https://wa.me/27678908034'
    );

    addLink(
        actions,
        'Book your next stay',
        'https://rsainn.co.za'
    );

    addLink(
        actions,
        'Email us',
        'mailto:info@rsainn.co.za'
    );

    for (const a of actions.querySelectorAll('a')) {
        a.style.display = 'block';
        a.style.textAlign = 'center';
        a.style.padding = '14px 16px';
        a.style.borderRadius = '10px';
        a.style.background = '#0F2B26';
        a.style.color = '#D4AF37';
        a.style.textDecoration = 'none';
        a.style.fontWeight = '600';
    }

    card.append(
        actions,

        el(
            'p',
            'We look forward to welcoming you back!'
        ),

        el('p', 'Warm regards,'),

        el('strong', 'The RSAinn Team')
    );

    main.append(card);
}

/* =========================================
   ERROR HANDLING
   ========================================= */

function fail(message) {
    clearConcierge(true);
    closeGalleryViewer();
    closeConfirmation();

    if (
        !owner &&
        message === 'Your guest portal has expired.'
    ) {
        showExpiredPortal();
        return;
    }

    galleryOpen = false;
    activeApplianceId = null;
    clearWeather();
    portal = null;
    rawSnapshot = '';
    mediaGeneration++;
    mediaCache.clear();

    nav.hidden = true;
    nav.replaceChildren();

    main.replaceChildren(
        el('h1', 'Guest portal'),
        el('p', message)
    );

    if (owner) {
        addLink(
            main,
            'Staff sign in',
            new URL('admin.html', location.href).href
        );
    }
}

/* =========================================
   LOAD AND UPDATE GUEST PORTAL
   ========================================= */

async function load() {
    const greetingNode = main.querySelector('.hero-greeting');
    if (greetingNode && portal) greetingNode.textContent = greeting();
    if (busy || confirming) return;
    void refreshWeather();

    busy = true;

    try {
        if (
            !owner &&
            !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
                .test(token || '')
        ) {
            fail(
                'Please open your personalised guest link.'
            );

            return;
        }

        const data = owner
            ? await preview()
            : check(
                await db.rpc(
                    'get_guest_portal',
                    { p_token: token }
                )
            );

        if (!data?.success) {
            fail(
                data?.message ||
                'This guest link is unavailable.'
            );

            return;
        }

        if (isExpired(data)) {
            showExpiredPortal();
            return;
        }

        const snapshot = JSON.stringify(data);
        if (snapshot !== rawSnapshot || !portal) {
            rawSnapshot = snapshot;
            mediaGeneration++;
            mediaCache.clear();
            const open = [
                ...main.querySelectorAll('details[open]')
            ].map(d => d.id);

            const previouslyCheckedIn =
                hasCheckedIn();

            if (portal && portal.property.slug !== data.property.slug) clearWeather();
            portal = data;

            if (
                !previouslyCheckedIn &&
                hasCheckedIn()
            ) {
                closeConfirmation();

                arrivalStarted = false;
                tab = 'home';
            }

            render();

            for (const id of open) {
                const d = document.getElementById(id);

                if (d) {
                    d.open = true;
                }
            }
        }

    } catch (e) {
        console.warn('Portal load failed:', e);

        if (isExpired(portal)) {
            showExpiredPortal();
            return;
        }

        if (portal) return; // Keep the last valid view during transient network errors.

        fail(
            owner
                ? 'Unable to open staff preview. Sign in and try again.'
                : 'Unable to load your portal. Please reconnect and refresh.'
        );

    } finally {
        busy = false;
    }
}

/* =========================================
   PRIVATE MEDIA RETRIEVAL
   ========================================= */

async function resolveMedia(data, scope, key) {
    const cacheKey = scope + ':' + (key || '');
    const cached = mediaCache.get(cacheKey);
    if (cached && cached.until > Date.now()) return cached.result;
    const generation = mediaGeneration;
    let urls = {}, extra = [];
    if (owner) {
        const selected = scope === 'section'
            ? data.sections.filter(s => s.section_key === key) : [];
        if (selected.length) {
            extra = check(await db.from('section_images').select('*')
                .in('section_id', selected.map(s => s.id))
                .eq('visible', true).order('sort_order'));
        }
        const cats = {beaches:['beach','beaches'],restaurants:['restaurant','restaurants'],activities:['activity','activities'],attractions:['attraction','attractions'],shopping:['shopping','shop']};
        const appliance = scope === 'appliance'
            ? applianceRows(data.appliances).find(a => a.id === key) : null;
        if (scope === 'appliance' && !appliance) throw Error('Appliance unavailable');
        const rows = scope === 'appliance' ? [appliance, ...applianceRows(appliance.instructions), ...applianceRows(appliance.images)] :
            scope === 'hero' ? [data.hero].filter(Boolean) : scope === 'gallery' ? data.gallery : [
            ...selected, ...data.attractions.filter(a => (cats[key] || []).includes(String(a.category).toLowerCase()))
        ];
        let paths = [...new Set(rows.map(r => r.image_url).filter(u => u?.startsWith('private:')).map(u => u.slice(8)).concat(extra.map(r => r.storage_path)))];
        if (scope === 'appliance') {
            paths = paths.filter(path => typeof path === 'string' && path.startsWith(data.property.id + '/')
                && !path.includes('..') && !path.includes('\\'));
        }
        for (let n = 0; n < paths.length; n += 100) {
            const signed = check(await db.storage.from('portal-media').createSignedUrls(paths.slice(n,n+100),120));
            for (const item of signed || []) if (item.path && item.signedUrl && !item.error) urls[item.path] = item.signedUrl;
        }
    } else {
        const r = await fetch(RSAINN_CONFIG.supabaseUrl + '/functions/v1/portal-media', {
            method: 'POST',
            headers: {'Content-Type':'application/json','apikey':RSAINN_CONFIG.supabaseKey},
            body: JSON.stringify(scope === 'appliance'
                ? {token, scope, appliance_id:key}
                : {token, scope, section_key:key})
        });
        if (!r.ok) throw Error('Media unavailable');
        ({urls, extra} = await r.json());
    }
    const result = {urls, extra};
    if (generation === mediaGeneration && portal && !isExpired(portal)) {
        mediaCache.set(cacheKey, {result, until: Math.min(Date.now()+90000, owner ? Infinity : Date.parse(data.expires_at))});
    }
    return result;
}

/* =========================================
   AUTOMATIC UPDATES AND EXPIRY
   ========================================= */

load();

setInterval(() => {
    if (isExpired(portal)) {
        showExpiredPortal();
    }

    if (!document.hidden && !confirming) {
        load();
    }
}, 15000);

setInterval(() => {
    if (isExpired(portal)) {
        showExpiredPortal();
    }
}, 1000);

document.addEventListener(
    'visibilitychange',
    () => {
        if (!document.hidden) {
            if (isExpired(portal)) {
                showExpiredPortal();
            }

            if (!confirming) {
                load();
            }
        }
    }
);

window.addEventListener(
    'hashchange',
    () => location.reload()
);
/* Update the stay countdown every second */

setInterval(() => {

    if (portal && !isExpired(portal)) {
        updateStayStatus();
    }

}, 1000);

function renderEmergencyInformation(root) {

    const container = el('div');

    Object.assign(container.style, {
        display: 'grid',
        gap: '14px',
        marginTop: '16px'
    });

    function card(title, background, color) {

        const panel = el('div');

        Object.assign(panel.style, {
            background: background || '#FFFFFF',
            color: color || '#0F2B26',
            padding: '18px',
            borderRadius: '18px',
            border: '1px solid #D9DED9',
            display: 'grid',
            gap: '10px',
            boxSizing: 'border-box'
        });

        const heading = el('strong', title);

        heading.style.fontSize = '18px';

        panel.append(heading);

        container.append(panel);

        return panel;
    }

    function action(label, url, background, color) {

        const a = el('a', label);

        a.href = url;

        Object.assign(a.style, {
            display: 'block',
            padding: '14px',
            background: background || '#1E433B',
            color: color || '#FFFFFF',
            borderRadius: '12px',
            textDecoration: 'none',
            textAlign: 'center',
            fontWeight: '600',
            boxSizing: 'border-box'
        });

        if (url.startsWith('https://')) {
            a.target = '_blank';
            a.rel = 'noopener noreferrer';
        }

        return a;
    }

    function directions(query) {

        return action(
            'Get directions',
            'https://www.google.com/maps/search/?api=1&query='
            + encodeURIComponent(query)
        );
    }

    // LIFE-THREATENING EMERGENCY

    const emergency = card(
        'Life-threatening emergency',
        '#FCE8E6',
        '#A51D20'
    );

    emergency.style.borderColor = '#D99A96';

    emergency.append(
        el('p', '112 - Emergency number from a mobile phone.'),
        action('Call 112', 'tel:112', '#B91C1C')
    );

    // PROPERTY ADDRESS

   const address =
    'Driftsands - Unit 108, 79 Colin Street, ' +
    'Uvongo Main Beach, KwaZulu-Natal, South Africa';
const property = card(
    'Your current accommodation',
    '#0F2B26',
    '#F4EFE6'
);
  const propertyName = el(
    'strong',
    'Driftsands - Unit 108'
);

Object.assign(propertyName.style, {
    color: '#D4AF37',
    display: 'block',
    fontSize: '18px',
    margin: '0 0 6px 0'
});

const addressBlock = el('div');

Object.assign(addressBlock.style, {
    display: 'block',
    lineHeight: '1.5',
    margin: '0',
    padding: '0',
    whiteSpace: 'pre-line'
});

addressBlock.textContent =
    '79 Colin Street\n' +
    'Uvongo Main Beach\n' +
    'KwaZulu-Natal, South Africa';

const addressGroup = el('div');

addressGroup.append(
    propertyName,
    addressBlock
);

const addressNote = el(
    'p',
    'Provide this address and your unit number ' +
    'when requesting emergency assistance.'
);

Object.assign(addressNote.style, {
    margin: '4px 0',
    fontSize: '14px',
    lineHeight: '1.5'
});

property.append(
    addressGroup,
    addressNote
);

    const copy = el('button', 'Copy property address');

    copy.type = 'button';

    Object.assign(copy.style, {
        background: '#1E433B',
        color: '#FFFFFF',
        padding: '14px',
        borderRadius: '12px'
    });

    copy.onclick = async () => {

        try {

            await navigator.clipboard.writeText(address);

            copy.textContent = 'Address copied';

        } catch {

            window.prompt('Copy this address:', address);

        }

    };

    property.append(
        copy,
        directions(address)
    );

    // HOSPITAL

    const hospital = card('Shelly Beach Hospital');

    hospital.append(
        el('p', 'Hospital and emergency medical care.'),
        el('p', 'Flamingo Road, Shelly Beach'),
        action('Call +27 87 087 6115', 'tel:+27870876115'),
        directions('Shelly Beach Hospital, South Africa')
    );

    // AMBULANCE

    const ambulance = card('Netcare 911');

    ambulance.append(
        el(
            'p',
            '24-hour emergency medical response ' +
            'and ambulance service.'
        ),
        action('Call 082 911', 'tel:082911')
    );

    // POLICE

    const police = card('SAPS Margate Police Station');

    police.append(
        el('p', 'Margate, KwaZulu-Natal'),
        action('Call 10111', 'tel:10111'),
        action('Call local station', 'tel:+27393129800'),
        directions('SAPS Margate Police Station, South Africa')
    );

    // PHARMACY

    const pharmacy = card('Uvongo Pharmacy');

    pharmacy.append(
        el('p', 'Marine Drive, Uvongo'),
        directions('Uvongo Pharmacy, South Africa')
    );

    // PROPERTY EMERGENCY

    const assistance = card(
        'RSAinn Property Emergency',
        '#0F2B26',
        '#F4EFE6'
    );

    assistance.append(
        el(
            'p',
            'For urgent property-related assistance, ' +
            'including access problems, security concerns, ' +
            'water supply issues and electrical problems.'
        ),
        el(
            'p',
            'For life-threatening emergencies, call 112 first.'
        )
    );

    // Reuse existing host contact functionality.
    // This preserves personalised host contact overrides.

    contact(assistance);

    root.append(container);

}
