
'use strict';

const $ = id => document.getElementById(id);

let stays = [];
let properties = [];
let editing = null;

let staffReady = false;
let refreshing = false;
let saving = false;
let archiving = false;

const form = $('stayForm');

const notice = t => {
    $('notice').textContent = t;
};

function checked(result) {
    if (result.error) throw result.error;
    return result.data;
}

function action(fn) {
    return async e => {
        e?.preventDefault();

        const b = e?.currentTarget;

        if (b instanceof HTMLButtonElement) {
            b.disabled = true;
        }

        try {
            await fn(e);
        } catch (err) {
            notice(err.message || String(err));
        } finally {
            if (b instanceof HTMLButtonElement) {
                b.disabled = false;
            }
        }
    };
}

/* =========================================
   GUEST LINKS AND INVITATIONS
   ========================================= */

function guestUrl(token) {
    const u = new URL('index.html', location.href);

    u.hash = 'g=' + encodeURIComponent(token);

    return u.href;
}

function invitation(s, url) {
    return `Hi ${s.first_name},

We are looking forward to welcoming you to ${property(s).name}!

Your personalised RSAinn Guest Portal will guide you through key collection, directions, parking and check-in.

Once you have arrived and confirmed your check-in, your full guest portal will become available, including Wi-Fi, property information, local attractions and important contacts.

${url}

Please save this link for use throughout your stay and keep it private.

Kind regards,
${s.host_name_override || property(s).host_name || 'RSAinn'} Team
https://rsainn.co.za`;
}

function property(s) {
    return properties.find(
        p => p.id === s.property_id
    ) || {};
}

function link(s) {
    return Array.isArray(s.guest_links)
        ? s.guest_links[0]
        : s.guest_links;
}

function live(s) {
    const l = link(s);
    const p = property(s);

    return !!(
        l?.active &&
        !s.archived_at &&
        s.status === 'active' &&
        p.active &&
        Date.now() < Date.parse(
            l.expires_at_override ||
            `${s.check_out_date}T${s.check_out_override || p.check_out_time}+02:00`
        )
    );
}

/* =========================================
   ELEMENT HELPERS
   ========================================= */

function node(tag, text, cls) {
    const n = document.createElement(tag);

    n.textContent = text;

    if (cls) n.className = cls;

    return n;
}

function button(text, fn) {
    const b = node('button', text);

    b.type = 'button';
    b.onclick = action(fn);

    return b;
}

/* =========================================
   CHECK-IN STATUS AND TIME
   ========================================= */

function arrivalStatus(s) {
    if (s.check_in_status === 'confirmed') {
        return 'confirmed';
    }

    if (s.check_in_status === 'issue_reported') {
        return 'issue_reported';
    }

    return 'pending';
}

function formatConfirmationTime(value, s) {
    if (!value) return 'Not yet confirmed';

    const d = new Date(value);

    if (Number.isNaN(d.getTime())) {
        return 'Time unavailable';
    }

    const options = {
        day: 'numeric',
        month: 'long',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
        timeZone: property(s).timezone ||
            'Africa/Johannesburg'
    };

    try {
        return new Intl.DateTimeFormat(
            'en-ZA',
            options
        ).format(d);
    } catch {
        options.timeZone = 'Africa/Johannesburg';

        return new Intl.DateTimeFormat(
            'en-ZA',
            options
        ).format(d);
    }
}

/* =========================================
   ARRIVAL STATISTICS
   ========================================= */

function createStat(label, value, color) {
    const card = node('div', '');

    Object.assign(card.style, {
        background: '#FFFFFF',
        border: '1px solid #E2DDD3',
        borderRadius: '12px',
        padding: '16px 8px',
        textAlign: 'center',
        minWidth: '0'
    });

    const number = node('strong', String(value));

    Object.assign(number.style, {
        display: 'block',
        fontSize: '30px',
        color: color,
        marginBottom: '6px'
    });

    const title = node('div', label);

    Object.assign(title.style, {
        fontSize: '12px',
        color: '#0F2B26',
        fontWeight: '600',
        overflowWrap: 'anywhere'
    });

    card.append(number, title);

    return card;
}

function renderArrivalSummary() {
    const root = $('records');

    let summary = $('arrivalSummary');

    if (!summary) {
        summary = node('section', '');
        summary.id = 'arrivalSummary';

        root.before(summary);
    }

    summary.replaceChildren();

    Object.assign(summary.style, {
        margin: '18px 0',
        padding: '16px',
        background: '#F4EFE6',
        borderRadius: '14px',
        border: '1px solid #D4AF37'
    });

    const active = stays.filter(s => live(s));

    const pending = active.filter(
        s => arrivalStatus(s) === 'pending'
    ).length;

    const confirmed = active.filter(
        s => arrivalStatus(s) === 'confirmed'
    ).length;

    const issues = active.filter(
        s => arrivalStatus(s) === 'issue_reported'
    ).length;

    const heading = node(
        'h3',
        'Guest arrival monitoring'
    );

    heading.style.color = '#0F2B26';
    heading.style.marginTop = '0';

    const description = node(
        'p',
        'Guests with currently active, unexpired links'
    );

    description.style.color = '#1E433B';
    description.style.fontSize = '13px';

    const grid = node('div', '');

    Object.assign(grid.style, {
        display: 'grid',
        gridTemplateColumns: 'repeat(3, minmax(0, 1fr))',
        gap: '8px'
    });

    grid.append(
        createStat(
            'Awaiting arrival',
            pending,
            '#9A6700'
        ),

        createStat(
            'Checked in',
            confirmed,
            '#1E433B'
        ),

        createStat(
            'Issue reported',
            issues,
            '#8C1D18'
        )
    );

    const footer = node('div', '');

    Object.assign(footer.style, {
        display: 'flex',
        flexWrap: 'wrap',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: '8px',
        marginTop: '12px'
    });

    const updated = node(
        'small',
        'Last refreshed: ' +
        new Intl.DateTimeFormat('en-ZA', {
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit',
            hour12: false,
            timeZone: 'Africa/Johannesburg'
        }).format(new Date()) +
        ' SAST'
    );

    updated.style.color = '#1E433B';

    const refreshButton = button(
        'Refresh now',
        async () => {
            await refresh();
            notice('Guest records refreshed.');
        }
    );

    footer.append(updated, refreshButton);

    summary.append(
        heading,
        description,
        grid,
        footer
    );
}

/* =========================================
   INDIVIDUAL GUEST ARRIVAL STATUS
   ========================================= */

function renderHouseRulesAcknowledgement(s) {
    const row = node('div', '', 'house-rules-acknowledgement');
    Object.assign(row.style, {
        borderTop: '1px solid #D6D0C3',
        paddingTop: '10px',
        marginTop: '10px'
    });

    // Use only the acknowledgement saved against this stay in Supabase.
    // A check-in by itself does not constitute acknowledgement.
    const hasFields = Object.prototype.hasOwnProperty.call(s, 'house_rules_acknowledged_at') &&
        Object.prototype.hasOwnProperty.call(s, 'house_rules_version');
    const at = s.house_rules_acknowledged_at;
    const version = typeof s.house_rules_version === 'string' ? s.house_rules_version.trim() : '';
    const recorded = hasFields && !!at && Number.isFinite(Date.parse(at)) && !!version;

    let label, detail, color;
    if (recorded) {
        label = '✓ House Rules acknowledged';
        detail = 'Acknowledged: ' + formatConfirmationTime(at, s);
        color = '#1E433B';
    } else if (!hasFields) {
        label = 'House Rules status unavailable';
        detail = 'The acknowledgement fields have not been returned by the database.';
        color = '#53665E';
    } else if (at != null || version) {
        label = '⚠ House Rules record incomplete';
        detail = 'Please verify the acknowledgement in Supabase.';
        color = '#8C1D18';
    } else if (arrivalStatus(s) === 'pending') {
        label = '◷ Awaiting House Rules acknowledgement';
        detail = 'The guest must acknowledge the rules when confirming check-in.';
        color = '#9A6700';
    } else {
        label = 'No House Rules acknowledgement recorded';
        detail = 'This stay has no saved acknowledgement.';
        color = '#9A6700';
    }

    const heading = node('strong', label);
    Object.assign(heading.style, {display:'block', fontSize:'14px', color});
    const description = node('p', detail);
    Object.assign(description.style, {fontSize:'13px', color:'#1E433B', margin:'6px 0 0'});
    row.append(heading, description);

    if (recorded) {
        const rulesVersion = node('small', 'Rules version: ' + version);
        Object.assign(rulesVersion.style, {display:'block',fontSize:'12px',color:'#53665E',marginTop:'4px',overflowWrap:'anywhere'});
        row.append(rulesVersion);
    }
    return row;
}

function renderArrivalStatus(s) {
    const status = arrivalStatus(s);

    const panel = node('div', '');

    Object.assign(panel.style, {
        padding: '12px',
        margin: '12px 0',
        borderRadius: '10px',
        border: '1px solid #E2DDD3',
        background: '#F4EFE6'
    });

    let title;
    let color;

    if (status === 'confirmed') {
        title = '✓ Checked in – Everything in order';
        color = '#1E433B';

    } else if (status === 'issue_reported') {
        title = '⚠ Checked in – Issue reported';
        color = '#8C1D18';

    } else {
        title = '◷ Awaiting arrival confirmation';
        color = '#9A6700';
    }

    const heading = node('strong', title);

    Object.assign(heading.style, {
        display: 'block',
        color: color,
        fontSize: '14px'
    });

    panel.append(heading);

    if (s.check_in_confirmed_at) {
        const time = node(
            'p',
            'Confirmed: ' +
            formatConfirmationTime(
                s.check_in_confirmed_at,
                s
            )
        );

        Object.assign(time.style, {
            fontSize: '13px',
            color: '#1E433B',
            margin: '6px 0'
        });

        panel.append(time);

    } else {
        const pending = node(
            'p',
            'Guest has not yet confirmed check-in.'
        );

        Object.assign(pending.style, {
            fontSize: '13px',
            color: '#1E433B',
            margin: '6px 0'
        });

        panel.append(pending);
    }

    panel.append(renderHouseRulesAcknowledgement(s));

    if (status === 'issue_reported') {
        panel.style.border = '1px solid #8C1D18';
        panel.style.background = '#FFF1ED';

        const issueHeading = node(
            'strong',
            'Reported issue'
        );

        issueHeading.style.color = '#8C1D18';

        const issueText = node(
            'p',
            s.check_in_issue ||
            'The guest reported an issue but did not provide a description.'
        );

        Object.assign(issueText.style, {
            color: '#0F2B26',
            whiteSpace: 'pre-wrap',
            overflowWrap: 'anywhere',
            margin: '8px 0'
        });

        panel.append(issueHeading, issueText);

        const contactButton = button(
            'Contact guest about issue',
            () => {
                const phone = String(
                    s.contact_number || ''
                ).trim();

                if (!/^\+[1-9]\d{7,14}$/.test(phone)) {
                    throw Error(
                        'The guest contact number must be in international format.'
                    );
                }

                const message = `Hi ${s.first_name},

Thank you for letting us know about the issue at ${property(s).name || 'your accommodation'}.

We would like to assist you and ensure you have a comfortable and enjoyable stay.

Please let us know if you require any further assistance.

Kind regards,
${s.host_name_override || property(s).host_name || 'RSAinn'} Team`;

                window.open(
                    `https://wa.me/${phone.slice(1)}?text=${encodeURIComponent(message)}`,
                    '_blank',
                    'noopener,noreferrer'
                );
            }
        );

        Object.assign(contactButton.style, {
            background: '#8C1D18',
            color: '#FFFFFF',
            border: 'none',
            borderRadius: '8px',
            padding: '10px 12px',
            marginTop: '6px'
        });

        panel.append(contactButton);
    }

    return panel;
}

/* =========================================
   REFRESH GUEST RECORDS
   ========================================= */

async function refresh() {
    if (refreshing || archiving) return;

    refreshing = true;

    try {
        const records = checked(
            await db
                .from('guest_stays')
                .select(
                    '*,guest_links(token,active,expires_at_override)'
                )
                .is('archived_at', null)
                .order(
                    'check_in_date',
                    { ascending: false }
                )
        );

        stays = records.filter(s => !s.archived_at);

        render();

    } finally {
        refreshing = false;
    }
}

/* =========================================
   RENDER GUEST RECORDS
   ========================================= */

function render() {
    const q = $('search').value.toLowerCase();
    const f = $('filter').value;
    const root = $('records');

    root.replaceChildren();

    renderArrivalSummary();

    for (const s of stays) {
        if (s.archived_at) continue;
        const matchesSearch =
            `${s.first_name} ${s.surname} ${s.contact_number}`
                .toLowerCase()
                .includes(q);

        if (
            !matchesSearch ||
            (f === 'live' && !live(s)) ||
            (f === 'inactive' && live(s)) ||
            (
                f === 'pending' &&
                (
                    !live(s) ||
                    arrivalStatus(s) !== 'pending'
                )
            ) ||
            (
                f === 'confirmed' &&
                (
                    !live(s) ||
                    arrivalStatus(s) !== 'confirmed'
                )
            ) ||
            (
                f === 'issue_reported' &&
                (
                    !live(s) ||
                    arrivalStatus(s) !== 'issue_reported'
                )
            )
        ) continue;

        const r = node('article', '', 'record');
        const l = link(s);

        r.append(
            node(
                'h3',
                `${s.first_name} ${s.surname}`
            ),

            node(
                'p',
                `${property(s).name || ''} · ${s.check_in_date} → ${s.check_out_date}\n${s.adults} adults · ${s.children} children · ${s.contact_number}`
            ),

            node(
                'p',
                live(s)
                    ? 'Live link'
                    : 'Inactive or expired',
                'muted'
            )
        );

        /* New arrival confirmation panel. */

        r.append(renderArrivalStatus(s));

        const bar = node('div', '', 'toolbar');

        bar.append(
            button('Edit', () => edit(s))
        );

        if (l) {
            const url = guestUrl(l.token);

            bar.append(
                button(
                    'Copy link',
                    async () => {
                        await navigator.clipboard.writeText(
                            url
                        );

                        notice('Link copied.');
                    }
                ),

                button(
                    'Preview guest',
                    () => window.open(
                        url,
                        '_blank',
                        'noopener,noreferrer'
                    )
                ),

                button(
                    'WhatsApp',
                    () => {
                        const phone =
                            s.contact_number.trim();

                        if (
                            !/^\+[1-9]\d{7,14}$/.test(phone)
                        ) {
                            throw Error(
                                'Edit the contact number to international format, e.g. +27 followed by the number without its leading zero.'
                            );
                        }

                        window.open(
                            `https://wa.me/${phone.slice(1)}?text=${encodeURIComponent(invitation(s, url))}`,
                            '_blank',
                            'noopener,noreferrer'
                        );
                    }
                ),

                button(
                    'Email',
                    () => {
                        if (!s.email) {
                            throw Error(
                                'Add an email address first.'
                            );
                        }

                        location.href =
                            `mailto:${encodeURIComponent(s.email)}?subject=${encodeURIComponent('Your RSAinn Guest Portal')}&body=${encodeURIComponent(invitation(s, url))}`;
                    }
                ),

                button(
                    l.active
                        ? 'Deactivate'
                        : 'Activate',

                    async () => {
                        checked(
                            await db
                                .from('guest_links')
                                .update({
                                    active: !l.active
                                })
                                .eq('stay_id', s.id)
                                .select('stay_id')
                                .single()
                        );

                        await refresh();
                    }
                )
            );
        }

        const deleteButton = button(
            'Delete',
            () => archiveGuestPortal(s)
        );
        deleteButton.title = 'Permanently disable the guest links and archive this portal';
        Object.assign(deleteButton.style, {
            background: '#8C1D18',
            color: '#FFFFFF',
            border: '1px solid #8C1D18'
        });
        bar.append(deleteButton);

        r.append(bar);

        root.append(r);
    }

    if (!root.children.length) {
        root.append(
            node(
                'p',
                'No matching guest records.'
            )
        );
    }
}

/* =========================================
   ARCHIVE GUEST PORTAL AND REVOKE LINKS
   ========================================= */

async function archiveGuestPortal(s) {
    if (!staffReady) throw Error('Staff access required.');
    if (archiving || refreshing || saving) {
        notice('Please wait for the current operation to finish.');
        return;
    }

    const name = [s.first_name, s.surname].filter(Boolean).join(' ');
    const confirmed = window.confirm(
        'Delete this guest portal for ' + name + '?\n\n' +
        (property(s).name || 'Guest accommodation') + ' · ' +
        s.check_in_date + ' to ' + s.check_out_date + '\n\n' +
        'All guest links for this stay will stop working and the record will be removed from the dashboard. ' +
        'An archived record will be retained. This does not cancel or modify any external booking.'
    );
    if (!confirmed) return;

    archiving = true;
    try {
        const result = checked(await db.rpc('archive_guest_portal', {
            p_stay_id: s.id
        }));
        if (!result?.success) {
            throw Error(result?.message || 'Guest portal could not be deleted.');
        }

        // Remove the record immediately, even if the following refresh fails.
        stays = stays.filter(record => record.id !== s.id);
        if (editing === s.id) {
            editing = null;
            form.reset();
            $('editor').hidden = true;
        }
        render();
        notice('Guest portal deleted from the dashboard. All links revoked.');
    } finally {
        archiving = false;
    }

    try {
        await refresh();
    } catch {
        notice('Guest portal archived and all links revoked. Refresh the dashboard to update other records.');
    }
}

/* =========================================
   ARRIVAL FILTER OPTIONS
   ========================================= */

function setupArrivalFilters() {
    const filter = $('filter');

    const options = [
        ['pending', 'Awaiting arrival'],
        ['confirmed', 'Checked in'],
        ['issue_reported', 'Issue reported']
    ];

    for (const [value, label] of options) {
        const exists = [...filter.options].some(
            o => o.value === value
        );

        if (exists) continue;

        const opt = node('option', label);

        opt.value = value;

        filter.append(opt);
    }
}

/* =========================================
   CREATE AND EDIT GUEST PORTALS
   ========================================= */

function edit(s = null) {
    if (archiving || s?.archived_at) {
        notice('This guest portal is not available to edit right now.');
        return;
    }
    editing = s?.id || null;

    form.reset();

    $('editorTitle').textContent = s
        ? 'Edit guest portal'
        : 'Create guest portal';

    if (s) {
        for (const el of form.elements) {
            if (
                el.name &&
                Object.hasOwn(s, el.name)
            ) {
                el.value = s[el.name] ?? '';
            }
        }

    } else {
        form.elements.property_id.value =
            properties.find(p => p.active)?.id || '';

        form.elements.personalised_message.value =
            'We hope you have a wonderful stay with us and enjoy your time on the South Coast.';
    }

    $('editor').hidden = false;

    $('editor').scrollIntoView({
        behavior: 'smooth'
    });
}

form.onsubmit = action(async () => {
    if (archiving) { notice('Please wait for the current operation to finish.'); return; }
    const save = $('saveStay');

    save.disabled = true;
    saving = true;

    try {
        const v = Object.fromEntries(
            new FormData(form)
        );

        for (const k in v) {
            v[k] = v[k].trim();
        }

        for (
            const k of [
                'email',
                'check_in_override',
                'check_out_override',
                'host_name_override',
                'host_phone_override',
                'host_email_override',
                'internal_notes',
                'personalised_message'
            ]
        ) {
            v[k] = v[k] || null;
        }

        v.adults = Number(v.adults);
        v.children = Number(v.children);

        if (
            !v.first_name ||
            !v.surname ||
            !v.contact_number ||
            v.adults + v.children < 1 ||
            v.check_out_date <= v.check_in_date
        ) {
            throw Error(
                'Check guest details, guest count and stay dates.'
            );
        }

        if (
            !/^\+[1-9]\d{7,14}$/.test(v.contact_number)
        ) {
            throw Error(
                'Use international phone format, e.g. +27 followed by the number without its leading zero.'
            );
        }

        const result = editing
            ? await db
                .from('guest_stays')
                .update(v)
                .eq('id', editing)
                .is('archived_at', null)
                .select('id')
                .single()

            : await db
                .from('guest_stays')
                .insert(v)
                .select('id')
                .single();

        checked(result);

        $('editor').hidden = true;

        notice('Guest portal saved.');

        await refresh();

    } finally {
        save.disabled = false;
        saving = false;
    }
});

/* =========================================
   STAFF AUTHENTICATION
   ========================================= */

async function verify(user) {
    const p = checked(
        await db
            .from('staff_profiles')
            .select('full_name,role,active')
            .eq('user_id', user.id)
            .maybeSingle()
    );

    if (!p?.active) {
        staffReady = false;

        await db.auth.signOut();

        throw Error(
            'Not authorised for staff access.'
        );
    }

    properties = checked(
        await db
            .from('properties')
            .select('*')
    );

    const sel = form.elements.property_id;

    sel.replaceChildren();

    for (const prop of properties) {
        const opt = node('option', prop.name);

        opt.value = prop.id;

        sel.append(opt);
    }

    setupArrivalFilters();

    await refresh();

    $('welcome').textContent =
        `Welcome, ${p.full_name}`;

    $('login').hidden = true;
    $('dashboard').hidden = false;

    staffReady = true;
}

/* =========================================
   LOGIN
   ========================================= */

$('loginForm').onsubmit = action(async () => {
    const f = $('loginForm');

    try {
        const d = checked(
            await db.auth.signInWithPassword({
                email: f.elements.email.value.trim(),
                password: f.elements.password.value
            })
        );

        await verify(d.user);

        notice('');

    } finally {
        f.elements.password.value = '';
    }
});

/* =========================================
   STAFF DASHBOARD CONTROLS
   ========================================= */

$('logout').onclick = action(async () => {
    staffReady = false;

    checked(await db.auth.signOut());

    location.reload();
});

$('newStay').onclick = () => edit();

$('cancelEdit').onclick = () => {
    $('editor').hidden = true;
};

$('search').oninput = render;

$('filter').onchange = render;

$('ownerPreview').onclick = () => window.open(
    new URL('preview.html', location.href),
    '_blank',
    'noopener,noreferrer'
);

/* =========================================
   AUTOMATIC ARRIVAL MONITORING
   ========================================= */

async function backgroundRefresh() {
    if (
        !staffReady ||
        refreshing ||
        saving ||
        archiving ||
        document.hidden ||
        !$('editor').hidden
    ) return;

    try {
        await refresh();

    } catch (err) {
        console.warn(
            'Automatic guest refresh failed:',
            err
        );
    }
}

/* Refresh arrival statuses every 15 seconds. */

setInterval(
    backgroundRefresh,
    15000
);

/* Refresh when returning to the dashboard. */

document.addEventListener(
    'visibilitychange',
    () => {
        if (!document.hidden) {
            backgroundRefresh();
        }
    }
);

/* =========================================
   RESTORE EXISTING STAFF SESSION
   ========================================= */

(async () => {
    try {
        const { data } = await db.auth.getUser();

        if (data?.user) {
            await verify(data.user);
        }

    } catch (e) {
        notice(e.message);
    }
})();