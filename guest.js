
'use strict';

const main = document.getElementById('main');
const nav = document.getElementById('nav');

const owner = location.pathname.endsWith('/preview.html');
const token = new URLSearchParams(location.hash.slice(1)).get('g');

let portal;
let tab = 'home';
let busy = false;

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

    try {
        const u = new URL(url, location.href);

        if (
            u.protocol !== 'https:' &&
            u.origin !== location.origin
        ) return;

        const i = el('img');

        i.src = u.href;
        i.alt = alt || '';
        i.loading = 'lazy';
        i.referrerPolicy = 'no-referrer';

        root.append(i);

    } catch {}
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

function contact(root) {
    const h = portal.host || {};
    const p = phone(h.phone);

    root.append(el('p', h.name || 'RSAinn'));

    if (/^\+?[0-9]{7,15}$/.test(p)) {
        addLink(root, 'Call host', 'tel:' + p);

        if (p.startsWith('+')) {
            addLink(
                root,
                'WhatsApp host',
                'https://wa.me/' + p.slice(1)
            );
        }
    }

    if (h.email) {
        addLink(root, 'Email host', 'mailto:' + h.email);
    }

    if (!p && !h.email) {
        root.append(
            el(
                'p',
                'Host contact details are not yet configured.',
                'muted'
            )
        );
    }
}

function section(s) {
    const d = el('details');

    d.id = 'section-' + s.section_key;

    d.append(el('summary', s.title));

    if (s.subtitle) {
        d.append(el('p', s.subtitle));
    }

    if (s.image_url) {
        image(d, s.image_url, s.title);
    }

    if (s.content) {
        d.append(el('p', s.content));
    }

    for (const a of s.photos || []) {
        image(d, a.url, a.caption);

        if (a.caption) {
            d.append(el('p', a.caption));
        }
    }

    if (s.action_url) {
        addLink(
            d,
            s.action_label || 'Open link',
            s.action_url
        );
    }

    const p = portal.property;
    const g = portal.guest;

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

        if (p.directions_url) {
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
    }

    if (tab === 'explore') {
        const cats = {
            beaches: ['beach', 'beaches'],
            restaurants: ['restaurant', 'restaurants'],
            activities: ['activity', 'activities'],
            attractions: ['attraction', 'attractions'],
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

function isExpired(data) {
    if (owner || !data?.expires_at) return false;

    const expiry = Date.parse(data.expires_at);

    return Number.isFinite(expiry) &&
        Date.now() >= expiry;
}

function go(t, key) {
    if (!portal) return;

    if (isExpired(portal)) {
        showExpiredPortal();
        return;
    }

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

function render() {
    if (!portal) return;

    if (isExpired(portal)) {
        showExpiredPortal();
        return;
    }

    document.title = 'Guest Portal | RSAinn';

    main.replaceChildren();
    nav.replaceChildren();

    nav.hidden = false;

    const p = portal.property;
    const g = portal.guest;

    if (owner) {
        const staff = el('article', null, 'panel');

        staff.append(
            el('strong', 'Staff preview — sample guest')
        );

        addLink(
            staff,
            'Staff administration',
            new URL('admin.html', location.href).href
        );

        main.append(staff);
    }

    if (tab === 'home') {
        main.append(
            el('h1', 'Welcome, ' + g.first_name),
            el('p', p.name)
        );

        const hero = el('article');

        if (portal.gallery?.[0]) {
            image(
                hero,
                portal.gallery[0].image_url,
                portal.gallery[0].title
            );
        }

        for (
            const s of portal.sections.filter(
                s =>
                    s.tab === 'home' &&
                    ['welcome', 'gallery', 'website']
                        .includes(s.section_key)
            )
        ) {
            if (s.image_url) {
                image(hero, s.image_url, s.title);
            }

            for (const a of s.photos || []) {
                image(hero, a.url, a.caption);

                if (a.caption) {
                    hero.append(el('p', a.caption));
                }
            }
        }

        hero.append(
            el('h2', 'Your coastal getaway awaits'),
            el(
                'p',
                g.personalised_message ||
                'Welcome to RSAinn. Enjoy your stay on the South Coast.'
            )
        );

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

        hero.append(dates);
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

        if (portal.gallery?.length) {
            main.append(el('h2', 'Property gallery'));

            for (const a of portal.gallery) {
                const c = el('article');

                image(c, a.image_url, a.title);

                if (a.caption) {
                    c.append(el('p', a.caption));
                }

                main.append(c);
            }
        }

        for (
            const s of portal.sections.filter(
                s =>
                    s.tab === 'home' &&
                    !['welcome', 'gallery', 'website']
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

    for (
        const [t, icon, label] of [
            ['home', '⌂', 'Home'],
            ['stay', '▣', 'Stay'],
            ['explore', '◇', 'Explore'],
            ['info', 'ⓘ', 'Info']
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

    return {
        success: true,
        property: p,

        guest: {
            first_name: 'Sample guest',
            check_in_time: p.check_in_time,
            check_out_time: p.check_out_time,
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
        attractions
    };
}

/* =========================================
   EXPIRED GUEST PORTAL LANDING PAGE
   ========================================= */

function showExpiredPortal() {
    portal = null;
    tab = 'home';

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
        '★ Leave us a review',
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
   PORTAL ERROR AND EXPIRY HANDLING
   ========================================= */

function fail(message) {
    if (
        !owner &&
        message === 'Your guest portal has expired.'
    ) {
        showExpiredPortal();
        return;
    }

    portal = null;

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
   LOAD GUEST PORTAL
   ========================================= */

async function load() {
    if (busy) return;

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

        try {
            await resolveMedia(data);

        } catch (mediaError) {
            console.warn(
                'Portal media could not be loaded:',
                mediaError
            );

            for (
                const r of [
                    ...(data.sections || []),
                    ...(data.gallery || []),
                    ...(data.attractions || [])
                ]
            ) {
                if (
                    r.image_url?.startsWith('private:')
                ) {
                    r.image_url = null;
                }
            }

            for (const s of data.sections || []) {
                s.photos = [];
            }
        }

        // Recheck expiry after loading photographs.
        if (isExpired(data)) {
            showExpiredPortal();
            return;
        }

        if (
            JSON.stringify(data) !==
            JSON.stringify(portal)
        ) {
            const open = [
                ...main.querySelectorAll('details[open]')
            ].map(d => d.id);

            portal = data;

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

async function resolveMedia(data) {
    let urls = {};
    let extra = [];

    if (owner) {
        const ids = data.sections.map(s => s.id);

        if (ids.length) {
            extra = check(
                await db
                    .from('section_images')
                    .select('*')
                    .in('section_id', ids)
                    .eq('visible', true)
                    .order('sort_order')
            ).map(
                r => ({
                    ...r,
                    section_key:
                        data.sections.find(
                            s => s.id === r.section_id
                        )?.section_key
                })
            );
        }

        const paths = [
            ...data.sections,
            ...data.gallery,
            ...data.attractions
        ]
            .map(r => r.image_url)
            .filter(u => u?.startsWith('private:'))
            .map(u => u.slice(8))
            .concat(
                extra.map(r => r.storage_path)
            );

        for (const path of new Set(paths)) {
            const r = await db.storage
                .from('portal-media')
                .createSignedUrl(path, 120);

            if (r.data) {
                urls[path] = r.data.signedUrl;
            }
        }

    } else {
        const r = await fetch(
            RSAINN_CONFIG.supabaseUrl +
            '/functions/v1/portal-media',

            {
                method: 'POST',

                headers: {
                    'Content-Type': 'application/json',
                    'apikey': RSAINN_CONFIG.supabaseKey
                },

                body: JSON.stringify({ token })
            }
        );

        if (!r.ok) {
            throw Error('Media unavailable');
        }

        ({ urls, extra } = await r.json());
    }

    for (
        const r of [
            ...data.sections,
            ...data.gallery,
            ...data.attractions
        ]
    ) {
        if (r.image_url?.startsWith('private:')) {
            r.image_url =
                urls[r.image_url.slice(8)] || null;
        }
    }

    for (const s of data.sections) {
        s.photos = extra
            .filter(
                r =>
                    r.section_key === s.section_key &&
                    urls[r.storage_path]
            )
            .map(
                r => ({
                    url: urls[r.storage_path],
                    caption: r.caption
                })
            );
    }
}

/* =========================================
   AUTOMATIC UPDATES AND EXPIRY MONITORING
   ========================================= */

// Initial portal load.
load();

// Refresh portal content every 15 seconds.
setInterval(() => {
    if (isExpired(portal)) {
        showExpiredPortal();
    }

    if (!document.hidden) {
        load();
    }
}, 15000);

// Check expiry every second while the page is open.
setInterval(() => {
    if (isExpired(portal)) {
        showExpiredPortal();
    }
}, 1000);

// Refresh when the guest returns to the page.
document.addEventListener(
    'visibilitychange',
    () => {
        if (!document.hidden) {
            if (isExpired(portal)) {
                showExpiredPortal();
            }

            load();
        }
    }
);

// Reload when the personalised guest token changes.
window.addEventListener(
    'hashchange',
    () => location.reload()
);
