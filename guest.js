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
const mediaInflight = new Map();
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

function image(root, url, alt, options = {}) {
    if (typeof url !== 'string' || !url) return;
    const i = el('img');
    i.alt = alt || '';
    i.loading = options.eager ? 'eager' : 'lazy';
    i.decoding = 'async';
    if (options.priority) i.fetchPriority = options.priority;
    i.referrerPolicy = 'no-referrer';
    if (url.startsWith('private:')) {
        i.dataset.mediaPath = url.slice(8);
        i.hidden = true;
        root.append(i);
        return;
    }
    try {
        const u = new URL(url, location.href);
        if (u.protocol !== 'https:' && u.origin !== location.origin) return;
        i.src = u.href;
        root.append(i);
    } catch {}
}

function bindMedia(root, scope, key, photoAnchor = null, variant = 'display') {
    let running = false;
    let complete = false;
    const hydrate = async () => {
        if (running || complete || !root.isConnected || !portal) return;
        running = true;
        const generation = mediaGeneration;
        const data = portal;
        try {
            const result = await resolveMedia(data, scope, key, variant);
            if (!root.isConnected || generation !== mediaGeneration || !portal || isExpired(portal)) return;
            for (const img of root.querySelectorAll('img[data-media-path]')) {
                const url = result.urls[img.dataset.mediaPath];
                if (url) {
                    img.addEventListener('error', async () => {
                        if (!img.isConnected || !portal || isExpired(portal)) return;
                        try {
                            // A broken/stale derivative must never hide the original.
                            const fresh = await resolveMedia(portal, scope, key, 'original', true);
                            if (img.isConnected && generation === mediaGeneration && portal && !isExpired(portal) && fresh.urls[img.dataset.mediaPath]) img.src = fresh.urls[img.dataset.mediaPath];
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
                    image(figure, 'private:' + r.storage_path, r.caption);
                    const photo = figure.querySelector('img');
                    if (photo) {
                        // Reserve a modest placeholder to make native lazy loading useful.
                        photo.style.aspectRatio='4 / 3';
                        photo.style.objectFit='contain';
                        photo.addEventListener('load',()=>{photo.style.aspectRatio='';photo.style.objectFit='';},{once:true});
                        photo.addEventListener('error',async()=>{
                            if(!photo.isConnected || generation!==mediaGeneration || !portal || isExpired(portal))return;
                            try {
                                const fresh=await resolveMedia(portal,scope,key,'original',true);
                                if(photo.isConnected && generation===mediaGeneration && portal && !isExpired(portal) && fresh.urls[r.storage_path])photo.src=fresh.urls[r.storage_path];
                            }catch{}
                        },{once:true});
                        photo.src=url;photo.hidden=false;
                    }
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
    root.append(el('small','Data retrieved: '+new Intl.DateTimeFormat('en-GB',{timeZone:'Africa/Johannesburg',dateStyle:'medium',timeStyle:'short'}).format(new Date(state.fetched_at))+' SAST'+(state.stale || Date.now() >= Date.parse(state.expires_at) ? ' (cached)' : ''),'weather-note'),el('small','Check local warnings and lifeguard advice before swimming or outdoor activities.','weather-note'));
    root.append(weatherProviderNotice());
}

function paintWeather() {
    paintWeatherDetails();
    const pill = main.querySelector('.hero-weather');
    if (!pill) return;
    const state = weatherState;
    const w = state?.weather;
    if (!portal || isExpired(portal) || state?.slug !== portal.property.slug ||
        !Number.isFinite(w?.current?.temperature) ||
        Date.now() - Date.parse(state.fetched_at) > 60 * 60 * 1000) {
        pill.hidden = true;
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
    pill.title = `${w.current.condition || 'Weather'} \u00b7 Today's rain probability`;
    pill.hidden = false;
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
            text: hasCheckedIn() ? 'Check-out today \u00b7 View instructions \u203a' : 'Departure day \u00b7 Contact your host if needed'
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
    if (h?.image_url) image(frame,h.image_url,h.alt_text||h.title,{eager:true,priority:'high'});
    const photo = frame.querySelector('img');
    if (photo) { photo.loading = 'eager'; photo.fetchPriority = 'high'; }
    const overlay = el('div', null, 'hero-overlay');
    overlay.append(el('small', 'YOUR SOUTH COAST ESCAPE'), el('h1', greeting(), 'hero-greeting'), el('p', portal.property.name + (portal.property.name === 'Driftsands 108' ? ' \u2013 Uvongo Beach' : '')));
    frame.append(overlay);
    const checkedIn = hasCheckedIn();
    const weatherAvailable = checkedIn && portal.sections.some(s => s.tab === 'info' && s.section_key === 'weather');
    const clickable = weatherAvailable || !checkedIn;
    const pill = el(clickable ? 'button' : 'div', null, 'hero-weather');
    if (clickable) {
        pill.type = 'button';
        pill.onclick = () => {
            if (!portal || isExpired(portal)) return;
            if (hasCheckedIn()) go('info', 'weather');
            else showArrivalWeather();
        };
        pill.setAttribute('aria-label', 'Open weather forecast');
    }
    pill.hidden = true;
    frame.append(pill);
    root.append(frame);
    appendStayStatus(root);
    queueMicrotask(refreshWeather);
    if (h?.image_url) bindMedia(frame, 'hero');
}
/* =========================================
   WEATHER ATTRIBUTION & RSAINN FOOTER
   ========================================= */
const RSA_WEATHER_DISCLAIMER = 'Weather is provided for general information only. Forecasts and conditions are uncertain and may be inaccurate for your location or time. Do not rely on them alone for personal safety, aviation, marine navigation, emergency planning or other safety-critical decisions. Consult official meteorological services and relevant authorities.';

function weatherProviderNotice() {
    const notice = el('aside', null, 'rsa-weather-notice');
    notice.setAttribute('aria-label', 'Weather data source and forecast notice');
    notice.append(
        el('strong', 'Weather data by WeatherAPI.com'),
        el('p', RSA_WEATHER_DISCLAIMER)
    );
    return notice;
}

// Before check-in, the guest may view only the same weather information
// already available from the Home badge. The Info tab remains locked.
function showArrivalWeather() {
    if (!portal || isExpired(portal) || hasCheckedIn() ||
        main.querySelector('.rsa-weather-dialog')) return;
    const dialog = el('dialog', null, 'rsa-weather-dialog');
    dialog.setAttribute('aria-label', 'Local Weather');
    const close = el('button', 'Close', 'rsa-weather-dialog-close');
    close.type = 'button';
    close.onclick = () => dialog.close();
    dialog.addEventListener('close', () => dialog.remove(), {once:true});
    dialog.append(
        el('h2', 'Local Weather'),
        el('div', 'Loading weather...', 'weather-details'),
        close
    );
    main.append(dialog);
    dialog.showModal();
    paintWeatherDetails();
    void refreshWeather();
}

function installRSAinnFooterStyles() {
    if (document.getElementById('rsa-footer-styles')) return;
    const style = el('style');
    style.id = 'rsa-footer-styles';
    style.textContent = `
        .rsa-weather-notice {
            margin:10px 0; color:inherit; font-size:12px; line-height:1.5; text-align:left;
        }
        .rsa-weather-notice strong {display:block;font-size:12px;font-weight:600}
        .rsa-weather-notice p {margin:4px 0 0;font-size:12px;line-height:1.5;color:inherit}
        dialog.rsa-weather-dialog {
            box-sizing:border-box; margin:auto; text-align:left;
            width:calc(100% - 32px); max-width:390px; max-height:80vh;
            overflow-y:auto; padding:20px; border:1px solid #b49542;
            border-radius:14px; background:#f4efe6; color:#0f2b26;
            box-shadow:0 16px 50px #0006; color-scheme:light;
        }
        dialog.rsa-weather-dialog:not([open]) {display:none}
        dialog.rsa-weather-dialog::backdrop {background:#0008}
        .rsa-weather-dialog h2 {margin:0 0 10px;font-size:21px;color:inherit}
        .rsa-weather-dialog .rsa-weather-notice,
        .rsa-weather-dialog .rsa-weather-notice p {font-size:12px;line-height:1.55}
        .rsa-weather-dialog .rsa-weather-dialog-close {
            display:block; width:100%; margin:14px 0 0; padding:11px 12px;
            background:#0f2b26; color:#f4efe6; border:0; border-radius:9px;
        }
        footer.rsa-brand-footer {
            box-sizing:border-box; margin:22px 0 8px; padding:10px 0 6px;
            border:0; border-top:1px solid #b4954275; border-radius:0;
            background:transparent; box-shadow:none; color:inherit; text-align:center;
        }
        .rsa-brand-footer .rsa-footer-links {
            display:grid; grid-template-columns:repeat(6,minmax(0,1fr));
            align-items:center; gap:0 4px; margin:0 auto; padding:0;
            max-width:560px;
        }
        .rsa-brand-footer .rsa-footer-link {
            grid-column:span 2;
            display:flex; align-items:center; justify-content:center;
            min-height:38px; min-width:0; padding:5px 3px; margin:0;
            color:inherit; background:transparent; border:0; box-shadow:none;
            font-size:12px; font-weight:500; line-height:1.35; text-align:center;
            text-decoration:underline; text-underline-offset:3px;
            text-decoration-color:#b4954280; overflow-wrap:anywhere;
        }
        .rsa-brand-footer .rsa-footer-link:nth-child(4) {grid-column:2 / span 2}
        .rsa-brand-footer .rsa-footer-link:nth-child(5) {grid-column:4 / span 2}
        .rsa-brand-footer .rsa-footer-link:hover,
        .rsa-brand-footer .rsa-footer-link:focus-visible {text-decoration-color:currentColor}
        .rsa-brand-footer .rsa-footer-copy {
            margin:8px 0 0; color:inherit; font-size:11px; line-height:1.45; font-weight:400;
        }
        @media (min-width:640px) {
            .rsa-brand-footer .rsa-footer-links {grid-template-columns:repeat(5,minmax(0,1fr));max-width:700px}
            .rsa-brand-footer .rsa-footer-link,
            .rsa-brand-footer .rsa-footer-link:nth-child(4),
            .rsa-brand-footer .rsa-footer-link:nth-child(5) {grid-column:auto}
        }
    `;
    document.head.append(style);
}

function appendRSAinnFooter() {
    installRSAinnFooterStyles();
    const footer = el('footer', null, 'rsa-brand-footer');
    footer.setAttribute('aria-label', 'RSAinn Holiday Getaways');
    const links = el('div', null, 'rsa-footer-links');
    for (const [label, url] of [
        ['Website', 'https://rsainn.co.za/'],
        ['WhatsApp', 'https://wa.me/27678908034'],
        ['Email', 'mailto:info@rsainn.co.za'],
        ['Facebook', 'https://www.facebook.com/share/1G4zHQCf89/'],
        ['Instagram', 'https://www.instagram.com/_rsainn_/']
    ]) {
        const a = link(label, url);
        if (a) {
            a.className = 'rsa-footer-link';
            links.append(a);
        }
    }
    footer.append(links, el('p', '\u00a9 ' + new Date().getFullYear() + ' RSAinn Holiday Getaways', 'rsa-footer-copy'));
    if (!owner) {
        const privacy=el('p','Portal usage is recorded to improve guest support. ','rsa-footer-copy');
        const policy=link('Privacy notice',new URL('policies/privacy-popia.html',location.href).href);
        if(policy){
            Object.assign(policy.style,{fontSize:'inherit',color:'inherit',textDecoration:'underline',display:'inline',padding:'0',margin:'0',background:'transparent',border:'0'});
            privacy.append(policy);
        }
        footer.append(privacy);
    }
    main.append(footer);
    paintWeather();
}
function galleryPanel() {
    const s = portal.sections.find(s => s.tab === 'home' && s.section_key === 'gallery');
    return styledButton(s?.title || 'Property Gallery', () => navigatePortalView(() => {
        galleryOpen = true; activeApplianceId = null;
    }));
}
let galleryViewer = null;
let galleryThumbCleanup = null;
function closeGalleryViewer() {
    if (galleryViewer) galleryViewer.close();
    if(galleryThumbCleanup){galleryThumbCleanup();galleryThumbCleanup=null;}
}
function installNavigationStyles() {
    if (document.getElementById('rsa-navigation-styles')) return;
    const style = el('style');
    style.id = 'rsa-navigation-styles';
    style.textContent = `
        #nav.rsa-guest-navigation {
            box-sizing:border-box;
            background:linear-gradient(180deg,#14342e 0%,#0f2b26 100%);
            border-top:1px solid rgba(212,175,55,.65);
            box-shadow:0 -5px 20px rgba(15,43,38,.16);
            gap:5px;
            padding:7px max(8px,env(safe-area-inset-right,0px)) calc(7px + env(safe-area-inset-bottom,0px)) max(8px,env(safe-area-inset-left,0px));
            align-items:stretch;
        }
        #nav.rsa-guest-navigation[hidden] {display:none!important}
        #nav.rsa-guest-navigation .rsa-nav-button {
            box-sizing:border-box;
            display:flex; flex:1 1 0; min-width:0; max-width:190px;
            flex-direction:column; align-items:center; justify-content:center; gap:4px;
            min-height:62px; margin:0; padding:6px 3px;
            border:1px solid transparent; border-radius:14px;
            background:transparent; color:#f4efe6; box-shadow:none;
            font:600 clamp(11px,3.2vw,13px)/1.25 Montserrat,Arial,sans-serif;
            cursor:pointer; -webkit-tap-highlight-color:transparent;
            transition:background-color .15s ease,color .15s ease,border-color .15s ease;
        }
        #nav.rsa-guest-navigation .rsa-nav-icon {
            display:block; width:25px; height:25px; flex:none; overflow:visible;
        }
        #nav.rsa-guest-navigation .rsa-nav-label {
            display:block; font:inherit; color:inherit; white-space:nowrap;
        }
        #nav.rsa-guest-navigation .rsa-nav-button[aria-current="page"] {
            background:#1e433b; color:#efd17a; border:1px solid rgba(212,175,55,.62);
            box-shadow:inset 0 1px 0 rgba(244,239,230,.08);
        }
        #nav.rsa-guest-navigation .rsa-nav-button:focus-visible {
            outline:2px solid #efd17a; outline-offset:2px;
        }
        @media(hover:hover) {
            #nav.rsa-guest-navigation .rsa-nav-button:not([aria-current="page"]):hover {
                background:rgba(244,239,230,.09); color:#fff;
            }
        }
        @media(prefers-reduced-motion:reduce) {
            #nav.rsa-guest-navigation .rsa-nav-button {transition:none}
        }
    `;
    document.head.append(style);
}

function navigationIcon(key) {
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('class', 'rsa-nav-icon');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '1.7');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('focusable', 'false');
    const icons = {
        home: [
            'M3 10.5 12 3l9 7.5',
            'M5.5 9v11.5h13V9',
            'M10 20.5v-7h4v7'
        ],
        stay: [
            'M5 11V5.5A1.5 1.5 0 0 1 6.5 4h11A1.5 1.5 0 0 1 19 5.5V11',
            'M8 11V8a1 1 0 0 1 1-1h2a1 1 0 0 1 1 1v3M12 8a1 1 0 0 1 1-1h2a1 1 0 0 1 1 1v3',
            'M4.5 11h15c.83 0 1.5.67 1.5 1.5V18H3v-5.5c0-.83.67-1.5 1.5-1.5ZM3 15.5h18M4.5 18v2M19.5 18v2'
        ],
        explore: [
            'M12 2.8a9.2 9.2 0 1 0 0 18.4 9.2 9.2 0 0 0 0-18.4Z',
            'm15.8 8.2-2.2 5.4-5.4 2.2 2.2-5.4 5.4-2.2Z'
        ],
        info: [
            'M12 2.8a9.2 9.2 0 1 0 0 18.4 9.2 9.2 0 0 0 0-18.4Z',
            'M12 10.8v5.5M12 7.5v.2'
        ]
    };
    for (const d of icons[key]) {
        const path = document.createElementNS(ns, 'path');
        path.setAttribute('d', d);
        svg.append(path);
    }
    return svg;
}

function renderNavigation() {
    installNavigationStyles();
    nav.classList.add('rsa-guest-navigation');
    nav.setAttribute('aria-label', 'Guest portal navigation');
    nav.replaceChildren();
    for (const [t, label] of [
        ['home', 'Home'], ['stay', 'Stay'],
        ['explore', 'Explore'], ['info', 'Info']
    ]) {
        const b = el('button', null, 'rsa-nav-button');
        b.type = 'button';
        b.append(navigationIcon(t), el('span', label, 'rsa-nav-label'));
        b.setAttribute('aria-current', tab === t ? 'page' : 'false');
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
    back.onclick = () => navigatePortalView(() => { galleryOpen = false; tab = 'home'; });
    heading.append(back, el('h1', 'Gallery'));
    main.append(heading);
    const status = el('p', 'Loading photographs\u2026', 'muted');
    const photos = el('div', null, 'gallery-photos');
    main.append(status, photos);
    const generation = mediaGeneration;
    const data = portal;
    const valid = () => photos.isConnected && generation === mediaGeneration && portal && !isExpired(portal);
    const pending = new Map();
    function getMedia(variant='thumb',force = false) {
        if (!valid()) return Promise.reject(Error('Gallery unavailable'));
        if (pending.has(variant)) return pending.get(variant);
        const task=resolveMedia(data,'section','gallery',variant,force).finally(()=>pending.delete(variant));
        pending.set(variant,task);
        return task;
    }
    let items = [];
    // Explicit viewport scheduling prevents a browser from opening dozens of
    // large downloads at once when a gallery contains many photographs.
    const queued=[];
    let active=0, cancelled=false;
    const jobs=new Map(), timers=new Set();
    const observer=typeof IntersectionObserver==='function' ? new IntersectionObserver(entries=>{
        for(const entry of entries){
            if(!entry.isIntersecting)continue;
            const job=jobs.get(entry.target);
            observer.unobserve(entry.target);jobs.delete(entry.target);
            if(job)queued.push(job);
        }
        pumpThumbnails();
    },{rootMargin:'220px 0px',threshold:0.01}) : null;
    galleryThumbCleanup=()=>{
        cancelled=true;observer?.disconnect();queued.length=0;jobs.clear();
        for(const timer of timers)clearTimeout(timer);timers.clear();
    };
    function pumpThumbnails(){
        while(!cancelled && valid() && active<4 && queued.length){
            const job=queued.shift();if(!job.img.isConnected)continue;
            active++;void loadThumbnail(job);
        }
    }
    async function loadThumbnail({img,row}){
        let finished=false,timer=null;
        const finish=()=>{
            if(finished)return;finished=true;
            if(timer!==null){clearTimeout(timer);timers.delete(timer);}
            active=Math.max(0,active-1);pumpThumbnails();
        };
        try {
            const result=await getMedia('thumb');
            if(cancelled||!valid()||!img.isConnected){finish();return;}
            const url=result.urls[row.storage_path];
            if(!url){finish();return;}
            let retried=false;
            img.addEventListener('load',finish,{once:true});
            const retry=async()=>{
                if(retried||cancelled||!valid()||!img.isConnected){finish();return;}
                retried=true;
                try {
                    // Re-sign current original if a thumbnail is missing or broken.
                    const fresh=await getMedia('original',true);
                    if(cancelled||!valid()||!img.isConnected||!fresh.urls[row.storage_path]){finish();return;}
                    img.src=fresh.urls[row.storage_path];
                }catch{finish();}
            };
            img.addEventListener('error',retry);
            img.loading='eager';img.src=url;
            timer=setTimeout(finish,25000);timers.add(timer);
            if(img.complete&&img.naturalWidth)finish();
        }catch{finish();}
    }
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
                const result = await getMedia('original');
                if (!valid() || !d.open || seq !== serial) return;
                const url = result.urls[item.storage_path];
                if (!url) throw Error('Photograph unavailable');
                photo.onerror = async () => {
                    photo.onerror = null;
                    try {
                        const fresh = await getMedia('original',true);
                        if (valid() && d.open && seq === serial && fresh.urls[item.storage_path]) photo.src = fresh.urls[item.storage_path];
                    } catch {}
                };
                photo.src = url;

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
            const result=await getMedia('thumb');
            if (!valid()) return;
            items=(result.extra||[]).filter(r=>result.urls[r.storage_path]);
            status.textContent=items.length ? `${items.length} photographs \u00b7 Tap to enlarge` : 'No photographs are available yet.';
            items.forEach((r,i)=>{
                const b=el('button',null,'gallery-thumb'); b.type='button';
                b.setAttribute('aria-label',`Open photograph ${i+1}${r.caption ? ': '+r.caption : ''}`);
                const img=el('img'); img.alt=r.caption||`Property photograph ${i+1}`; img.loading='lazy'; img.decoding='async'; img.referrerPolicy='no-referrer';
                img.style.aspectRatio='1 / 1';img.style.objectFit='cover';
                b.append(img); b.onclick=()=>openViewer(i,b);
                const card=el('figure',null,'gallery-card');
                card.append(b);
                if(r.caption) card.append(el('figcaption',r.caption));
                photos.append(card);
                if(observer){
                    const job={img,row:r};
                    if(i<4)queued.push(job);
                    else{jobs.set(b,job);observer.observe(b);}
                }else{
                    // Older browsers use normal lazy loading with original fallback.
                    img.addEventListener('error',async()=>{
                        try {const fresh=await getMedia('original',true);if(valid()&&img.isConnected&&fresh.urls[r.storage_path])img.src=fresh.urls[r.storage_path];}catch{}
                    },{once:true});
                    img.src=result.urls[r.storage_path];
                }
            });
            pumpThumbnails();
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
    navigatePortalView(() => {
        galleryOpen = false;
        activeApplianceId = id;
        tab = 'stay';
    },null,true);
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
    if (hero) {img.loading = 'eager';img.fetchPriority='high';}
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
    const originalPath=source.dataset.mediaPath;
    if(originalPath)void resolveMedia(portal,'appliance',applianceId,'original').then(result=>{
        if(valid()&&result.urls[originalPath])enlarged.src=result.urls[originalPath];
    }).catch(()=>{});
    enlarged.onerror = async () => {
        enlarged.onerror = null;
        if (!valid()) return;
        const path = source.dataset.mediaPath;
        if (path) {
            try {
                const fresh = await resolveMedia(portal,'appliance',applianceId,'original',true);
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

/* =========================================
   PREMIUM GUEST WI-FI
   ========================================= */

function installWifiStyles() {
    if (document.getElementById('rsa-wifi-styles')) return;
    const style = el('style');
    style.id = 'rsa-wifi-styles';
    style.textContent = `
        .rsa-wifi {
            color-scheme:dark; color:#f4efe6;
            background:linear-gradient(145deg,#183c33 0%,#0f2b26 55%,#091e19 100%);
            border:1px solid #d4af3770; border-radius:16px;
            margin:16px 0 2px; padding:clamp(14px,4vw,22px);
            box-shadow:0 10px 26px #071d1724; overflow:hidden;
        }
        .rsa-wifi-head {display:flex;align-items:center;gap:13px;margin:0 0 18px}
        .rsa-wifi-icon {
            position:relative;flex:0 0 52px;height:52px;
            border:1px solid #d4af3785;border-radius:14px;background:#d4af3712;color:#e2c575
        }
        .rsa-wifi-icon span {
            position:absolute;left:50%;transform:translateX(-50%);
            border:2px solid transparent;border-top-color:currentColor;border-radius:50%;
        }
        .rsa-wifi-icon span:nth-child(1){width:37px;height:37px;top:12px}
        .rsa-wifi-icon span:nth-child(2){width:25px;height:25px;top:19px}
        .rsa-wifi-icon span:nth-child(3){width:13px;height:13px;top:26px}
        .rsa-wifi-icon span:nth-child(4){width:5px;height:5px;top:34px;border:0;background:currentColor}
        .rsa-wifi h2 {font-size:clamp(20px,5vw,25px);color:#f4efe6;margin:0 0 3px;line-height:1.2;font-weight:600}
        .rsa-wifi p {color:#e0e9e3;margin:0;font:400 12px/1.55 Montserrat,Arial,sans-serif}
        .rsa-wifi-fields {display:grid;gap:9px}
        .rsa-wifi-field {
            display:grid;grid-template-columns:minmax(0,1fr) auto;gap:10px;align-items:center;
            padding:12px;background:#ffffff0a;border:1px solid #ffffff25;border-radius:11px;
        }
        .rsa-wifi-label {color:#e2c575;font:600 10px/1.4 Montserrat,Arial,sans-serif;letter-spacing:1.2px;text-transform:uppercase;margin-bottom:4px}
        .rsa-wifi-value {
            display:block;color:#fff;font:600 clamp(13px,3.6vw,17px)/1.45 Montserrat,Arial,sans-serif;
            overflow-wrap:anywhere;white-space:pre-wrap;user-select:all;-webkit-user-select:all;
        }
        .rsa-wifi button.rsa-wifi-copy,.rsa-wifi button.rsa-wifi-toggle {
            border:1px solid #d4af378c;color:#f0d68c;background:#173b32;
            margin:0;min-height:42px;padding:9px 12px;border-radius:9px;
            text-align:center;font:600 12px/1.4 Montserrat,Arial,sans-serif;cursor:pointer;
        }
        .rsa-wifi button.rsa-wifi-copy:active {background:#d4af37;color:#0f2b26}
        .rsa-wifi button.rsa-wifi-toggle {
            display:block;width:100%;margin-top:14px;min-height:46px;
            background:linear-gradient(115deg,#e6cc87,#d4af37);color:#102b25;border-color:#d4af37;
        }
        .rsa-wifi-qr {text-align:center;padding:16px 8px 0}
        .rsa-wifi-qr canvas {
            display:block;width:min(100%,190px);height:auto;aspect-ratio:1;
            margin:0 auto 10px;color-scheme:light;background:white;
            border-radius:5px;image-rendering:pixelated;
        }
        .rsa-wifi-status {color:#f0d68c;font:500 12px/1.5 Montserrat,Arial,sans-serif;margin-top:10px}
        .rsa-wifi-status:empty {display:none}
        .rsa-wifi [hidden] {display:none!important}
        @media(max-width:350px){
            .rsa-wifi-field{gap:7px;padding:10px}
            .rsa-wifi button.rsa-wifi-copy{padding:8px 9px}
        }
    `;
    document.head.append(style);
}

// Wi-Fi barcode payload (WPA/WPA2-Personal). Escape field delimiters.
function wifiQrPayload(network, password) {
    const escape = value => String(value).replace(/[\\;,:"]/g, '\\$&');
    return 'WIFI:T:WPA;S:' + escape(network) + ';P:' + escape(password) + ';;';
}

function drawWifiQr(canvas, network, password) {
    const qr = createWifiQrEncoder();
    const bytes = new TextEncoder().encode(wifiQrPayload(network, password));
    // The bundled byte-mode encoder takes a byte string.
    const barcode = new qr.QRCode(0, qr.errorLevel.M);
    barcode.addData(Array.from(bytes, b => String.fromCharCode(b)).join(''));
    // ECI 26 explicitly identifies UTF-8 for non-ASCII Wi-Fi credentials.
    if (bytes.some(b => b > 127)) {
        barcode.dataList.unshift({mode: 7, write: buffer => buffer.put(26, 8)});
    }
    barcode.make();
    const count = barcode.getModuleCount();
    const scale = 8, quiet = 4;
    canvas.width = canvas.height = (count + quiet * 2) * scale;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('QR canvas unavailable');
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.fillStyle = '#000000';
    for (let row = 0; row < count; row++) {
        for (let col = 0; col < count; col++) {
            if (barcode.isDark(row, col)) {
                context.fillRect((col + quiet) * scale, (row + quiet) * scale, scale, scale);
            }
        }
    }
}

function renderWifiCard(root, property) {
    if (!hasCheckedIn() || isExpired(portal)) return;
    installWifiStyles();

    const card = el('div', null, 'rsa-wifi');
    const head = el('div', null, 'rsa-wifi-head');
    const icon = el('div', null, 'rsa-wifi-icon');
    icon.setAttribute('aria-hidden', 'true');
    for (let i = 0; i < 4; i++) icon.append(el('span'));
    const title = el('div');
    title.append(el('h2', 'Stay connected'), el('p', 'Your accommodation Wi-Fi'));
    head.append(icon, title);
    card.append(head);

    const network = String(property?.wifi_name ?? '');
    const password = String(property?.wifi_password ?? '');

    if (!network) {
        card.append(el('p', 'Wi-Fi details are not available yet. Please contact your host.'));
        root.append(card);
        return;
    }

    const fields = el('div', null, 'rsa-wifi-fields');
    const status = el('div', null, 'rsa-wifi-status');
    status.setAttribute('role', 'status');
    status.setAttribute('aria-live', 'polite');

    function authorized() {
        if (isExpired(portal)) {
            showExpiredPortal();
            return false;
        }
        return hasCheckedIn() && root.isConnected;
    }

    function addField(label, value) {
        const field = el('div', null, 'rsa-wifi-field');
        const details = el('div');
        details.append(el('div', label, 'rsa-wifi-label'), el('span', value, 'rsa-wifi-value'));
        const copy = el('button', 'Copy', 'rsa-wifi-copy');
        copy.type = 'button';
        copy.setAttribute('aria-label', 'Copy ' + label.toLowerCase());
        let timer;
        copy.onclick = async () => {
            if (!authorized()) return;
            try {
                await navigator.clipboard.writeText(value);
                if (!authorized()) return;
                status.textContent = label + ' copied to clipboard.';
                copy.textContent = 'Copied';
                clearTimeout(timer);
                timer = setTimeout(() => {
                    copy.textContent = 'Copy';
                    if (status.textContent === label + ' copied to clipboard.') status.textContent = '';
                }, 2500);
            } catch {
                if (authorized()) status.textContent = 'Please press and hold the value to copy it manually.';
            }
        };
        field.append(details, copy);
        fields.append(field);
    }

    addField('Network', network);
    if (password) addField('Password', password);
    card.append(fields);

    if (password) {
        const toggle = el('button', 'Show Wi-Fi QR code', 'rsa-wifi-toggle');
        toggle.type = 'button';
        const qrPanel = el('div', null, 'rsa-wifi-qr');
        qrPanel.id = 'rsa-wifi-connection-qr';
        qrPanel.hidden = true;
        toggle.setAttribute('aria-controls', qrPanel.id);
        toggle.setAttribute('aria-expanded', 'false');
        toggle.onclick = () => {
            if (!authorized()) return;
            if (!qrPanel.hidden) {
                qrPanel.hidden = true;
                qrPanel.replaceChildren();
                toggle.textContent = 'Show Wi-Fi QR code';
                toggle.setAttribute('aria-expanded', 'false');
                return;
            }
            try {
                const canvas = el('canvas');
                canvas.setAttribute('role', 'img');
                canvas.setAttribute('aria-label', 'Wi-Fi connection QR code');
                drawWifiQr(canvas, network, password);
                qrPanel.replaceChildren(canvas, el('p', 'Scan with the camera on another device to connect.'));
                qrPanel.hidden = false;
                toggle.textContent = 'Hide Wi-Fi QR code';
                toggle.setAttribute('aria-expanded', 'true');
                status.textContent = '';
            } catch {
                qrPanel.replaceChildren();
                status.textContent = 'QR code unavailable. You can still copy your Wi-Fi details above.';
            }
        };
        // Discard the QR image when the accordion is closed.
        root.addEventListener('toggle', () => {
            if (!root.open) {
                qrPanel.hidden = true;
                qrPanel.replaceChildren();
                toggle.textContent = 'Show Wi-Fi QR code';
                toggle.setAttribute('aria-expanded', 'false');
                status.textContent = '';
            }
        });
        card.append(toggle, qrPanel);
    } else {
        card.append(el('p', 'Please contact your host if a password is required.'));
    }
    card.append(status);
    root.append(card);
}

// Bundled QRCode for JavaScript by Kazuhiko Arase (2009), MIT license.
// Browser-local CommonJS wrapper for the qrcode-terminal vendored implementation.
// Modified to support UTF-8 ECI segments in capacity checks and data encoding.
// Original copyright and license notices retained. No network dependencies.
/*
MIT License
Copyright (c) 2009 Kazuhiko Arase
Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:
The above copyright notice and this permission notice shall be included in
all copies or substantial portions of the Software.
THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
THE SOFTWARE.
*/
// The containing qrcode-terminal package also includes the following license:
/*

                                 Apache License
                           Version 2.0, January 2004
                        http://www.apache.org/licenses/

   TERMS AND CONDITIONS FOR USE, REPRODUCTION, AND DISTRIBUTION

   1. Definitions.

      "License" shall mean the terms and conditions for use, reproduction,
      and distribution as defined by Sections 1 through 9 of this document.

      "Licensor" shall mean the copyright owner or entity authorized by
      the copyright owner that is granting the License.

      "Legal Entity" shall mean the union of the acting entity and all
      other entities that control, are controlled by, or are under common
      control with that entity. For the purposes of this definition,
      "control" means (i) the power, direct or indirect, to cause the
      direction or management of such entity, whether by contract or
      otherwise, or (ii) ownership of fifty percent (50%) or more of the
      outstanding shares, or (iii) beneficial ownership of such entity.

      "You" (or "Your") shall mean an individual or Legal Entity
      exercising permissions granted by this License.

      "Source" form shall mean the preferred form for making modifications,
      including but not limited to software source code, documentation
      source, and configuration files.

      "Object" form shall mean any form resulting from mechanical
      transformation or translation of a Source form, including but
      not limited to compiled object code, generated documentation,
      and conversions to other media types.

      "Work" shall mean the work of authorship, whether in Source or
      Object form, made available under the License, as indicated by a
      copyright notice that is included in or attached to the work
      (an example is provided in the Appendix below).

      "Derivative Works" shall mean any work, whether in Source or Object
      form, that is based on (or derived from) the Work and for which the
      editorial revisions, annotations, elaborations, or other modifications
      represent, as a whole, an original work of authorship. For the purposes
      of this License, Derivative Works shall not include works that remain
      separable from, or merely link (or bind by name) to the interfaces of,
      the Work and Derivative Works thereof.

      "Contribution" shall mean any work of authorship, including
      the original version of the Work and any modifications or additions
      to that Work or Derivative Works thereof, that is intentionally
      submitted to Licensor for inclusion in the Work by the copyright owner
      or by an individual or Legal Entity authorized to submit on behalf of
      the copyright owner. For the purposes of this definition, "submitted"
      means any form of electronic, verbal, or written communication sent
      to the Licensor or its representatives, including but not limited to
      communication on electronic mailing lists, source code control systems,
      and issue tracking systems that are managed by, or on behalf of, the
      Licensor for the purpose of discussing and improving the Work, but
      excluding communication that is conspicuously marked or otherwise
      designated in writing by the copyright owner as "Not a Contribution."

      "Contributor" shall mean Licensor and any individual or Legal Entity
      on behalf of whom a Contribution has been received by Licensor and
      subsequently incorporated within the Work.

   2. Grant of Copyright License. Subject to the terms and conditions of
      this License, each Contributor hereby grants to You a perpetual,
      worldwide, non-exclusive, no-charge, royalty-free, irrevocable
      copyright license to reproduce, prepare Derivative Works of,
      publicly display, publicly perform, sublicense, and distribute the
      Work and such Derivative Works in Source or Object form.

   3. Grant of Patent License. Subject to the terms and conditions of
      this License, each Contributor hereby grants to You a perpetual,
      worldwide, non-exclusive, no-charge, royalty-free, irrevocable
      (except as stated in this section) patent license to make, have made,
      use, offer to sell, sell, import, and otherwise transfer the Work,
      where such license applies only to those patent claims licensable
      by such Contributor that are necessarily infringed by their
      Contribution(s) alone or by combination of their Contribution(s)
      with the Work to which such Contribution(s) was submitted. If You
      institute patent litigation against any entity (including a
      cross-claim or counterclaim in a lawsuit) alleging that the Work
      or a Contribution incorporated within the Work constitutes direct
      or contributory patent infringement, then any patent licenses
      granted to You under this License for that Work shall terminate
      as of the date such litigation is filed.

   4. Redistribution. You may reproduce and distribute copies of the
      Work or Derivative Works thereof in any medium, with or without
      modifications, and in Source or Object form, provided that You
      meet the following conditions:

      (a) You must give any other recipients of the Work or
          Derivative Works a copy of this License; and

      (b) You must cause any modified files to carry prominent notices
          stating that You changed the files; and

      (c) You must retain, in the Source form of any Derivative Works
          that You distribute, all copyright, patent, trademark, and
          attribution notices from the Source form of the Work,
          excluding those notices that do not pertain to any part of
          the Derivative Works; and

      (d) If the Work includes a "NOTICE" text file as part of its
          distribution, then any Derivative Works that You distribute must
          include a readable copy of the attribution notices contained
          within such NOTICE file, excluding those notices that do not
          pertain to any part of the Derivative Works, in at least one
          of the following places: within a NOTICE text file distributed
          as part of the Derivative Works; within the Source form or
          documentation, if provided along with the Derivative Works; or,
          within a display generated by the Derivative Works, if and
          wherever such third-party notices normally appear. The contents
          of the NOTICE file are for informational purposes only and
          do not modify the License. You may add Your own attribution
          notices within Derivative Works that You distribute, alongside
          or as an addendum to the NOTICE text from the Work, provided
          that such additional attribution notices cannot be construed
          as modifying the License.

      You may add Your own copyright statement to Your modifications and
      may provide additional or different license terms and conditions
      for use, reproduction, or distribution of Your modifications, or
      for any such Derivative Works as a whole, provided Your use,
      reproduction, and distribution of the Work otherwise complies with
      the conditions stated in this License.

   5. Submission of Contributions. Unless You explicitly state otherwise,
      any Contribution intentionally submitted for inclusion in the Work
      by You to the Licensor shall be under the terms and conditions of
      this License, without any additional terms or conditions.
      Notwithstanding the above, nothing herein shall supersede or modify
      the terms of any separate license agreement you may have executed
      with Licensor regarding such Contributions.

   6. Trademarks. This License does not grant permission to use the trade
      names, trademarks, service marks, or product names of the Licensor,
      except as required for reasonable and customary use in describing the
      origin of the Work and reproducing the content of the NOTICE file.

   7. Disclaimer of Warranty. Unless required by applicable law or
      agreed to in writing, Licensor provides the Work (and each
      Contributor provides its Contributions) on an "AS IS" BASIS,
      WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or
      implied, including, without limitation, any warranties or conditions
      of TITLE, NON-INFRINGEMENT, MERCHANTABILITY, or FITNESS FOR A
      PARTICULAR PURPOSE. You are solely responsible for determining the
      appropriateness of using or redistributing the Work and assume any
      risks associated with Your exercise of permissions under this License.

   8. Limitation of Liability. In no event and under no legal theory,
      whether in tort (including negligence), contract, or otherwise,
      unless required by applicable law (such as deliberate and grossly
      negligent acts) or agreed to in writing, shall any Contributor be
      liable to You for damages, including any direct, indirect, special,
      incidental, or consequential damages of any character arising as a
      result of this License or out of the use or inability to use the
      Work (including but not limited to damages for loss of goodwill,
      work stoppage, computer failure or malfunction, or any and all
      other commercial damages or losses), even if such Contributor
      has been advised of the possibility of such damages.

   9. Accepting Warranty or Additional Liability. While redistributing
      the Work or Derivative Works thereof, You may choose to offer,
      and charge a fee for, acceptance of support, warranty, indemnity,
      or other liability obligations and/or rights consistent with this
      License. However, in accepting such obligations, You may act only
      on Your own behalf and on Your sole responsibility, not on behalf
      of any other Contributor, and only if You agree to indemnify,
      defend, and hold each Contributor harmless for any liability
      incurred by, or claims asserted against, such Contributor by reason
      of your accepting any such warranty or additional liability.

   END OF TERMS AND CONDITIONS

   APPENDIX: How to apply the Apache License to your work.

      To apply the Apache License to your work, attach the following
      boilerplate notice, with the fields enclosed by brackets "[]"
      replaced with your own identifying information. (Don't include
      the brackets!)  The text should be enclosed in the appropriate
      comment syntax for the file format. We also recommend that a
      file or class name and description of purpose be included on the
      same "printed page" as the copyright notice for easier
      identification within third-party archives.

   Copyright [yyyy] [name of copyright owner]

   Licensed under the Apache License, Version 2.0 (the "License");
   you may not use this file except in compliance with the License.
   You may obtain a copy of the License at

       http://www.apache.org/licenses/LICENSE-2.0

   Unless required by applicable law or agreed to in writing, software
   distributed under the License is distributed on an "AS IS" BASIS,
   WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
   See the License for the specific language governing permissions and
   limitations under the License.

==============================================================
This product also include the following software:
==============================================================

 QRCode for JavaScript

 Copyright (c) 2009 Kazuhiko Arase

 URL: http://www.d-project.com/

 Licensed under the MIT license:
   http://www.opensource.org/licenses/mit-license.php

 The word "QR Code" is registered trademark of 
 DENSO WAVE INCORPORATED
   http://www.denso-wave.com/qrcode/faqpatent-e.html

Located in ./vendor/QRCode
- project has been modified to work in Node and some refactoring was done for code cleanup

*/
function createWifiQrEncoder() {
    const modules = {
        './QR8bitByte': function(module, exports, require) {
var QRMode = require('./QRMode');

function QR8bitByte(data) {
	this.mode = QRMode.MODE_8BIT_BYTE;
	this.data = data;
}

QR8bitByte.prototype = {

	getLength : function() {
		return this.data.length;
	},
	
	write : function(buffer) {
		for (var i = 0; i < this.data.length; i++) {
			// not JIS ...
			buffer.put(this.data.charCodeAt(i), 8);
		}
	}
};

module.exports = QR8bitByte;

        },
        './QRBitBuffer': function(module, exports, require) {
function QRBitBuffer() {
	this.buffer = [];
	this.length = 0;
}

QRBitBuffer.prototype = {

	get : function(index) {
		var bufIndex = Math.floor(index / 8);
		return ( (this.buffer[bufIndex] >>> (7 - index % 8) ) & 1) == 1;
	},
	
	put : function(num, length) {
		for (var i = 0; i < length; i++) {
			this.putBit( ( (num >>> (length - i - 1) ) & 1) == 1);
		}
	},
	
	getLengthInBits : function() {
		return this.length;
	},
	
	putBit : function(bit) {
	
		var bufIndex = Math.floor(this.length / 8);
		if (this.buffer.length <= bufIndex) {
			this.buffer.push(0);
		}
	
		if (bit) {
			this.buffer[bufIndex] |= (0x80 >>> (this.length % 8) );
		}
	
		this.length++;
	}
};

module.exports = QRBitBuffer;

        },
        './QRErrorCorrectLevel': function(module, exports, require) {
module.exports = {
	L : 1,
	M : 0,
	Q : 3,
	H : 2
};


        },
        './QRMaskPattern': function(module, exports, require) {
module.exports = {
	PATTERN000 : 0,
	PATTERN001 : 1,
	PATTERN010 : 2,
	PATTERN011 : 3,
	PATTERN100 : 4,
	PATTERN101 : 5,
	PATTERN110 : 6,
	PATTERN111 : 7
};

        },
        './QRMath': function(module, exports, require) {
var QRMath = {

	glog : function(n) {
	
		if (n < 1) {
			throw new Error("glog(" + n + ")");
		}
		
		return QRMath.LOG_TABLE[n];
	},
	
	gexp : function(n) {
	
		while (n < 0) {
			n += 255;
		}
	
		while (n >= 256) {
			n -= 255;
		}
	
		return QRMath.EXP_TABLE[n];
	},
	
	EXP_TABLE : new Array(256),
	
	LOG_TABLE : new Array(256)

};
	
for (var i = 0; i < 8; i++) {
	QRMath.EXP_TABLE[i] = 1 << i;
}
for (var i = 8; i < 256; i++) {
	QRMath.EXP_TABLE[i] = QRMath.EXP_TABLE[i - 4]
		^ QRMath.EXP_TABLE[i - 5]
		^ QRMath.EXP_TABLE[i - 6]
		^ QRMath.EXP_TABLE[i - 8];
}
for (var i = 0; i < 255; i++) {
	QRMath.LOG_TABLE[QRMath.EXP_TABLE[i] ] = i;
}

module.exports = QRMath;

        },
        './QRMode': function(module, exports, require) {
module.exports = {
    MODE_NUMBER :       1 << 0,
    MODE_ALPHA_NUM :    1 << 1,
    MODE_8BIT_BYTE :    1 << 2,
    MODE_KANJI :        1 << 3
};

        },
        './QRPolynomial': function(module, exports, require) {
var QRMath = require('./QRMath');

function QRPolynomial(num, shift) {
	if (num.length === undefined) {
		throw new Error(num.length + "/" + shift);
	}

	var offset = 0;

	while (offset < num.length && num[offset] === 0) {
		offset++;
	}

	this.num = new Array(num.length - offset + shift);
	for (var i = 0; i < num.length - offset; i++) {
		this.num[i] = num[i + offset];
	}
}

QRPolynomial.prototype = {

	get : function(index) {
		return this.num[index];
	},
	
	getLength : function() {
		return this.num.length;
	},
	
	multiply : function(e) {
	
		var num = new Array(this.getLength() + e.getLength() - 1);
	
		for (var i = 0; i < this.getLength(); i++) {
			for (var j = 0; j < e.getLength(); j++) {
				num[i + j] ^= QRMath.gexp(QRMath.glog(this.get(i) ) + QRMath.glog(e.get(j) ) );
			}
		}
	
		return new QRPolynomial(num, 0);
	},
	
	mod : function(e) {
	
		if (this.getLength() - e.getLength() < 0) {
			return this;
		}
	
		var ratio = QRMath.glog(this.get(0) ) - QRMath.glog(e.get(0) );
	
		var num = new Array(this.getLength() );
		
		for (var i = 0; i < this.getLength(); i++) {
			num[i] = this.get(i);
		}
		
		for (var x = 0; x < e.getLength(); x++) {
			num[x] ^= QRMath.gexp(QRMath.glog(e.get(x) ) + ratio);
		}
	
		// recursive call
		return new QRPolynomial(num, 0).mod(e);
	}
};

module.exports = QRPolynomial;

        },
        './QRRSBlock': function(module, exports, require) {
var QRErrorCorrectLevel = require('./QRErrorCorrectLevel');

function QRRSBlock(totalCount, dataCount) {
	this.totalCount = totalCount;
	this.dataCount  = dataCount;
}

QRRSBlock.RS_BLOCK_TABLE = [

	// L
	// M
	// Q
	// H

	// 1
	[1, 26, 19],
	[1, 26, 16],
	[1, 26, 13],
	[1, 26, 9],
	
	// 2
	[1, 44, 34],
	[1, 44, 28],
	[1, 44, 22],
	[1, 44, 16],

	// 3
	[1, 70, 55],
	[1, 70, 44],
	[2, 35, 17],
	[2, 35, 13],

	// 4		
	[1, 100, 80],
	[2, 50, 32],
	[2, 50, 24],
	[4, 25, 9],
	
	// 5
	[1, 134, 108],
	[2, 67, 43],
	[2, 33, 15, 2, 34, 16],
	[2, 33, 11, 2, 34, 12],
	
	// 6
	[2, 86, 68],
	[4, 43, 27],
	[4, 43, 19],
	[4, 43, 15],
	
	// 7		
	[2, 98, 78],
	[4, 49, 31],
	[2, 32, 14, 4, 33, 15],
	[4, 39, 13, 1, 40, 14],
	
	// 8
	[2, 121, 97],
	[2, 60, 38, 2, 61, 39],
	[4, 40, 18, 2, 41, 19],
	[4, 40, 14, 2, 41, 15],
	
	// 9
	[2, 146, 116],
	[3, 58, 36, 2, 59, 37],
	[4, 36, 16, 4, 37, 17],
	[4, 36, 12, 4, 37, 13],
	
	// 10		
	[2, 86, 68, 2, 87, 69],
	[4, 69, 43, 1, 70, 44],
	[6, 43, 19, 2, 44, 20],
	[6, 43, 15, 2, 44, 16],

	// 11
	[4, 101, 81],
	[1, 80, 50, 4, 81, 51],
	[4, 50, 22, 4, 51, 23],
	[3, 36, 12, 8, 37, 13],

	// 12
	[2, 116, 92, 2, 117, 93],
	[6, 58, 36, 2, 59, 37],
	[4, 46, 20, 6, 47, 21],
	[7, 42, 14, 4, 43, 15],

	// 13
	[4, 133, 107],
	[8, 59, 37, 1, 60, 38],
	[8, 44, 20, 4, 45, 21],
	[12, 33, 11, 4, 34, 12],

	// 14
	[3, 145, 115, 1, 146, 116],
	[4, 64, 40, 5, 65, 41],
	[11, 36, 16, 5, 37, 17],
	[11, 36, 12, 5, 37, 13],

	// 15
	[5, 109, 87, 1, 110, 88],
	[5, 65, 41, 5, 66, 42],
	[5, 54, 24, 7, 55, 25],
	[11, 36, 12],

	// 16
	[5, 122, 98, 1, 123, 99],
	[7, 73, 45, 3, 74, 46],
	[15, 43, 19, 2, 44, 20],
	[3, 45, 15, 13, 46, 16],

	// 17
	[1, 135, 107, 5, 136, 108],
	[10, 74, 46, 1, 75, 47],
	[1, 50, 22, 15, 51, 23],
	[2, 42, 14, 17, 43, 15],

	// 18
	[5, 150, 120, 1, 151, 121],
	[9, 69, 43, 4, 70, 44],
	[17, 50, 22, 1, 51, 23],
	[2, 42, 14, 19, 43, 15],

	// 19
	[3, 141, 113, 4, 142, 114],
	[3, 70, 44, 11, 71, 45],
	[17, 47, 21, 4, 48, 22],
	[9, 39, 13, 16, 40, 14],

	// 20
	[3, 135, 107, 5, 136, 108],
	[3, 67, 41, 13, 68, 42],
	[15, 54, 24, 5, 55, 25],
	[15, 43, 15, 10, 44, 16],

	// 21
	[4, 144, 116, 4, 145, 117],
	[17, 68, 42],
	[17, 50, 22, 6, 51, 23],
	[19, 46, 16, 6, 47, 17],

	// 22
	[2, 139, 111, 7, 140, 112],
	[17, 74, 46],
	[7, 54, 24, 16, 55, 25],
	[34, 37, 13],

	// 23
	[4, 151, 121, 5, 152, 122],
	[4, 75, 47, 14, 76, 48],
	[11, 54, 24, 14, 55, 25],
	[16, 45, 15, 14, 46, 16],

	// 24
	[6, 147, 117, 4, 148, 118],
	[6, 73, 45, 14, 74, 46],
	[11, 54, 24, 16, 55, 25],
	[30, 46, 16, 2, 47, 17],

	// 25
	[8, 132, 106, 4, 133, 107],
	[8, 75, 47, 13, 76, 48],
	[7, 54, 24, 22, 55, 25],
	[22, 45, 15, 13, 46, 16],

	// 26
	[10, 142, 114, 2, 143, 115],
	[19, 74, 46, 4, 75, 47],
	[28, 50, 22, 6, 51, 23],
	[33, 46, 16, 4, 47, 17],

	// 27
	[8, 152, 122, 4, 153, 123],
	[22, 73, 45, 3, 74, 46],
	[8, 53, 23, 26, 54, 24],
	[12, 45, 15, 28, 46, 16],

	// 28
	[3, 147, 117, 10, 148, 118],
	[3, 73, 45, 23, 74, 46],
	[4, 54, 24, 31, 55, 25],
	[11, 45, 15, 31, 46, 16],

	// 29
	[7, 146, 116, 7, 147, 117],
	[21, 73, 45, 7, 74, 46],
	[1, 53, 23, 37, 54, 24],
	[19, 45, 15, 26, 46, 16],

	// 30
	[5, 145, 115, 10, 146, 116],
	[19, 75, 47, 10, 76, 48],
	[15, 54, 24, 25, 55, 25],
	[23, 45, 15, 25, 46, 16],

	// 31
	[13, 145, 115, 3, 146, 116],
	[2, 74, 46, 29, 75, 47],
	[42, 54, 24, 1, 55, 25],
	[23, 45, 15, 28, 46, 16],

	// 32
	[17, 145, 115],
	[10, 74, 46, 23, 75, 47],
	[10, 54, 24, 35, 55, 25],
	[19, 45, 15, 35, 46, 16],

	// 33
	[17, 145, 115, 1, 146, 116],
	[14, 74, 46, 21, 75, 47],
	[29, 54, 24, 19, 55, 25],
	[11, 45, 15, 46, 46, 16],

	// 34
	[13, 145, 115, 6, 146, 116],
	[14, 74, 46, 23, 75, 47],
	[44, 54, 24, 7, 55, 25],
	[59, 46, 16, 1, 47, 17],

	// 35
	[12, 151, 121, 7, 152, 122],
	[12, 75, 47, 26, 76, 48],
	[39, 54, 24, 14, 55, 25],
	[22, 45, 15, 41, 46, 16],

	// 36
	[6, 151, 121, 14, 152, 122],
	[6, 75, 47, 34, 76, 48],
	[46, 54, 24, 10, 55, 25],
	[2, 45, 15, 64, 46, 16],

	// 37
	[17, 152, 122, 4, 153, 123],
	[29, 74, 46, 14, 75, 47],
	[49, 54, 24, 10, 55, 25],
	[24, 45, 15, 46, 46, 16],

	// 38
	[4, 152, 122, 18, 153, 123],
	[13, 74, 46, 32, 75, 47],
	[48, 54, 24, 14, 55, 25],
	[42, 45, 15, 32, 46, 16],

	// 39
	[20, 147, 117, 4, 148, 118],
	[40, 75, 47, 7, 76, 48],
	[43, 54, 24, 22, 55, 25],
	[10, 45, 15, 67, 46, 16],

	// 40
	[19, 148, 118, 6, 149, 119],
	[18, 75, 47, 31, 76, 48],
	[34, 54, 24, 34, 55, 25],
	[20, 45, 15, 61, 46, 16]
];

QRRSBlock.getRSBlocks = function(typeNumber, errorCorrectLevel) {
	
	var rsBlock = QRRSBlock.getRsBlockTable(typeNumber, errorCorrectLevel);
	
	if (rsBlock === undefined) {
		throw new Error("bad rs block @ typeNumber:" + typeNumber + "/errorCorrectLevel:" + errorCorrectLevel);
	}

	var length = rsBlock.length / 3;
	
	var list = [];
	
	for (var i = 0; i < length; i++) {

		var count = rsBlock[i * 3 + 0];
		var totalCount = rsBlock[i * 3 + 1];
		var dataCount  = rsBlock[i * 3 + 2];

		for (var j = 0; j < count; j++) {
			list.push(new QRRSBlock(totalCount, dataCount) );	
		}
	}
	
	return list;
};

QRRSBlock.getRsBlockTable = function(typeNumber, errorCorrectLevel) {

	switch(errorCorrectLevel) {
	case QRErrorCorrectLevel.L :
		return QRRSBlock.RS_BLOCK_TABLE[(typeNumber - 1) * 4 + 0];
	case QRErrorCorrectLevel.M :
		return QRRSBlock.RS_BLOCK_TABLE[(typeNumber - 1) * 4 + 1];
	case QRErrorCorrectLevel.Q :
		return QRRSBlock.RS_BLOCK_TABLE[(typeNumber - 1) * 4 + 2];
	case QRErrorCorrectLevel.H :
		return QRRSBlock.RS_BLOCK_TABLE[(typeNumber - 1) * 4 + 3];
	default :
		return undefined;
	}
};

module.exports = QRRSBlock;

        },
        './QRUtil': function(module, exports, require) {
var QRMode = require('./QRMode');
var QRPolynomial = require('./QRPolynomial');
var QRMath = require('./QRMath');
var QRMaskPattern = require('./QRMaskPattern');

var QRUtil = {

    PATTERN_POSITION_TABLE : [
        [],
        [6, 18],
        [6, 22],
        [6, 26],
        [6, 30],
        [6, 34],
        [6, 22, 38],
        [6, 24, 42],
        [6, 26, 46],
        [6, 28, 50],
        [6, 30, 54],        
        [6, 32, 58],
        [6, 34, 62],
        [6, 26, 46, 66],
        [6, 26, 48, 70],
        [6, 26, 50, 74],
        [6, 30, 54, 78],
        [6, 30, 56, 82],
        [6, 30, 58, 86],
        [6, 34, 62, 90],
        [6, 28, 50, 72, 94],
        [6, 26, 50, 74, 98],
        [6, 30, 54, 78, 102],
        [6, 28, 54, 80, 106],
        [6, 32, 58, 84, 110],
        [6, 30, 58, 86, 114],
        [6, 34, 62, 90, 118],
        [6, 26, 50, 74, 98, 122],
        [6, 30, 54, 78, 102, 126],
        [6, 26, 52, 78, 104, 130],
        [6, 30, 56, 82, 108, 134],
        [6, 34, 60, 86, 112, 138],
        [6, 30, 58, 86, 114, 142],
        [6, 34, 62, 90, 118, 146],
        [6, 30, 54, 78, 102, 126, 150],
        [6, 24, 50, 76, 102, 128, 154],
        [6, 28, 54, 80, 106, 132, 158],
        [6, 32, 58, 84, 110, 136, 162],
        [6, 26, 54, 82, 110, 138, 166],
        [6, 30, 58, 86, 114, 142, 170]
    ],

    G15 : (1 << 10) | (1 << 8) | (1 << 5) | (1 << 4) | (1 << 2) | (1 << 1) | (1 << 0),
    G18 : (1 << 12) | (1 << 11) | (1 << 10) | (1 << 9) | (1 << 8) | (1 << 5) | (1 << 2) | (1 << 0),
    G15_MASK : (1 << 14) | (1 << 12) | (1 << 10)    | (1 << 4) | (1 << 1),

    getBCHTypeInfo : function(data) {
        var d = data << 10;
        while (QRUtil.getBCHDigit(d) - QRUtil.getBCHDigit(QRUtil.G15) >= 0) {
            d ^= (QRUtil.G15 << (QRUtil.getBCHDigit(d) - QRUtil.getBCHDigit(QRUtil.G15) ) );    
        }
        return ( (data << 10) | d) ^ QRUtil.G15_MASK;
    },

    getBCHTypeNumber : function(data) {
        var d = data << 12;
        while (QRUtil.getBCHDigit(d) - QRUtil.getBCHDigit(QRUtil.G18) >= 0) {
            d ^= (QRUtil.G18 << (QRUtil.getBCHDigit(d) - QRUtil.getBCHDigit(QRUtil.G18) ) );    
        }
        return (data << 12) | d;
    },

    getBCHDigit : function(data) {

        var digit = 0;

        while (data !== 0) {
            digit++;
            data >>>= 1;
        }

        return digit;
    },

    getPatternPosition : function(typeNumber) {
        return QRUtil.PATTERN_POSITION_TABLE[typeNumber - 1];
    },

    getMask : function(maskPattern, i, j) {
        
        switch (maskPattern) {
            
        case QRMaskPattern.PATTERN000 : return (i + j) % 2 === 0;
        case QRMaskPattern.PATTERN001 : return i % 2 === 0;
        case QRMaskPattern.PATTERN010 : return j % 3 === 0;
        case QRMaskPattern.PATTERN011 : return (i + j) % 3 === 0;
        case QRMaskPattern.PATTERN100 : return (Math.floor(i / 2) + Math.floor(j / 3) ) % 2 === 0;
        case QRMaskPattern.PATTERN101 : return (i * j) % 2 + (i * j) % 3 === 0;
        case QRMaskPattern.PATTERN110 : return ( (i * j) % 2 + (i * j) % 3) % 2 === 0;
        case QRMaskPattern.PATTERN111 : return ( (i * j) % 3 + (i + j) % 2) % 2 === 0;

        default :
            throw new Error("bad maskPattern:" + maskPattern);
        }
    },

    getErrorCorrectPolynomial : function(errorCorrectLength) {

        var a = new QRPolynomial([1], 0);

        for (var i = 0; i < errorCorrectLength; i++) {
            a = a.multiply(new QRPolynomial([1, QRMath.gexp(i)], 0) );
        }

        return a;
    },

    getLengthInBits : function(mode, type) {

        if (1 <= type && type < 10) {

            // 1 - 9

            switch(mode) {
            case QRMode.MODE_NUMBER     : return 10;
            case QRMode.MODE_ALPHA_NUM  : return 9;
            case QRMode.MODE_8BIT_BYTE  : return 8;
            case QRMode.MODE_KANJI      : return 8;
            default :
                throw new Error("mode:" + mode);
            }

        } else if (type < 27) {

            // 10 - 26

            switch(mode) {
            case QRMode.MODE_NUMBER     : return 12;
            case QRMode.MODE_ALPHA_NUM  : return 11;
            case QRMode.MODE_8BIT_BYTE  : return 16;
            case QRMode.MODE_KANJI      : return 10;
            default :
                throw new Error("mode:" + mode);
            }

        } else if (type < 41) {

            // 27 - 40

            switch(mode) {
            case QRMode.MODE_NUMBER     : return 14;
            case QRMode.MODE_ALPHA_NUM  : return 13;
            case QRMode.MODE_8BIT_BYTE  : return 16;
            case QRMode.MODE_KANJI      : return 12;
            default :
                throw new Error("mode:" + mode);
            }

        } else {
            throw new Error("type:" + type);
        }
    },

    getLostPoint : function(qrCode) {
        
        var moduleCount = qrCode.getModuleCount();
        var lostPoint = 0;
        var row = 0; 
        var col = 0;

        
        // LEVEL1
        
        for (row = 0; row < moduleCount; row++) {

            for (col = 0; col < moduleCount; col++) {

                var sameCount = 0;
                var dark = qrCode.isDark(row, col);

                for (var r = -1; r <= 1; r++) {

                    if (row + r < 0 || moduleCount <= row + r) {
                        continue;
                    }

                    for (var c = -1; c <= 1; c++) {

                        if (col + c < 0 || moduleCount <= col + c) {
                            continue;
                        }

                        if (r === 0 && c === 0) {
                            continue;
                        }

                        if (dark === qrCode.isDark(row + r, col + c) ) {
                            sameCount++;
                        }
                    }
                }

                if (sameCount > 5) {
                    lostPoint += (3 + sameCount - 5);
                }
            }
        }

        // LEVEL2

        for (row = 0; row < moduleCount - 1; row++) {
            for (col = 0; col < moduleCount - 1; col++) {
                var count = 0;
                if (qrCode.isDark(row,     col    ) ) count++;
                if (qrCode.isDark(row + 1, col    ) ) count++;
                if (qrCode.isDark(row,     col + 1) ) count++;
                if (qrCode.isDark(row + 1, col + 1) ) count++;
                if (count === 0 || count === 4) {
                    lostPoint += 3;
                }
            }
        }

        // LEVEL3

        for (row = 0; row < moduleCount; row++) {
            for (col = 0; col < moduleCount - 6; col++) {
                if (qrCode.isDark(row, col) && 
                        !qrCode.isDark(row, col + 1) && 
                         qrCode.isDark(row, col + 2) && 
                         qrCode.isDark(row, col + 3) && 
                         qrCode.isDark(row, col + 4) && 
                        !qrCode.isDark(row, col + 5) && 
                         qrCode.isDark(row, col + 6) ) {
                    lostPoint += 40;
                }
            }
        }

        for (col = 0; col < moduleCount; col++) {
            for (row = 0; row < moduleCount - 6; row++) {
                if (qrCode.isDark(row, col) &&
                        !qrCode.isDark(row + 1, col) &&
                         qrCode.isDark(row + 2, col) &&
                         qrCode.isDark(row + 3, col) &&
                         qrCode.isDark(row + 4, col) &&
                        !qrCode.isDark(row + 5, col) &&
                         qrCode.isDark(row + 6, col) ) {
                    lostPoint += 40;
                }
            }
        }

        // LEVEL4
        
        var darkCount = 0;

        for (col = 0; col < moduleCount; col++) {
            for (row = 0; row < moduleCount; row++) {
                if (qrCode.isDark(row, col) ) {
                    darkCount++;
                }
            }
        }
        
        var ratio = Math.abs(100 * darkCount / moduleCount / moduleCount - 50) / 5;
        lostPoint += ratio * 10;

        return lostPoint;       
    }

};

module.exports = QRUtil;

        },
        './index': function(module, exports, require) {
//---------------------------------------------------------------------
// QRCode for JavaScript
//
// Copyright (c) 2009 Kazuhiko Arase
//
// URL: http://www.d-project.com/
//
// Licensed under the MIT license:
//   http://www.opensource.org/licenses/mit-license.php
//
// The word "QR Code" is registered trademark of 
// DENSO WAVE INCORPORATED
//   http://www.denso-wave.com/qrcode/faqpatent-e.html
//
//---------------------------------------------------------------------
// Modified to work in node for this project (and some refactoring)
//---------------------------------------------------------------------

var QR8bitByte = require('./QR8bitByte');
var QRUtil = require('./QRUtil');
var QRPolynomial = require('./QRPolynomial');
var QRRSBlock = require('./QRRSBlock');
var QRBitBuffer = require('./QRBitBuffer');

function QRCode(typeNumber, errorCorrectLevel) {
	this.typeNumber = typeNumber;
	this.errorCorrectLevel = errorCorrectLevel;
	this.modules = null;
	this.moduleCount = 0;
	this.dataCache = null;
	this.dataList = [];
}

QRCode.prototype = {
	
	addData : function(data) {
		var newData = new QR8bitByte(data);
		this.dataList.push(newData);
		this.dataCache = null;
	},
	
	isDark : function(row, col) {
		if (row < 0 || this.moduleCount <= row || col < 0 || this.moduleCount <= col) {
			throw new Error(row + "," + col);
		}
		return this.modules[row][col];
	},

	getModuleCount : function() {
		return this.moduleCount;
	},
	
	make : function() {
		// Calculate automatically typeNumber if provided is < 1
		if (this.typeNumber < 1 ){
			var typeNumber = 1;
			for (typeNumber = 1; typeNumber < 40; typeNumber++) {
				var rsBlocks = QRRSBlock.getRSBlocks(typeNumber, this.errorCorrectLevel);

				var buffer = new QRBitBuffer();
				var totalDataCount = 0;
				for (var i = 0; i < rsBlocks.length; i++) {
					totalDataCount += rsBlocks[i].dataCount;
				}

				for (var x = 0; x < this.dataList.length; x++) {
					var data = this.dataList[x];
					buffer.put(data.mode, 4);
					if (data.mode !== 7) buffer.put(data.getLength(), QRUtil.getLengthInBits(data.mode, typeNumber) );
					data.write(buffer);
				}
				if (buffer.getLengthInBits() <= totalDataCount * 8)
					break;
			}
			this.typeNumber = typeNumber;
		}
		this.makeImpl(false, this.getBestMaskPattern() );
	},
	
	makeImpl : function(test, maskPattern) {
		
		this.moduleCount = this.typeNumber * 4 + 17;
		this.modules = new Array(this.moduleCount);
		
		for (var row = 0; row < this.moduleCount; row++) {
			
			this.modules[row] = new Array(this.moduleCount);
			
			for (var col = 0; col < this.moduleCount; col++) {
				this.modules[row][col] = null;//(col + row) % 3;
			}
		}
	
		this.setupPositionProbePattern(0, 0);
		this.setupPositionProbePattern(this.moduleCount - 7, 0);
		this.setupPositionProbePattern(0, this.moduleCount - 7);
		this.setupPositionAdjustPattern();
		this.setupTimingPattern();
		this.setupTypeInfo(test, maskPattern);
		
		if (this.typeNumber >= 7) {
			this.setupTypeNumber(test);
		}
	
		if (this.dataCache === null) {
			this.dataCache = QRCode.createData(this.typeNumber, this.errorCorrectLevel, this.dataList);
		}
	
		this.mapData(this.dataCache, maskPattern);
	},

	setupPositionProbePattern : function(row, col)  {
		
		for (var r = -1; r <= 7; r++) {
			
			if (row + r <= -1 || this.moduleCount <= row + r) continue;
			
			for (var c = -1; c <= 7; c++) {
				
				if (col + c <= -1 || this.moduleCount <= col + c) continue;
				
				if ( (0 <= r && r <= 6 && (c === 0 || c === 6) ) || 
                     (0 <= c && c <= 6 && (r === 0 || r === 6) ) || 
                     (2 <= r && r <= 4 && 2 <= c && c <= 4) ) {
					this.modules[row + r][col + c] = true;
				} else {
					this.modules[row + r][col + c] = false;
				}
			}		
		}		
	},
	
	getBestMaskPattern : function() {
	
		var minLostPoint = 0;
		var pattern = 0;
	
		for (var i = 0; i < 8; i++) {
			
			this.makeImpl(true, i);
	
			var lostPoint = QRUtil.getLostPoint(this);
	
			if (i === 0 || minLostPoint >  lostPoint) {
				minLostPoint = lostPoint;
				pattern = i;
			}
		}
	
		return pattern;
	},
	
	createMovieClip : function(target_mc, instance_name, depth) {
	
		var qr_mc = target_mc.createEmptyMovieClip(instance_name, depth);
		var cs = 1;
	
		this.make();

		for (var row = 0; row < this.modules.length; row++) {
			
			var y = row * cs;
			
			for (var col = 0; col < this.modules[row].length; col++) {
	
				var x = col * cs;
				var dark = this.modules[row][col];
			
				if (dark) {
					qr_mc.beginFill(0, 100);
					qr_mc.moveTo(x, y);
					qr_mc.lineTo(x + cs, y);
					qr_mc.lineTo(x + cs, y + cs);
					qr_mc.lineTo(x, y + cs);
					qr_mc.endFill();
				}
			}
		}
		
		return qr_mc;
	},

	setupTimingPattern : function() {
		
		for (var r = 8; r < this.moduleCount - 8; r++) {
			if (this.modules[r][6] !== null) {
				continue;
			}
			this.modules[r][6] = (r % 2 === 0);
		}
	
		for (var c = 8; c < this.moduleCount - 8; c++) {
			if (this.modules[6][c] !== null) {
				continue;
			}
			this.modules[6][c] = (c % 2 === 0);
		}
	},
	
	setupPositionAdjustPattern : function() {
	
		var pos = QRUtil.getPatternPosition(this.typeNumber);
		
		for (var i = 0; i < pos.length; i++) {
		
			for (var j = 0; j < pos.length; j++) {
			
				var row = pos[i];
				var col = pos[j];
				
				if (this.modules[row][col] !== null) {
					continue;
				}
				
				for (var r = -2; r <= 2; r++) {
				
					for (var c = -2; c <= 2; c++) {
					
						if (Math.abs(r) === 2 || 
                            Math.abs(c) === 2 ||
                            (r === 0 && c === 0) ) {
							this.modules[row + r][col + c] = true;
						} else {
							this.modules[row + r][col + c] = false;
						}
					}
				}
			}
		}
	},
	
	setupTypeNumber : function(test) {
	
		var bits = QRUtil.getBCHTypeNumber(this.typeNumber);
        var mod;
	
		for (var i = 0; i < 18; i++) {
			mod = (!test && ( (bits >> i) & 1) === 1);
			this.modules[Math.floor(i / 3)][i % 3 + this.moduleCount - 8 - 3] = mod;
		}
	
		for (var x = 0; x < 18; x++) {
			mod = (!test && ( (bits >> x) & 1) === 1);
			this.modules[x % 3 + this.moduleCount - 8 - 3][Math.floor(x / 3)] = mod;
		}
	},
	
	setupTypeInfo : function(test, maskPattern) {
	
		var data = (this.errorCorrectLevel << 3) | maskPattern;
		var bits = QRUtil.getBCHTypeInfo(data);
        var mod;
	
		// vertical		
		for (var v = 0; v < 15; v++) {
	
			mod = (!test && ( (bits >> v) & 1) === 1);
	
			if (v < 6) {
				this.modules[v][8] = mod;
			} else if (v < 8) {
				this.modules[v + 1][8] = mod;
			} else {
				this.modules[this.moduleCount - 15 + v][8] = mod;
			}
		}
	
		// horizontal
		for (var h = 0; h < 15; h++) {
	
			mod = (!test && ( (bits >> h) & 1) === 1);
			
			if (h < 8) {
				this.modules[8][this.moduleCount - h - 1] = mod;
			} else if (h < 9) {
				this.modules[8][15 - h - 1 + 1] = mod;
			} else {
				this.modules[8][15 - h - 1] = mod;
			}
		}
	
		// fixed module
		this.modules[this.moduleCount - 8][8] = (!test);
	
	},
	
	mapData : function(data, maskPattern) {
		
		var inc = -1;
		var row = this.moduleCount - 1;
		var bitIndex = 7;
		var byteIndex = 0;
		
		for (var col = this.moduleCount - 1; col > 0; col -= 2) {
	
			if (col === 6) col--;
	
			while (true) {
	
				for (var c = 0; c < 2; c++) {
					
					if (this.modules[row][col - c] === null) {
						
						var dark = false;
	
						if (byteIndex < data.length) {
							dark = ( ( (data[byteIndex] >>> bitIndex) & 1) === 1);
						}
	
						var mask = QRUtil.getMask(maskPattern, row, col - c);
	
						if (mask) {
							dark = !dark;
						}
						
						this.modules[row][col - c] = dark;
						bitIndex--;
	
						if (bitIndex === -1) {
							byteIndex++;
							bitIndex = 7;
						}
					}
				}
								
				row += inc;
	
				if (row < 0 || this.moduleCount <= row) {
					row -= inc;
					inc = -inc;
					break;
				}
			}
		}
		
	}

};

QRCode.PAD0 = 0xEC;
QRCode.PAD1 = 0x11;

QRCode.createData = function(typeNumber, errorCorrectLevel, dataList) {
	
	var rsBlocks = QRRSBlock.getRSBlocks(typeNumber, errorCorrectLevel);
	
	var buffer = new QRBitBuffer();
	
	for (var i = 0; i < dataList.length; i++) {
		var data = dataList[i];
		buffer.put(data.mode, 4);
		if (data.mode !== 7) buffer.put(data.getLength(), QRUtil.getLengthInBits(data.mode, typeNumber) );
		data.write(buffer);
	}

	// calc num max data.
	var totalDataCount = 0;
	for (var x = 0; x < rsBlocks.length; x++) {
		totalDataCount += rsBlocks[x].dataCount;
	}

	if (buffer.getLengthInBits() > totalDataCount * 8) {
		throw new Error("code length overflow. (" + 
            buffer.getLengthInBits() + 
            ">" +  
            totalDataCount * 8 + 
            ")");
	}

	// end code
	if (buffer.getLengthInBits() + 4 <= totalDataCount * 8) {
		buffer.put(0, 4);
	}

	// padding
	while (buffer.getLengthInBits() % 8 !== 0) {
		buffer.putBit(false);
	}

	// padding
	while (true) {
		
		if (buffer.getLengthInBits() >= totalDataCount * 8) {
			break;
		}
		buffer.put(QRCode.PAD0, 8);
		
		if (buffer.getLengthInBits() >= totalDataCount * 8) {
			break;
		}
		buffer.put(QRCode.PAD1, 8);
	}

	return QRCode.createBytes(buffer, rsBlocks);
};

QRCode.createBytes = function(buffer, rsBlocks) {

	var offset = 0;
	
	var maxDcCount = 0;
	var maxEcCount = 0;
	
	var dcdata = new Array(rsBlocks.length);
	var ecdata = new Array(rsBlocks.length);
	
	for (var r = 0; r < rsBlocks.length; r++) {

		var dcCount = rsBlocks[r].dataCount;
		var ecCount = rsBlocks[r].totalCount - dcCount;

		maxDcCount = Math.max(maxDcCount, dcCount);
		maxEcCount = Math.max(maxEcCount, ecCount);
		
		dcdata[r] = new Array(dcCount);
		
		for (var i = 0; i < dcdata[r].length; i++) {
			dcdata[r][i] = 0xff & buffer.buffer[i + offset];
		}
		offset += dcCount;
		
		var rsPoly = QRUtil.getErrorCorrectPolynomial(ecCount);
		var rawPoly = new QRPolynomial(dcdata[r], rsPoly.getLength() - 1);

		var modPoly = rawPoly.mod(rsPoly);
		ecdata[r] = new Array(rsPoly.getLength() - 1);
		for (var x = 0; x < ecdata[r].length; x++) {
            var modIndex = x + modPoly.getLength() - ecdata[r].length;
			ecdata[r][x] = (modIndex >= 0)? modPoly.get(modIndex) : 0;
		}

	}
	
	var totalCodeCount = 0;
	for (var y = 0; y < rsBlocks.length; y++) {
		totalCodeCount += rsBlocks[y].totalCount;
	}

	var data = new Array(totalCodeCount);
	var index = 0;

	for (var z = 0; z < maxDcCount; z++) {
		for (var s = 0; s < rsBlocks.length; s++) {
			if (z < dcdata[s].length) {
				data[index++] = dcdata[s][z];
			}
		}
	}

	for (var xx = 0; xx < maxEcCount; xx++) {
		for (var t = 0; t < rsBlocks.length; t++) {
			if (xx < ecdata[t].length) {
				data[index++] = ecdata[t][xx];
			}
		}
	}

	return data;

};

module.exports = QRCode;

        },
    };
    const cache = Object.create(null);
    function require(name) {
        if (cache[name]) return cache[name].exports;
        if (!Object.prototype.hasOwnProperty.call(modules, name)) throw new Error('QR module unavailable');
        const module = {exports: {}};
        cache[name] = module;
        modules[name](module, module.exports, require);
        return module.exports;
    }
    return {QRCode: require('./index'), errorLevel: require('./QRErrorCorrectLevel')};
}

/* =========================================
   CHECK-OUT INSTRUCTIONS AND DEPARTURE
   ========================================= */

function checkoutTime() {
    const value = String(portal?.guest?.check_out_time || portal?.property?.check_out_time || '');
    return /^([01][0-9]|2[0-3]):[0-5][0-9]/.test(value) ? value.slice(0,5) : '10:00';
}

function driftsands108() {
    const p = portal?.property;
    return p?.slug === 'driftsands-108' || p?.id === 'db56dddb-3fb2-40ad-91d2-949e6c8b9024';
}

function checkoutKeyInstructions(s) {
    const content = String(s?.content || '').trim();
    if (content) return content;
    if (driftsands108()) return 'The key drop safe is mounted against the wall across from the stairs to Unit 108, close to the fence line and main entrance gate. It is to the right of the front entrance gate. Place the keys in the drop safe and close the lid securely.';
    return 'Please return your keys according to the instructions provided by your host. If you are unsure where to leave them, contact your host before departing.';
}

function installCheckoutStyles() {
    if (document.getElementById('rsa-checkout-styles')) return;
    const style = el('style');
    style.id = 'rsa-checkout-styles';
    style.textContent = `
        .rsa-checkout {margin:16px 0 0;display:grid;gap:14px}
        .rsa-checkout h2,.rsa-checkout h3 {margin:0 0 10px;line-height:1.3}
        .rsa-checkout p {margin:8px 0;line-height:1.65}
        .rsa-checkout-banner {
            color-scheme:dark;background:linear-gradient(140deg,#1e433b,#0f2b26);
            color:#f4efe6;padding:20px;border-radius:14px;border:1px solid #d4af3780;
        }
        .rsa-checkout-banner small {color:#e7ca80;font-size:11px;letter-spacing:1.5px;text-transform:uppercase;font-weight:600}
        .rsa-checkout-time {display:block;font:600 clamp(33px,9vw,44px)/1.25 'Playfair Display',Georgia,serif;color:#fff;margin:4px 0}
        .rsa-checkout-banner p {color:#f4efe6;margin:4px 0 0;font-size:13px}
        .rsa-checkout-panel {padding:16px;border:1px solid #d4af3755;border-radius:14px}
        .rsa-checkout-list {list-style:none;margin:0;padding:0;display:grid;gap:10px}
        .rsa-checkout-list li {display:flex;align-items:flex-start;gap:12px;line-height:1.6}
        .rsa-checkout-list li span:first-child {display:grid;place-items:center;flex:0 0 26px;height:26px;background:#0f2b26;color:#e7ca80;border:1px solid #d4af37;border-radius:50%;font-weight:600}
        .rsa-checkout img {display:block;margin:12px auto 0;width:100%;height:auto;border-radius:11px}
        .rsa-checkout .rsa-checkout-copy {font-size:14px}
        .rsa-checkout .rsa-checkout-action {background:#0f2b26;color:#f4efe6;border:1px solid #d4af3780;text-align:center}
        .rsa-checkout-action h3 {color:#f4efe6}
        .rsa-checkout-action p {color:#f4efe6;font-size:13px}
        .rsa-checkout-action #rsa-confirm-departure {background:#d4af37;color:#0f2b26;border:1px solid #d4af37;margin:10px 0 0}
        .rsa-checkout [hidden] {display:none!important}
    `;
    document.head.append(style);
}

function updateCheckoutAvailability() {
    const action = document.getElementById('rsa-checkout-departure');
    if (!action || !portal || !hasCheckedIn() || isExpired(portal)) return;
    const button = document.getElementById('rsa-confirm-departure');
    const status = document.getElementById('rsa-checkout-status');
    if (!button || !status) return;
    const confirmed = portal.guest.check_out_status === 'confirmed';
    const allowed = !owner && !confirmed && getStayStatus()?.stage === 'departure';
    button.hidden = !allowed && !owner;
    button.disabled = !allowed;
    button.style.opacity = allowed ? '1' : '.6';
    const message = confirmed
        ? '\u2713 Your departure has been confirmed. Thank you for staying!'
        : owner
        ? 'Staff preview only. Guests can confirm departure on their scheduled check-out date.'
        : allowed
        ? 'Once you have vacated the apartment and returned the keys, please confirm your departure below.'
        : 'Departure confirmation opens on ' + date(portal.guest.check_out_date) + '. You can view these instructions at any time during your stay.';
    if (status.textContent !== message) status.textContent = message;
}

function renderCheckoutSection(root, s) {
    if (!hasCheckedIn() || isExpired(portal)) return;
    installCheckoutStyles();
    const view = el('div', null, 'rsa-checkout');
    const banner = el('div', null, 'rsa-checkout-banner');
    banner.append(el('small', 'Scheduled check-out'), el('strong', checkoutTime(), 'rsa-checkout-time'));
    if (portal.guest.check_out_date) banner.append(el('p', date(portal.guest.check_out_date)));
    view.append(banner);

    const checklist = el('div', null, 'rsa-checkout-panel');
    checklist.append(el('h3', 'Before you leave'));
    const list = el('ul', null, 'rsa-checkout-list');
    for (const instruction of [
        'Switch off all lights and electrical appliances.',
        'Close and lock all windows and doors.',
        'Return the keys as instructed below.'
    ]) {
        const row = el('li');
        const mark = el('span', '\u2713');
        mark.setAttribute('aria-hidden','true');
        row.append(mark,el('span',instruction));
        list.append(row);
    }
    checklist.append(list);
    view.append(checklist);

    const drop = el('div',null,'rsa-checkout-panel');
    drop.append(el('h3','Key drop-off'),el('p',checkoutKeyInstructions(s),'rsa-checkout-copy'));
    if (s.image_url) image(drop,s.image_url,'Key drop-off location and instructions');
    const photoAnchor = el('div');
    drop.append(photoAnchor);
    bindMedia(root,'section',s.section_key,photoAnchor);
    if (s.action_url) addLink(drop,s.action_label || 'Open key drop information',s.action_url);
    view.append(drop);

    const assistance = el('div',null,'rsa-checkout-panel');
    assistance.append(el('h3','Let us know'),
        el('p','Should you notice anything that requires our attention before you leave, please let us know.'));
    const hostSection = portal.sections.find(x => x.section_key === 'contact' && x.visible !== false);
    if (hostSection) assistance.append(styledButton('Contact your host', () => go(hostSection.tab,hostSection.section_key), true));
    else contact(assistance);
    view.append(assistance);

    const action = el('div',null,'rsa-checkout-panel rsa-checkout-action');
    action.id = 'rsa-checkout-departure';
    const status = el('p');
    status.id = 'rsa-checkout-status';
    status.setAttribute('role','status');
    const button = styledButton('Confirm your departure',showCheckOutConfirmation);
    button.id = 'rsa-confirm-departure';
    button.hidden = true;
    button.disabled = true;
    action.append(el('h3','Confirm departure'), status, button);
    view.append(action);

    const farewell = el('div',null,'rsa-checkout-panel');
    farewell.append(el('h3','Thank you for staying with RSAinn'),
        el('p','We truly appreciate your support and hope to welcome you back again soon. We wish you a safe journey home.'));
    view.append(farewell);
    root.append(view);
    // The section is attached to main immediately after it is built.
    queueMicrotask(updateCheckoutAvailability);
}

/* =========================================
   EXPLORE RECOMMENDATION PHOTOGRAPHS
   ========================================= */

const exploreCategoryAliases = {
    beaches: ['beach','beaches'],
    restaurants: ['restaurant','restaurants'],
    activities: ['activity','activities'],
    attractions: ['attraction','attractions'],
    family: ['family'],
    shopping: ['shopping','shop','shops']
};

function matchesExploreCategory(a, key) {
    return a?.visible !== false &&
        (exploreCategoryAliases[key] || []).includes(String(a?.category || '').trim().toLowerCase());
}

function installExploreCardStyles() {
    if (document.getElementById('rsa-explore-card-styles')) return;
    const style = el('style');
    style.id = 'rsa-explore-card-styles';
    style.textContent = `
        .rsa-explore-card {min-width:0}
        .rsa-explore-card h3 {margin:4px 0 10px}
        .rsa-explore-card p {margin:0 0 9px;overflow-wrap:anywhere}
        .rsa-explore-footer {
            display:flex;align-items:center;justify-content:space-between;
            gap:10px;min-width:0
        }
        .rsa-explore-footer:empty {display:none}
        .rsa-explore-actions {display:flex;flex-wrap:wrap;align-items:center;gap:4px;min-width:0;flex:1}
        .rsa-explore-actions:empty {display:none}
        .rsa-explore-actions .action {margin:3px 0;white-space:normal;overflow-wrap:anywhere}
        .rsa-explore-thumbnail {
            display:none!important;
            width:clamp(64px,22vw,96px);
            height:clamp(64px,22vw,96px);
            border-radius:10px;object-fit:cover;object-position:center;
            flex:0 0 auto;margin-left:auto;
            border:1px solid #d4af3740;
        }
        .rsa-explore-thumbnail.rsa-explore-ready:not([hidden]) {display:block!important}
        @media(max-width:350px) {
            .rsa-explore-footer {gap:7px}
            .rsa-explore-actions .action {padding:10px 12px;font-size:12px}
        }
    `;
    document.head.append(style);
}

function renderExploreRecommendation(a) {
    installExploreCardStyles();
    const card = el('article',null,'rsa-explore-card');
    card.append(el('h3',a.name));
    const description = [a.description,a.address,a.distance].filter(Boolean).join('\n');
    if (description) card.append(el('p',description));

    const footer = el('div',null,'rsa-explore-footer');
    const actions = el('div',null,'rsa-explore-actions');
    addLink(actions,'Website',a.website_url);
    addLink(actions,'Directions',a.directions_url);
    if (actions.children.length) footer.append(actions);

    const url = typeof a.image_url === 'string' ? a.image_url.trim() : '';
    if (url) {
        // Keep the existing private media signing flow. A thumbnail occupies
        // no space until it has loaded successfully, including failed URLs.
        image(footer,url,a.name || 'Local attraction');
        const photo = footer.querySelector('img');
        if (photo) {
            photo.className = 'rsa-explore-thumbnail';
            photo.decoding = 'async';
            // Hidden lazy images can wait indefinitely for layout; use eager
            // decoding so the optional thumbnail appears only after loading.
            photo.loading = 'eager';
            function ready() {
                if (photo.naturalWidth > 0) photo.classList.add('rsa-explore-ready');
            }
            photo.addEventListener('load',ready);
            photo.addEventListener('error',() => photo.classList.remove('rsa-explore-ready'));
            if (photo.src && photo.complete && photo.naturalWidth) ready();
        }
    }
    if (footer.children.length) card.append(footer);
    return card;
}


/* RSAinn House Rules: versioned acknowledgement, shared by the Stay section
   and the check-in dialog. Update the database rules version when changing
   the acknowledgement wording. */
const HOUSE_RULES_VERSION = '2026-12-19-v1';
const HOUSE_RULES_SHORT = [
    ['Quiet hours: 22:00–07:00', 'Respect our neighbours. Keep noise to a minimum and do not play music during quiet hours.'],
    ['No parties or events', 'Parties, events and disruptive gatherings are not permitted.'],
    ['Guests and children', 'Only booked guests may stay overnight. Children must be supervised by a responsible adult, especially near balconies, the pool and communal areas.'],
    ['Pool safety', 'Use of the pool is at your own risk. Children must be supervised at all times. No glass or running around the pool.'],
    ['No smoking or vaping inside', 'Use designated outdoor areas only.'],
    ['Allocated parking', 'Park only in your allocated bay; do not block other vehicles.']
];

function houseRulesList() {
    const driftsands = /drift[\s-]*sands/i.test(String(portal?.property?.slug || '') + ' ' + String(portal?.property?.name || ''));
    return [
        ...HOUSE_RULES_SHORT,
        ['Maximum occupancy', driftsands ? 'A maximum of 6 guests, including children and infants, is permitted at any time.' : 'Do not exceed the accommodation’s approved guest capacity.'],
        ['Check-in and check-out', 'Check-in: ' + String(portal?.guest?.check_in_time || '14:00').slice(0,5) + '. Check-out: ' + String(portal?.guest?.check_out_time || '10:00').slice(0,5) + '. Early check-in or late check-out is subject to availability, must be arranged with the host and may incur an additional fee.'],
        ['No pets', 'Pets are not permitted on the property or in the apartment.'],
        ['Cleanliness and property care', 'Keep the apartment clean and tidy. Additional cleaning is available on request at an additional charge. Treat furniture, fittings and equipment with care.'],
        ['Damage and breakages', 'Guests are responsible for any breakages, damage or loss during their stay. Please report damage or maintenance concerns promptly to your host.'],
        ['Keys, remotes and security', 'Keep keys and remotes safe and return them as instructed at departure. A replacement fee will be charged for lost keys or remotes. Lock doors and close windows when leaving.'],
        ['Braai and gas equipment', 'Use the Weber gas braai safely and responsibly and turn off the gas after use. Do not move the braai. Use wood or charcoal only in designated communal braai areas.'],
        ['Beach and ocean access', 'The beach and ocean can be dangerous. Swim at your own risk, follow local warnings and do not assume a lifeguard is on duty. Supervise children at all times.'],
        ['Compliance', 'Failure to comply with these rules may result in additional charges or termination of your stay without refund.']
    ];
}

function isHouseRulesSection(s) {
    return s?.tab === 'stay' && (
        ['houserules','rules','guestpoliciesandhouserules'].includes(String(s.section_key || '').toLowerCase().replace(/[^a-z0-9]/g,'')) ||
        /^(guest policies\s*(?:&|and)\s*)?house rules$/i.test(String(s.title || '').trim())
    );
}

function installHouseRulesStyles() {
    if (document.getElementById('rsa-house-rules-styles')) return;
    const style = el('style');
    style.id = 'rsa-house-rules-styles';
    style.textContent = `
        .rsa-rules-list {list-style:none;margin:14px 0;padding:0;border:1px solid #b4954260;border-radius:13px;overflow:hidden}
        .rsa-rules-list li {display:grid;grid-template-columns:18px minmax(0,1fr);gap:9px;padding:11px 12px;margin:0;text-align:left;line-height:1.45}
        .rsa-rules-list li+li {border-top:1px solid #b4954233}
        .rsa-rules-list strong {display:block;font-size:14px;color:inherit}
        .rsa-rules-list p {font-size:13px;margin:3px 0 0;color:inherit;line-height:1.55}
        .rsa-rule-mark {font-weight:700;color:#a17a21}
        .rsa-rules-status {padding:12px 14px;margin:12px 0;border:1px solid #b4954266;border-radius:12px;background:#d4af3710;color:inherit}
        .rsa-rules-status strong {display:block}
        .rsa-rules-status p {margin:5px 0 0;font-size:12px;line-height:1.5}
        .rsa-rules-dialog .rsa-rules-check {display:flex;align-items:flex-start;gap:12px;text-align:left;padding:14px 12px;border:1px solid #b4954277;border-radius:12px;background:#fff;color:#0f2b26;cursor:pointer;font-size:14px;line-height:1.45;font-weight:600}
        .rsa-rules-check input {flex:none;width:22px;height:22px;margin:0;accent-color:#1e433b}
        .rsa-rules-dialog .rsa-rules-full {margin:10px 0;padding:10px 12px;background:#fff;color:#0f2b26;border:1px solid #b4954244;box-shadow:none}
        .rsa-rules-dialog .rsa-rules-full summary {text-align:left}
        .rsa-rules-dialog .rsa-rules-list {margin:10px 0}
        .rsa-rules-dialog .rsa-rules-list li {padding:8px 9px}
        .rsa-rules-dialog .rsa-rules-list p {font-size:12px}
        .rsa-rules-dialog button:disabled {opacity:.52;cursor:not-allowed!important}
    `;
    document.head.append(style);
}

function houseRulesItems(rules) {
    const list = el('ul', null, 'rsa-rules-list');
    for (const [title, text] of rules) {
        const row = el('li');
        const mark = el('span', '\u2022', 'rsa-rule-mark');
        mark.setAttribute('aria-hidden','true');
        const copy = el('div');
        copy.append(el('strong',title), el('p',text));
        row.append(mark, copy);
        list.append(row);
    }
    return list;
}

function renderHouseRules(root, s) {
    installHouseRulesStyles();
    const guest = portal.guest;
    const status = el('div',null,'rsa-rules-status');
    const ackAt = Date.parse(guest.house_rules_acknowledged_at || '');
    if (owner) {
        status.append(el('strong','House Rules acknowledgement'),el('p','Staff preview — guests must acknowledge the rules when confirming check-in.'));
    } else if (Number.isFinite(ackAt)) {
        const date = new Intl.DateTimeFormat('en-ZA', {dateStyle:'long',timeStyle:'short',timeZone:'Africa/Johannesburg'}).format(new Date(ackAt));
        status.append(el('strong','\u2713 House Rules acknowledged'),el('p','Confirmed: ' + date + ' SAST'));
    } else {
        status.append(el('strong','House Rules'),el('p',hasCheckedIn() ? 'No recorded acknowledgement for this stay. Please respect the rules below.' : 'Please acknowledge the rules when confirming check-in.'));
    }
    root.append(status, el('p',s.subtitle || 'A few important rules to help everyone enjoy a peaceful and safe stay.'),houseRulesItems(houseRulesList()));
    if (s.content) root.append(el('p',s.content));
    if (s.image_url) image(root,s.image_url,s.title);
    if (!s.builtIn) {
        const photoAnchor = el('div');
        root.append(photoAnchor);
        bindMedia(root,'section',s.section_key,photoAnchor);
    }
    if (s.action_url) addLink(root,s.action_label || 'View full house rules',s.action_url);
}

function showHouseRulesAcknowledgement(status, issue, dialog, feedback) {
    if (confirming || owner || !portal || hasCheckedIn() || confirmationDialog !== dialog) return;
    if (isExpired(portal)) {showExpiredPortal();return;}
    installHouseRulesStyles();
    const previous = [...dialog.children];
    dialog.classList.add('rsa-rules-dialog');
    feedback.textContent = '';
    const heading = el('h2','House Rules');
    const short = houseRulesItems(HOUSE_RULES_SHORT);
    const full = el('details',null,'rsa-rules-full');
    full.append(el('summary','Read all House Rules'),houseRulesItems(houseRulesList().slice(HOUSE_RULES_SHORT.length)));
    const label = el('label',null,'rsa-rules-check');
    const ack = el('input');
    ack.type = 'checkbox';
    ack.id = 'rsa-house-rules-ack';
    ack.required = true;
    ack.checked = false;
    // The explicit acknowledgement includes both the summary and the expandable full rules.
    label.append(ack,el('span','I have read and agree to follow the House Rules and will ensure that everyone in my booking respects them.'));
    const submit = styledButton('Acknowledge & complete check-in',() => submitCheckIn(status,issue,dialog,feedback,ack));
    function sync() {
        submit.disabled = confirming || !ack.checked;
    }
    ack.onchange = sync;
    const back = styledButton('Back',() => {
        if (confirming) return;
        dialog.classList.remove('rsa-rules-dialog');
        dialog.replaceChildren(...previous);
        feedback.textContent = '';
    },true);
    dialog.replaceChildren(heading,el('p','Before completing check-in, please review and acknowledge these important rules.'),short,full,label,submit,back,feedback);
    sync();
}

function section(s) {
    const d = el('details');

    d.id = 'section-' + s.section_key;

    const summary = el('summary', s.title);
    d.append(summary);
    bindSectionHistory(d,summary);

    if (isHouseRulesSection(s)) {
        renderHouseRules(d,s);
        return d;
    }

    if (s.tab === 'stay' && s.section_key === 'check-out') {
        renderCheckoutSection(d,s);
        return d;
    }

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
    bindMedia(d, 'section', s.section_key, photoAnchor, s.tab === 'explore' ? 'thumb' : 'display');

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
                checkoutKeyInstructions(portal.sections.find(x => x.tab === 'stay' && x.section_key === 'check-out')),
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
                'Read the House Rules under Stay. Other guest policies are available under Info.',
                'stay', portal.sections.find(isHouseRulesSection)?.section_key || 'house-rules'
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
        renderWifiCard(d, p);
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
        s.section_key === 'check-in'
    ) {
        d.append(el('p', (g.check_in_time || '').slice(0,5)));
    }

    if (s.tab === 'explore') {
        for (const a of portal.attractions || []) {
            if (matchesExploreCategory(a,s.section_key)) {
                d.append(renderExploreRecommendation(a));
            }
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

    navigatePortalView(() => {
        arrivalStarted = true; galleryOpen = false; activeApplianceId = null; tab = 'stay';
    }, 'key-collection');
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
                            cancelPortalRestore();
                            savePortalView();
                            d.open = false;

                            const target =
                                document.getElementById(
                                    'section-' +
                                    next.section_key
                                );

                            if (target) {
                                target.open = true;

                                target.scrollIntoView({block:'start'});
                            }
                            savePortalView('push');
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
                    navigatePortalView(() => {
                        arrivalStarted = false; galleryOpen = false; tab = 'home';
                    });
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

    appendRSAinnFooter();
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
        const vacated = checkbox('We have vacated the apartment and closed and locked the windows and doors.');
        const keys = checkbox(driftsands108()
            ? 'We have returned the keys to the drop safe and closed the lid securely.'
            : 'We have returned the keys as specified in the check-out instructions.');
        const label = el('label', 'Additional notes (optional)'); label.htmlFor = 'checkout-notes';
        const notes = el('textarea'); notes.id = 'checkout-notes'; notes.rows = 4; notes.maxLength = 2000;
        notes.placeholder = 'Anything you would like to bring to our attention?';
        Object.assign(notes.style, {display:'block', width:'100%', padding:'12px', border:'1px solid #0F2B26', borderRadius:'10px', fontSize:'16px', margin:'8px 0'});
        const feedback = el('p'); feedback.setAttribute('role','status');
        const submit = styledButton('Confirm check-out', async () => {
            if (confirming || !vacated.checked || !keys.checked || !portal) return;
            if (isExpired(portal)) { showExpiredPortal(); return; }
            if (getStayStatus()?.stage !== 'departure') return;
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
                closeConfirmation();
                navigatePortalView(() => { tab = 'home'; galleryOpen = false; activeApplianceId = null; });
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
        () => showHouseRulesAcknowledgement('confirmed',null,dialog,feedback)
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
            () => showHouseRulesAcknowledgement('issue_reported',issue.value,dialog,feedback)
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
    feedback,
    acknowledgement
) {
    if (
        confirming ||
        owner ||
        !portal ||
        hasCheckedIn() || confirmationDialog !== dialog
    ) return;
    if (!acknowledgement || acknowledgement.checked !== true || acknowledgement !== dialog.querySelector('#rsa-house-rules-ack')) {
        feedback.textContent = 'Please acknowledge the House Rules to complete check-in.';
        return;
    }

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
    acknowledgement.disabled = true;
    let confirmationSaved = false;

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
                    p_issue: issue || null,
                    p_house_rules_acknowledged: true,
                    p_house_rules_version: HOUSE_RULES_VERSION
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

            if (message === 'Please review and acknowledge the current House Rules before confirming check-in.') {
                feedback.textContent = message + ' Please refresh this page and try again.';
                return;
            }

            if (message === 'Check-in is not available until your scheduled arrival time.') {
                feedback.textContent = message + ' If you have arranged early arrival, please contact your host.';
                return;
            }

            throw Error(message);
        }

        if (
            !portal ||
            isExpired(portal)
        ) {
            closeConfirmation();
            if (isExpired(portal)) showExpiredPortal();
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

        confirmationSaved = true;
        feedback.textContent = 'Check-in confirmed. Preparing your full guest portal...';

        // Pre-arrival responses intentionally exclude restricted stay content.
        // Fetch the newly authorized server response before unlocking navigation.
        const data = check(await db.rpc('get_guest_portal', { p_token: token }));
        if (!data?.success) {
            if (['Your guest portal has expired.', 'This guest link is unavailable.'].includes(data?.message)) {
                closeConfirmation();
                fail(data.message);
                return;
            }
            throw Error('Unable to load confirmed guest portal.');
        }
        if (isExpired(data)) {
            showExpiredPortal();
            return;
        }
        if (!['confirmed', 'issue_reported'].includes(data.guest?.check_in_status)) {
            throw Error('The server has not returned the confirmed guest portal.');
        }
        if (!portal || isExpired(portal)) return;

        if (portal.property.slug !== data.property.slug) clearWeather();
        portal = data;
        rawSnapshot = JSON.stringify(data);
        mediaGeneration++;
        mediaCache.clear();
        arrivalStarted = false;
        galleryOpen = false;
        activeApplianceId = null;
        tab = 'home';

        closeConfirmation();

        cancelPortalRestore();
        render();
        window.scrollTo(0, 0);
        savePortalView();

        showCheckInSuccess(
            data.guest.check_in_status,
            result.already_confirmed ? null : issue
        );

    } catch (error) {
        console.warn(
            'Check-in confirmation failed:',
            error
        );

        if (feedback.isConnected) {
            feedback.textContent =
                confirmationSaved
                    ? 'Your check-in was saved. Reconnecting to your full portal. If it does not open shortly, refresh this page.'
                    : 'Your confirmation could not be saved. Please try again or contact your host.';
        }

    } finally {
        confirming = false;

        for (const b of buttons) {
            b.disabled = false;
        }
        acknowledgement.disabled = false;
        if (confirmationSaved && portal && !hasCheckedIn() && !isExpired(portal)) {
            void load();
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
                    navigatePortalView(() => { tab = 'home'; galleryOpen = false; activeApplianceId = null; });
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
let conciergeDock = null;
let conciergeFloatingButton = null;
let conciergeWelcome = null;
let conciergeWelcomeTimer = null;
let conciergeWelcomeSeen = false;
let conciergeDialog = null;
let conciergeView = null;
let conciergeContext = '';
let conciergeMessages = [];
let conciergePending = null;
let conciergeController = null;
let conciergeEpoch = 0;
let conciergeHeader = null;
let conciergeOldPosition = '';
let conciergeSaveHistory = false;
let portalVisitAttempted = false;
const CONCIERGE_HISTORY_NOTICE = '2026-12-19-v1';

// Count a valid opened guest portal once per page load. Polling, owner
// preview, invalid/expired links and page navigation do not create extra visits.
function recordPortalEvent(event) {
    if (owner || !portal || isExpired(portal) || !['visit','handoff'].includes(event)) return;
    const eventId = globalThis.crypto?.randomUUID?.();
    if (!eventId) return;
    void fetch(RSAINN_CONFIG.supabaseUrl + '/functions/v1/portal-concierge',{
        method:'POST',
        headers:{'Content-Type':'application/json',apikey:RSAINN_CONFIG.supabaseKey},
        body:JSON.stringify({token,event,event_id:eventId}),
        keepalive:true,cache:'no-store'
    }).catch(()=>{});
}
function recordPortalVisit() {
    if (owner || portalVisitAttempted || !portal || isExpired(portal)) return;
    portalVisitAttempted = true;
    recordPortalEvent('visit');
}


function installConciergeStyles() {
    if (document.getElementById('rsa-concierge-styles')) return;
    const style = el('style');
    style.id = 'rsa-concierge-styles';
    style.textContent = `
        header.rsa-concierge-header {padding-inline-end:clamp(120px,38vw,154px)}
        .rsa-concierge-launch {
            position:absolute;top:50%;right:12px;transform:translateY(-50%);
            display:inline-flex;align-items:center;justify-content:center;gap:6px;
            margin:0;padding:9px 10px;min-height:40px;border:1px solid #D4AF37;
            border-radius:999px;background:#1E433B;color:#F4EFE6;
            font:600 12px/1.2 Montserrat,Arial,sans-serif;
            box-shadow:0 2px 10px #0002;white-space:nowrap;cursor:pointer;z-index:3;
        }
        .rsa-concierge-launch .rsa-concierge-spark {font-size:17px;color:#D4AF37;line-height:1}
        .rsa-concierge-launch .rsa-concierge-launch-copy {display:flex;flex-direction:column;text-align:left;gap:3px}
        .rsa-concierge-launch .rsa-concierge-hint {font:400 10px/1.2 Montserrat,Arial,sans-serif;color:#e8d6a0;letter-spacing:0}
        .rsa-concierge-dock {
            position:fixed;right:max(16px,env(safe-area-inset-right,0px));
            bottom:calc(90px + env(safe-area-inset-bottom,0px));
            z-index:20;display:flex;flex-direction:column;align-items:flex-end;gap:10px;
            max-width:calc(100vw - 32px);pointer-events:none;
        }
        body:has(#nav[hidden]) .rsa-concierge-dock {bottom:calc(18px + env(safe-area-inset-bottom,0px))}
        /* Let guests scroll the last action or footer link above the floating control. */
        body:has(.rsa-concierge-dock) #main {padding-bottom:calc(166px + env(safe-area-inset-bottom,0px))}
        body:has(#nav[hidden]):has(.rsa-concierge-dock) #main {padding-bottom:calc(92px + env(safe-area-inset-bottom,0px))}
        .rsa-concierge-dock button {pointer-events:auto;box-sizing:border-box}
        .rsa-concierge-float {
            display:grid;place-items:center;width:56px;height:56px;padding:0;margin:0;
            border:1.5px solid #D4AF37;border-radius:50%;background:#0F2B26;color:#efd17a;
            box-shadow:0 4px 17px #0f2b2640;cursor:pointer;flex:none;
        }
        .rsa-concierge-float svg {display:block;width:29px;height:29px;overflow:visible}
        .rsa-concierge-welcome {
            display:flex;align-items:flex-start;gap:2px;max-width:min(268px,calc(100vw - 34px));
            background:#F4EFE6;color:#0F2B26;border:1px solid #D4AF37;border-radius:14px;
            padding:9px 9px 9px 12px;box-shadow:0 4px 17px #0f2b2626;pointer-events:auto;
        }
        .rsa-concierge-welcome[hidden]{display:none!important}
        .rsa-concierge-welcome .rsa-concierge-welcome-open {
            background:transparent;color:#0F2B26;text-align:left;border:0;border-radius:7px;
            margin:0;padding:3px 0;min-width:0;white-space:normal;
            font:500 12px/1.45 Montserrat,Arial,sans-serif;
        }
        .rsa-concierge-welcome-open strong {display:block;font-size:13px;margin-bottom:2px;color:#0F2B26}
        .rsa-concierge-welcome .rsa-concierge-welcome-dismiss {
            display:grid;place-items:center;width:32px;min-width:32px;height:32px;
            padding:0;margin:0;background:transparent;color:#53665E;border:0;border-radius:50%;
            font:400 21px/1 Arial,sans-serif;
        }
        .rsa-concierge-launch:focus-visible,.rsa-concierge-dock button:focus-visible {outline:2px solid #D4AF37;outline-offset:3px}
        @media(hover:hover){.rsa-concierge-float:hover{background:#1E433B}}
        @media(max-height:440px){.rsa-concierge-welcome{display:none}.rsa-concierge-float{width:48px;height:48px}}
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
        .rsa-concierge-privacy {background:#fff;border:1px solid #D4AF3760;border-radius:10px;padding:8px 10px;flex-shrink:0;color:#0F2B26;font-size:11px;line-height:1.4}
        .rsa-concierge-privacy label {display:flex;align-items:flex-start;gap:8px;cursor:pointer;font-weight:600}
        .rsa-concierge-privacy input {flex:none;margin:1px 0 0;width:18px;height:18px;accent-color:#1E433B}
        .rsa-concierge-privacy p {margin:4px 0;font-size:11px}
        .rsa-concierge-privacy a {color:#1E433B;text-decoration:underline}
        .rsa-concierge-handoff {background:#fff;border:1px solid #D4AF37;border-radius:12px;padding:12px;display:grid;gap:8px;color:#0F2B26}
        .rsa-concierge-handoff p {font-size:12px;line-height:1.5;margin:0}
        .rsa-concierge-handoff textarea {display:block;width:100%;box-sizing:border-box;min-height:110px;font:13px/1.5 Montserrat,Arial,sans-serif;color:#0F2B26;background:#fff;border:1px solid #B7A678;border-radius:8px;padding:9px}
        .rsa-concierge-handoff button {margin:0;min-height:40px}
        .rsa-concierge-handoff-status {font-size:11px;color:#53665E}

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
            .rsa-concierge-launch .rsa-concierge-hint {font-size:9px}
            .rsa-concierge-float {width:52px;height:52px}
        }
        @media(max-height:450px) {
            dialog.rsa-concierge-dialog {height:95dvh;max-height:95dvh}
            .rsa-concierge-top {padding:8px 12px}
            .rsa-concierge-footer {gap:3px;padding:6px 10px}
        }
    `;
    document.head.append(style);
}

function hideConciergeWelcome() {
    clearTimeout(conciergeWelcomeTimer);
    conciergeWelcomeTimer = null;
    conciergeWelcomeSeen = true;
    if (conciergeWelcome) conciergeWelcome.hidden = true;
}

function conciergeChatIcon() {
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    for (const [key,value] of Object.entries({viewBox:'0 0 24 24',fill:'none',stroke:'currentColor','stroke-width':'1.65','stroke-linecap':'round','stroke-linejoin':'round','aria-hidden':'true',focusable:'false'})) svg.setAttribute(key,value);
    // Original RSAinn conversation icon, with a small concierge sparkle.
    for (const d of ['M16.5 6H6a3 3 0 0 0-3 3v6a3 3 0 0 0 3 3h1v3l4-3h6a3 3 0 0 0 3-3v-3','M7 11h6M7 14h9','M19 2v6M16 5h6']) {
        const path = document.createElementNS(ns,'path');
        path.setAttribute('d',d);
        svg.append(path);
    }
    return svg;
}

function ensureFloatingConcierge() {
    if (conciergeDock?.isConnected) return;
    const dock = el('div',null,'rsa-concierge-dock');
    dock.id = 'rsa-concierge-dock';
    const floating = el('button',null,'rsa-concierge-float');
    floating.id = 'rsa-concierge-float';
    floating.type = 'button';
    floating.setAttribute('aria-label','Ask RSAinn AI Concierge');
    floating.setAttribute('aria-haspopup','dialog');
    floating.title = 'Ask RSAinn AI Concierge';
    floating.append(conciergeChatIcon());
    floating.onclick = () => openConcierge(floating);

    const welcome = el('div',null,'rsa-concierge-welcome');
    welcome.hidden = conciergeWelcomeSeen;
    const invitation = el('button',null,'rsa-concierge-welcome-open');
    invitation.type = 'button';
    invitation.setAttribute('aria-haspopup','dialog');
    invitation.append(el('strong','Hi! I’m your AI Concierge'),el('span','Ask me about your stay, house rules or things to do.'));
    invitation.onclick = () => openConcierge(floating);
    const dismiss = el('button','×','rsa-concierge-welcome-dismiss');
    dismiss.type = 'button';
    dismiss.setAttribute('aria-label','Dismiss concierge welcome');
    dismiss.onclick = () => {hideConciergeWelcome();floating.focus({preventScroll:true});};
    welcome.append(invitation,dismiss);
    dock.append(welcome,floating);
    document.body.append(dock);
    conciergeDock = dock;
    conciergeFloatingButton = floating;
    conciergeWelcome = welcome;
    if (!conciergeWelcomeSeen) {
        conciergeWelcomeTimer = setTimeout(() => {
            // Never hide a control while it has keyboard focus.
            if (welcome.contains?.(document.activeElement)) return;
            hideConciergeWelcome();
        },15000);
    }
}

function removeConciergeLauncher() {
    hideConciergeWelcome();
    conciergeDock?.remove();
    conciergeDock = null;
    conciergeFloatingButton = null;
    conciergeWelcome = null;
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
    conciergeSaveHistory = false;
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
    ensureFloatingConcierge();
    if (conciergeLauncher?.isConnected) return;
    const header = document.querySelector('header');
    if (!header) return; // The floating control remains available without a header.
    const button = el('button',null,'rsa-concierge-launch');
    button.id = 'rsa-concierge-launch';
    button.type = 'button';
    button.setAttribute('aria-haspopup','dialog');
    button.setAttribute('aria-label','Open RSAinn AI Guest Concierge');
    const spark = el('span','\u2726','rsa-concierge-spark');
    spark.setAttribute('aria-hidden','true');
    const copy = el('span',null,'rsa-concierge-launch-copy');
    copy.append(el('span','AI Concierge'),el('span','Ask about your stay','rsa-concierge-hint'));
    button.append(spark,copy);
    button.onclick = () => openConcierge(button);
    conciergeHeader = header;
    conciergeOldPosition = header.style.position;
    if (getComputedStyle(header).position === 'static') header.style.position = 'relative';
    header.classList.add('rsa-concierge-header');
    header.append(button);
    conciergeLauncher = button;
}

function conciergeRouteValid(route) {
    if (!route || !portal || isExpired(portal) || typeof route.key !== 'string'
        || typeof route.tab !== 'string' || !['home','stay','info','explore'].includes(route.tab)) return false;
    const found = portal.sections.some(s => s.tab === route.tab && s.section_key === route.key && s.visible !== false);
    const builtInRules = hasCheckedIn() && route.tab === 'stay' && route.key === 'house-rules'
        && !portal.sections.some(s => s.visible !== false && isHouseRulesSection(s));
    if (!found && !builtInRules) return false;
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
            target.scrollIntoView({block:'start'});
            savePortalView();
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

// Prepare a guest-controlled draft from at most the last two safe exchanges.
// No guest link, phone number, raw conversation, or automatic message sending.
function openConciergeHandoff() {
    if (!portal || isExpired(portal) || !conciergeView || conciergePending) return;
    if (owner) {
        conciergeView.log.append(el('p','Staff preview only — no WhatsApp conversation is opened.','rsa-concierge-status'));
        return;
    }
    const log = conciergeView.log;
    log.querySelector('.rsa-concierge-handoff')?.remove();
    const box = el('div',null,'rsa-concierge-handoff');
    box.append(el('strong','Continue with RSAinn on WhatsApp'),
        el('p','Review and edit this message before sharing it. Nothing is sent automatically. Only the most recent questions and answers that passed the privacy filter are included.'));
    const draft = el('textarea');
    draft.rows = 6;
    draft.maxLength = 3000;
    draft.setAttribute('aria-label','Edit your WhatsApp message');
    const exchanges = conciergeMessages.filter(m=>m.role==='assistant' && m.handoff &&
        typeof m.handoff.question==='string' && typeof m.handoff.answer==='string')
        .slice(-2).map(m=>'My question: '+m.handoff.question.slice(0,500)+'\nAI response: '+m.handoff.answer.slice(0,700));
    draft.value = ('Hi RSAinn,\n\nI would appreciate some assistance with my stay at '+String(portal.property.name||'RSAinn').slice(0,100)+'.\n\n'+
        (exchanges.length ? exchanges.join('\n\n')+'\n\n' : 'My question: \n\n')+'Could you please assist?').slice(0,3000);
    const status = el('p','','rsa-concierge-handoff-status');
    status.setAttribute('role','status');
    const actions = el('div',null,'rsa-concierge-links');
    const copy = el('button','Copy message');
    copy.type='button';
    copy.onclick=async()=>{
        if (!portal || isExpired(portal)) return;
        try {await navigator.clipboard.writeText(draft.value);status.textContent='Message copied.';}
        catch {draft.focus();draft.select();status.textContent='Select and copy the message to share it with your host.';}
    };
    const number = phone(portal.host?.phone);
    if (/^\+[1-9]\d{7,14}$/.test(number)) {
        const open = el('button','Open WhatsApp');
        open.type='button';
        open.onclick=()=>{
            if (!portal || isExpired(portal) || phone(portal.host?.phone)!==number || !draft.value.trim()) return;
            const a=link('WhatsApp','https://wa.me/'+number.slice(1)+'?text='+encodeURIComponent(draft.value.slice(0,3000)));
            if (!a) return;
            document.body.append(a);
            a.click();
            a.remove();
            recordPortalEvent('handoff');
            status.textContent='WhatsApp opened with your draft. Review it there and press Send when ready.';
        };
        actions.append(open);
    } else {
        box.append(el('p','Your host’s WhatsApp number is unavailable. Copy this message and use Contact host.'));
    }
    const cancel = el('button','Cancel');
    cancel.type='button';
    cancel.onclick=()=>box.remove();
    actions.append(copy,cancel);
    box.append(draft,actions,status);
    log.append(box);
    log.scrollTop=log.scrollHeight;
    draft.focus();
}

function paintConcierge() {
    if (!conciergeView || !conciergeDialog?.isConnected) return;
    const {log,input,send,clear,saveHistory,handoff} = conciergeView;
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
        if(entry.historyStatus==='not_saved')log.append(el('p','This exchange was not saved (privacy filtering or service unavailable).','rsa-concierge-status'));
        const routes = (entry.links || []).filter(conciergeRouteValid);
        if (routes.length || entry.needsHost) {
            const actions = el('div',null,'rsa-concierge-links');
            for (const route of routes.slice(0,3)) {
                const b = el('button',String(route.label || 'View information').slice(0,100) + ' \u203A');
                b.type = 'button';
                b.onclick = () => openConciergeDestination(route);
                actions.append(b);
            }
            if (entry.needsHost) {
                const b=el('button','Continue on WhatsApp');
                b.type='button';b.disabled=!!conciergePending;b.onclick=openConciergeHandoff;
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
    if (saveHistory) saveHistory.disabled=!!conciergePending;
    if (handoff) handoff.disabled=!!conciergePending || !conciergeMessages.length;
    log.scrollTop = log.scrollHeight;
}

function openConcierge(trigger = null) {
    if (!portal || isExpired(portal)) return;
    if (confirmationDialog?.isConnected || galleryViewer || main.querySelector('dialog[open]')) return;
    syncConcierge();
    if (conciergeDialog?.open) return;
    hideConciergeWelcome();
    const returnFocus = trigger?.isConnected ? trigger : conciergeLauncher || conciergeFloatingButton;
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
        conciergeSaveHistory = false;
        if (saveHistory) saveHistory.checked = false;
        input.value = '';
        paintConcierge();
    };
    const host = el('button','Contact host');
    host.type = 'button';
    host.onclick = conciergeHostHelp;
    const handoff=el('button','WhatsApp handover');
    handoff.type='button';
    handoff.onclick=openConciergeHandoff;
    tools.append(clear,handoff,host);
    const privacy = el('div',null,'rsa-concierge-privacy');
    let saveHistory = null;
    if (!owner) {
        const label=el('label');
        saveHistory=el('input');saveHistory.type='checkbox';
        saveHistory.checked=conciergeSaveHistory;
        saveHistory.onchange=()=>{conciergeSaveHistory=saveHistory.checked===true;};
        label.append(saveHistory,el('span','Allow authorised RSAinn staff to save and review my questions and answers for support.'));
        privacy.append(label,el('p','Optional. Messages are removed from the portal’s active records 30 days after check-out. Usage counts are recorded even if you leave this unchecked. New chat clears this screen, not previously saved messages.'));
        const policy=link('Privacy & POPIA notice',new URL('policies/privacy-popia.html',location.href).href);
        if (policy) privacy.append(policy);
    } else privacy.append(el('p','Staff preview — no guest conversation or activity is recorded.'));
    foot.append(privacy,form,tools,el('small',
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
        if (dismissed && returnFocus?.isConnected) returnFocus.focus({preventScroll:true});
    },{once:true});
    document.body.append(d);
    conciergeDialog = d;
    conciergeView = {log,input,send,clear,saveHistory,handoff};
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
    // Keep only a short local transcript; server saves safe exchanges only after opt-in.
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
        let body = {token,message,history,save_history:conciergeSaveHistory,notice_version:CONCIERGE_HISTORY_NOTICE};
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
                links:[],sendable:false,needsHost:true});
        } else {
            conciergeMessages.push({role:'assistant',text:result.answer.slice(0,2400),
                links:Array.isArray(result.links) ? result.links.filter(conciergeRouteValid).slice(0,3) : [],
                needsHost:result.needs_host===true,
                historyStatus:!owner && conciergeSaveHistory && result.history_saved!==true ? 'not_saved' : '',
                handoff:result.handoff && typeof result.handoff.question==='string' && typeof result.handoff.answer==='string'
                    ? {question:result.handoff.question.slice(0,1000),answer:result.handoff.answer.slice(0,2200)} : null});
        }
    } catch {
        if (valid()) conciergeMessages.push({role:'assistant',
            text:'I could not connect right now. Please try again or contact your host.',links:[],sendable:false,needsHost:true});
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

/* =========================================
   BROWSER HISTORY AND VIEW RESTORATION
   ========================================= */

// Only view metadata is stored in browser history, never guest details,
// credentials, messages or media URLs. Every restore requires a valid portal.
let viewRestoring = false;
let viewRestoreTimers = [];
let viewSaveTimer = null;

function portalHistory() {
    try { return window.history || null; } catch { return null; }
}

function readPortalView() {
    try {
        const state = portalHistory()?.state?.rsaGuestView;
        return state?.version === 1 ? state : null;
    } catch { return null; }
}

function capturePortalView() {
    if (!portal || isExpired(portal)) return null;
    const y = Math.max(0, Number(window.scrollY) || 0);
    const details = [...main.querySelectorAll('details[open]')].filter(d => d.id && d.id.startsWith('section-'));
    // An anchor also keeps the viewport aligned if preceding photos load later.
    let anchor = null;
    for (const d of details) {
        if (typeof d.getBoundingClientRect !== 'function') continue;
        const r = d.getBoundingClientRect();
        if (r.top <= 20 && r.bottom > 20) anchor = {id:d.id,offset:r.top};
    }
    return {
        version:1, property:portal.property?.id || portal.property?.slug || '',
        checkedIn:hasCheckedIn(), tab, arrival:arrivalStarted,
        gallery:galleryOpen, appliance:activeApplianceId || null,
        open:details.map(d => d.id).slice(0,50), y, anchor
    };
}

function savePortalView(mode = 'replace') {
    if (viewRestoring) return;
    const h = portalHistory();
    const state = capturePortalView();
    if (!h || !state) return;
    try {
        const old = readPortalView();
        const route = v => JSON.stringify(v && [v.property,v.checkedIn,v.tab,v.arrival,v.gallery,v.appliance,v.open]);
        const method = mode === 'push' && old && route(old) !== route(state) ? 'pushState' : 'replaceState';
        h[method]({rsaGuestView:state}, '', location.href);
    } catch {}
}

function cancelPortalRestore(save = false) {
    for (const timer of viewRestoreTimers) clearTimeout(timer);
    viewRestoreTimers = [];
    clearTimeout(viewSaveTimer);
    viewSaveTimer = null;
    const wasRestoring = viewRestoring;
    viewRestoring = false;
    if (save && wasRestoring) savePortalView();
}

function clearPortalHistoryView() {
    cancelPortalRestore();
    try {
        if (readPortalView()) portalHistory()?.replaceState(null,'',location.href);
    } catch {}
}

function restorePortalScroll(state) {
    cancelPortalRestore();
    if (!state || !portal || isExpired(portal)) {
        window.scrollTo(0,0);
        savePortalView();
        return;
    }
    const target = Math.max(0, Number(state.y) || 0);
    const anchor = state.anchor;
    function restore() {
        if (!portal || isExpired(portal)) return;
        let y = target;
        if (anchor && typeof anchor.id === 'string' && Number.isFinite(anchor.offset)) {
            const node = document.getElementById(anchor.id);
            if (node?.open && typeof node.getBoundingClientRect === 'function') {
                y = (Number(window.scrollY) || 0) + node.getBoundingClientRect().top - anchor.offset;
            }
        }
        window.scrollTo(0,Math.max(0,y));
    }
    viewRestoring = true;
    restore();
    // Lazy photos and forecasts can increase page height after the initial render.
    // Any guest interaction cancels these retries immediately.
    for (const delay of [80,300,700,1400]) {
        viewRestoreTimers.push(setTimeout(() => {
            if (!viewRestoring) return;
            restore();
            if (delay === 1400) {
                viewRestoring = false;
                viewRestoreTimers = [];
                savePortalView();
            }
        },delay));
    }
}

function applyPortalView(saved) {
    if (!portal || isExpired(portal)) return;
    cancelPortalRestore();
    const checked = hasCheckedIn();
    const property = portal.property?.id || portal.property?.slug || '';
    const state = saved && saved.checkedIn === checked && saved.property === property ? saved : null;
    const galleryAvailable = portal.sections.some(s => s.tab === 'home' && s.section_key === 'gallery' && s.visible !== false);
    tab = checked && ['home','stay','explore','info'].includes(state?.tab) ? state.tab : 'home';
    arrivalStarted = !checked && !!state?.arrival;
    if (arrivalStarted) tab = 'stay';
    galleryOpen = !!state?.gallery && galleryAvailable;
    activeApplianceId = checked && tab === 'stay' && !galleryOpen && applianceSectionAvailable() &&
        availableAppliances().some(a => a.id === state?.appliance) ? state.appliance : null;
    closeGalleryViewer();
    render();
    if (Array.isArray(state?.open)) {
        for (const id of state.open.slice(0,50)) {
            if (typeof id !== 'string' || !id.startsWith('section-')) continue;
            const node = document.getElementById(id);
            if (node?.tagName === 'DETAILS' && node.isConnected) node.open = true;
        }
    }
    restorePortalScroll(state);
}

function navigatePortalView(change, key = null, restoreFocus = false) {
    if (!portal) return;
    if (isExpired(portal)) { showExpiredPortal(); return; }
    cancelPortalRestore();
    savePortalView();
    closeGalleryViewer();
    change();
    render();
    window.scrollTo(0,0);
    if (key) {
        const d = document.getElementById('section-' + key);
        if (d?.tagName === 'DETAILS') {
            d.open = true;
            d.scrollIntoView({block:'start'});
        }
    }
    if (restoreFocus) main.querySelector('#appliance-guide-title')?.focus({preventScroll:true});
    savePortalView('push');
}

function bindSectionHistory(details, summary) {
    // Capture before the native toggle, so Back restores the previous accordion.
    summary.addEventListener('click', e => {
        e.preventDefault();
        if (!portal) return;
        if (isExpired(portal)) { showExpiredPortal(); return; }
        cancelPortalRestore();
        savePortalView();
        details.open = !details.open;
        savePortalView('push');
    });
}

function installPortalHistory() {
    const h = portalHistory();
    if (!h) return;
    try { h.scrollRestoration = 'manual'; } catch {}
    window.addEventListener('scroll', () => {
        if (viewRestoring) return;
        clearTimeout(viewSaveTimer);
        viewSaveTimer = setTimeout(() => savePortalView(),110);
    },{passive:true});
    for (const name of ['pointerdown','touchstart','wheel','keydown']) {
        window.addEventListener(name, () => {
            if (viewRestoring) cancelPortalRestore(true);
        },{passive:true});
    }
    window.addEventListener('pagehide', () => {
        if (!viewRestoring) savePortalView();
        cancelPortalRestore();
    });
    window.addEventListener('pageshow', event => {
        if (!event.persisted) return;
        if (isExpired(portal)) showExpiredPortal();
        else void load();
    });
    window.addEventListener('popstate', () => {
        // Never restore a route for a different guest link or an expired stay.
        const current = new URLSearchParams(location.hash.slice(1)).get('g');
        if (current !== token || location.pathname.endsWith('/preview.html') !== owner) {
            location.reload();
            return;
        }
        cancelPortalRestore();
        if (!portal) return;
        if (isExpired(portal)) { showExpiredPortal(); return; }
        if (!confirming) closeConfirmation();
        closeConciergeDialog();
        applyPortalView(readPortalView());
    });
}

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

    if (!['home','stay','explore','info'].includes(t)) return;
    navigatePortalView(() => {
        galleryOpen = false;
        activeApplianceId = null;
        tab = t;
    },key);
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
    if(galleryThumbCleanup){galleryThumbCleanup();galleryThumbCleanup=null;}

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

        const tabSections = portal.sections.filter(s => s.tab === tab);
        for (const s of tabSections) main.append(section(s));
        if (tab === 'stay' && !tabSections.some(isHouseRulesSection)) {
            main.append(section({tab:'stay',section_key:'house-rules',title:'House Rules',builtIn:true}));
        }
    }

    appendRSAinnFooter();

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
    clearPortalHistoryView();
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
    clearPortalHistoryView();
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
            const previous = portal;
            const saved = previous && !viewRestoring ? capturePortalView() : readPortalView();
            const previouslyCheckedIn = hasCheckedIn();
            if (previous && previous.property.slug !== data.property.slug) clearWeather();
            portal = data;
            recordPortalVisit();

            if (previous && !previouslyCheckedIn && hasCheckedIn()) closeConfirmation();
            applyPortalView(saved);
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

async function resolveMedia(data, scope, key, variant='original', force=false) {
    if(!data || !portal || isExpired(portal))throw Error('Media unavailable');
    const cacheKey=scope+':'+(key||'')+':'+variant;
    const generation=mediaGeneration;
    const pendingKey=generation+':'+cacheKey;
    if(mediaInflight.has(pendingKey))return mediaInflight.get(pendingKey);
    if(force)mediaCache.delete(cacheKey);
    const cached=mediaCache.get(cacheKey);
    if(cached && cached.generation===generation && cached.until>Date.now())return cached.result;
    const startedAt=Date.now();
    const request=loadMediaVariant(data,scope,key,variant,generation).then(result=>{
        if(generation!==mediaGeneration || !portal || isExpired(portal))throw Error('Media unavailable');
        mediaCache.set(cacheKey,{result,generation,until:Math.min(startedAt+90000,owner?Infinity:Date.parse(data.expires_at))});
        return result;
    }).finally(()=>mediaInflight.delete(pendingKey));
    mediaInflight.set(pendingKey,request);
    return request;
}
async function loadMediaVariant(data,scope,key,variant,generation) {
    let urls = {}, extra = [], optimized = {};
    if (owner) {
        const selected = scope === 'section'
            ? data.sections.filter(s => s.section_key === key) : [];
        if (selected.length) {
            extra = check(await db.from('section_images').select('*')
                .in('section_id', selected.map(s => s.id))
                .eq('visible', true).order('sort_order'));
        }
        const appliance = scope === 'appliance'
            ? applianceRows(data.appliances).find(a => a.id === key) : null;
        if (scope === 'appliance' && !appliance) throw Error('Appliance unavailable');
        const rows = scope === 'appliance' ? [appliance, ...applianceRows(appliance.instructions), ...applianceRows(appliance.images)] :
            scope === 'hero' ? [data.hero].filter(Boolean) : scope === 'gallery' ? data.gallery : [
            ...selected, ...(data.attractions || []).filter(a => matchesExploreCategory(a,key))
        ];
        const paths = [...new Set(rows.map(r => r.image_url).filter(u => u?.startsWith('private:')).map(u => u.slice(8)).concat(extra.map(r => r.storage_path)))].filter(path=>
            typeof path==='string'&&path.startsWith(data.property.id+'/')&&!path.includes('..')&&!path.includes('\\'));
        const targets=new Map(paths.map(path=>[path,path]));
        if(variant!=='original'&&paths.length){
            try {
                const found=check(await db.rpc('rsainn_staff_media_variants',{p_paths:paths,p_variant:variant}));
                for(const path of paths){
                    const target=found?.[path];
                    if(typeof target==='string'&&target.startsWith(path+'.rsa-v1-')&&new RegExp('^\\.rsa-v1-[0-9a-f]{32}-'+variant+'\\.webp$').test(target.slice(path.length)))targets.set(path,target);
                }
            }catch{}
        }
        function valid(){return generation===mediaGeneration&&portal&&!isExpired(portal);}
        async function sign(list) {
            for(let n=0;n<list.length;n+=100){
                if(!valid())throw Error('Media unavailable');
                const batch=list.slice(n,n+100);
                const signed=check(await db.storage.from('portal-media').createSignedUrls(batch,120));
                const byPath=new Map((signed||[]).filter(x=>x.path&&x.signedUrl&&!x.error&&batch.includes(x.path)).map(x=>[x.path,x.signedUrl]));
                for(const [path,target] of targets)if(byPath.has(target)){urls[path]=byPath.get(target);optimized[path]=target!==path;}
            }
        }
        try{await sign([...new Set(targets.values())]);}
        catch(e){if(variant==='original')throw e;}
        const missing=paths.filter(path=>!urls[path]);
        if(variant!=='original'&&missing.length){
            for(const path of missing)targets.set(path,path);
            try{await sign(missing);}catch{}
        }
    } else {
        const r = await fetch(RSAINN_CONFIG.supabaseUrl + '/functions/v1/portal-media', {
            method: 'POST',
            headers: {'Content-Type':'application/json','apikey':RSAINN_CONFIG.supabaseKey},
            body: JSON.stringify(scope === 'appliance'
                ? {token, scope, appliance_id:key,variant}
                : {token, scope, section_key:key,variant})
        });
        if (!r.ok) throw Error('Media unavailable');
        ({urls, extra,optimized={}} = await r.json());
    }
    return {urls:urls||{},extra:extra||[],optimized};
}

/* =========================================
   AUTOMATIC UPDATES AND EXPIRY
   ========================================= */

installPortalHistory();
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
        updateCheckoutAvailability();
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