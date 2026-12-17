
'use strict';
const $=id=>document.getElementById(id), el=(tag,text)=>{const n=document.createElement(tag);if(text!=null)n.textContent=text;return n;};
const check=r=>{if(r.error)throw Error(r.error.message);return r.data;};
let props=[], sections=[], attractions=[], gallery=[], role='', generation=0;
const schemas={properties:[['name','Property name'],['address','Address'],['description','Description','textarea'],['check_in_time','Check-in time','time'],['check_out_time','Checkout time','time'],['host_name','Host name'],['host_phone','Host phone (+27…)','tel'],['host_email','Host email','email'],['wifi_name','Wi-Fi network'],['wifi_password','Wi-Fi password'],['directions_url','Directions URL','url'],['website_url','Website URL','url']],portal_sections:[['title','Title'],['subtitle','Subtitle'],['content','Instructions / content','textarea'],['image_url','Photograph','media'],['action_label','Button label'],['action_url','Button URL','url'],['sort_order','Display order','number'],['visible','Visible','checkbox']],local_attractions:[['category','Category','category'],['name','Name'],['description','Description','textarea'],['address','Address'],['distance','Distance'],['contact_number','Contact number'],['website_url','Website URL','url'],['directions_url','Directions URL','url'],['image_url','Photograph','media'],['sort_order','Display order','number'],['visible','Visible','checkbox']],property_gallery:[['image_url','Photograph','media'],['title','Title'],['caption','Caption','textarea'],['sort_order','Display order','number'],['visible','Visible','checkbox']]};
function editor(table,row,root){const f=el('form');const msg=el('p');msg.setAttribute('role','status');const fields=schemas[table];const uploads={};for(const [key,label,type] of fields){const l=el('label',label);let input;if(type==='media'){input=el('input');input.type='hidden';input.value=row[key]||'';const picker=el('input');picker.type='file';picker.accept='image/jpeg,image/png,image/webp';uploads[key]=picker;l.append(picker);const note=el('p',row[key]?'Existing photograph retained unless replaced.':'Choose a photograph from your device.');l.append(note);const clear=el('button','Remove photograph');clear.type='button';clear.onclick=()=>{input.value='';picker.value='';note.textContent='Photograph will be removed on save.';};l.append(clear);}else if(type==='category'){input=el('select');for(const c of ['beaches','restaurants','activities','attractions','shopping']){const o=el('option',c);o.value=c;input.append(o);}if(row[key]&&!Array.from(input.options).some(o=>o.value===row[key])){const o=el('option',row[key]);o.value=row[key];input.append(o);}}else{input=el(type==='textarea'?'textarea':'input');if(type!=='textarea')input.type=type||'text';else input.rows=5;}input.name=key;if(type==='checkbox')input.checked=row[key]??true;else input.value=type==='time'?(row[key]||'').slice(0,5):row[key]??(type==='number'?0:type==='category'?'beaches':'');if(['name','title'].includes(key)&&table!=='property_gallery'||type==='time')input.required=true;l.append(input);f.append(l);}const b=el('button',row.id?'Save changes':'Add entry');b.type='submit';f.append(b,msg);if(table==='properties'&&!['owner','admin'].includes(role)){for(const i of f.elements)i.disabled=true;msg.textContent='Only owners and admins may edit property settings.';}const pid=$('property').value;f.onsubmit=async e=>{e.preventDefault();b.disabled=true;msg.textContent='Saving…';try{const v={};for(const [key,,type] of fields){const i=f.elements[key];v[key]=type==='checkbox'?i.checked:type==='number'?Number(i.value):i.value.trim()||null;if(type==='media'&&uploads[key].files[0]){const file=uploads[key].files[0];const ext={'image/jpeg':'jpg','image/png':'png','image/webp':'webp'}[file.type];if(!ext||file.size>10485760)throw Error('Choose JPG, PNG or WebP up to 10 MB.');const path=pid+'/'+crypto.randomUUID()+'.'+ext;check(await db.storage.from('portal-media').upload(path,file,{contentType:file.type}));v[key]='private:'+path;}if(key==='image_url'&&table==='property_gallery'&&!v[key])throw Error('Choose a photograph.');if(type==='url'&&v[key]&&new URL(v[key]).protocol!=='https:')throw Error('Please use HTTPS URLs.');}if(row.id){let q=db.from(table).update(v).eq('id',row.id);if(table!=='properties')q=q.eq('property_id',pid);check(await q.select('id').single());}else{check(await db.from(table).insert({...v,property_id:pid}).select('id').single());}msg.textContent='Saved successfully.';if($('property').value===pid){await load();$('status').textContent='Changes saved successfully.';}}catch(err){msg.textContent=err.message;}finally{b.disabled=false;}};root.append(f);if(table==='portal_sections'&&row.id)extraImages(row,root);}
function collection(table,rows,root){root.replaceChildren();for(const row of rows){const d=el('details');d.append(el('summary',(row.name||row.title||row.image_url)+(row.visible?'':' (hidden)')));editor(table,row,d);root.append(d);}const d=el('details');d.append(el('summary','Add new entry'));editor(table,{},d);root.append(d);}
function showSection(){const root=$('sections');root.replaceChildren();const row=sections.find(s=>s.id===$('page').value);if(row)editor('portal_sections',row,root);}
async function load(){const g=++generation,pid=$('property').value,old=$('page').value;const [p,s,a,i]=await Promise.all([db.from('properties').select('*').eq('id',pid).single(),...['portal_sections','local_attractions','property_gallery'].map(t=>db.from(t).select('*').eq('property_id',pid).order('sort_order'))]);if(g!==generation)return;const property=check(p);sections=check(s);attractions=check(a);gallery=check(i);$('settings').replaceChildren();editor('properties',property,$('settings'));$('page').replaceChildren();for(const row of sections){const o=el('option',`${row.tab.toUpperCase()} · ${row.title}`);o.value=row.id;$('page').append(o);}if(sections.some(s=>s.id===old))$('page').value=old;showSection();collection('local_attractions',attractions,$('attractions'));collection('property_gallery',gallery,$('gallery'));}
async function init(){try{const u=check(await db.auth.getUser()).user;if(!u)throw Error('Sign in through the staff dashboard first.');const p=check(await db.from('staff_profiles').select('active,role').eq('user_id',u.id).maybeSingle());if(!p?.active)throw Error('Staff access required.');role=p.role;props=check(await db.from('properties').select('id,name').order('name'));for(const p of props){const o=el('option',p.name);o.value=p.id;$('property').append(o);}if(!props.length)throw Error('No properties available.');await load();$('workspace').hidden=false;$('status').textContent='Staff access verified.';}catch(e){$('status').textContent=e.message;}}
$('property').onchange=()=>load().catch(e=>{$('status').textContent=e.message;});$('page').onchange=showSection;init();

async function extraImages(row,root){const panel=el('section');panel.append(el('h3','Additional page photographs'));const picker=el('input');picker.type='file';picker.multiple=true;picker.accept='image/jpeg,image/png,image/webp';const b=el('button','Upload selected photographs'),msg=el('p');panel.append(picker,b,msg);root.append(panel);const pid=row.property_id;async function refresh(){for(const n of [...panel.querySelectorAll('.media-entry')])n.remove();const rows=check(await db.from('section_images').select('*').eq('section_id',row.id).order('sort_order'));for(const r of rows){const d=el('div');d.className='media-entry';const signed=check(await db.storage.from('portal-media').createSignedUrl(r.storage_path,300));const img=el('img');img.src=signed.signedUrl;img.style.maxWidth='180px';const cap=el('input');cap.value=r.caption||'';cap.placeholder='Caption';const order=el('input');order.type='number';order.value=r.sort_order;const save=el('button','Save caption / order');save.onclick=async()=>{try{check(await db.from('section_images').update({caption:cap.value,sort_order:Number(order.value)}).eq('id',r.id));msg.textContent='Saved';await refresh();}catch(e){msg.textContent=e.message;}};const del=el('button','Remove from page');del.onclick=async()=>{try{check(await db.from('section_images').delete().eq('id',r.id));await refresh();}catch(e){msg.textContent=e.message;}};d.append(img,cap,order,save,del);panel.append(d);}}b.onclick=async()=>{b.disabled=true;try{let order=Date.now()%1000000000;for(const file of picker.files){const ext={'image/jpeg':'jpg','image/png':'png','image/webp':'webp'}[file.type];if(!ext||file.size>10485760)throw Error('Choose JPG, PNG or WebP up to 10 MB.');const path=pid+'/'+crypto.randomUUID()+'.'+ext;check(await db.storage.from('portal-media').upload(path,file,{contentType:file.type}));check(await db.from('section_images').insert({section_id:row.id,storage_path:path,sort_order:order++}));}picker.value='';msg.textContent='Uploaded';await refresh();}catch(e){msg.textContent=e.message;}finally{b.disabled=false;}};try{await refresh();}catch(e){msg.textContent=e.message;}}

const $ = id => document.getElementById(id);

const el = (tag, text) => {
    const n = document.createElement(tag);

    if (text != null) {
        n.textContent = text;
    }

    return n;
};

const check = r => {
    if (r.error) {
        throw Error(r.error.message);
    }

    return r.data;
};

let props = [];
let sections = [];
let attractions = [];
let gallery = [];
let role = '';
let generation = 0;

/* =========================================
   CMS FIELD CONFIGURATION
   ========================================= */

const schemas = {

    properties: [
        ['name', 'Property name'],
        ['address', 'Address'],
        ['description', 'Description', 'textarea'],
        ['check_in_time', 'Check-in time', 'time'],
        ['check_out_time', 'Checkout time', 'time'],
        ['host_name', 'Host name'],
        ['host_phone', 'Host phone (+27…)', 'tel'],
        ['host_email', 'Host email', 'email'],
        ['wifi_name', 'Wi-Fi network'],
        ['wifi_password', 'Wi-Fi password'],
        ['directions_url', 'Directions URL', 'url'],
        ['website_url', 'Website URL', 'url']
    ],

    portal_sections: [
        ['title', 'Title'],
        ['subtitle', 'Subtitle'],
        ['content', 'Instructions / content', 'textarea'],
        ['image_url', 'Photograph', 'media'],
        ['action_label', 'Button label'],
        ['action_url', 'Button URL', 'url'],
        ['sort_order', 'Display order', 'number'],
        ['visible', 'Visible', 'checkbox']
    ],

    local_attractions: [
        ['category', 'Category', 'category'],
        ['name', 'Name'],
        ['description', 'Description', 'textarea'],
        ['address', 'Address'],
        ['distance', 'Distance'],
        ['contact_number', 'Contact number'],
        ['website_url', 'Website URL', 'url'],
        ['directions_url', 'Directions URL', 'url'],
        ['image_url', 'Photograph', 'media'],
        ['sort_order', 'Display order', 'number'],
        ['visible', 'Visible', 'checkbox']
    ],

    property_gallery: [
        ['image_url', 'Photograph', 'media'],
        ['title', 'Title'],
        ['caption', 'Caption', 'textarea'],
        ['sort_order', 'Display order', 'number'],
        ['visible', 'Visible', 'checkbox']
    ]
};

/* =========================================
   CONTENT EDITOR
   ========================================= */

function editor(table, row, root) {

    const f = el('form');
    const msg = el('p');

    msg.setAttribute('role', 'status');

    const fields = schemas[table];
    const uploads = {};

    for (const [key, label, type] of fields) {

        const l = el('label', label);

        let input;

        /* Photograph upload field */

        if (type === 'media') {

            input = el('input');
            input.type = 'hidden';
            input.value = row[key] || '';

            const picker = el('input');

            picker.type = 'file';
            picker.accept =
                'image/jpeg,image/png,image/webp';

            uploads[key] = picker;

            l.append(picker);

            const note = el(
                'p',
                row[key]
                    ? 'Existing photograph retained unless replaced.'
                    : 'Choose a photograph from your device.'
            );

            l.append(note);

            const clear = el(
                'button',
                'Remove photograph'
            );

            clear.type = 'button';

            clear.onclick = () => {

                input.value = '';
                picker.value = '';

                note.textContent =
                    'Photograph will be removed on save.';
            };

            l.append(clear);

        /* Attraction category selector */

        } else if (type === 'category') {

            input = el('select');

            for (
                const c of [
                    'beaches',
                    'restaurants',
                    'activities',
                    'attractions',
                    'shopping'
                ]
            ) {

                const o = el('option', c);

                o.value = c;

                input.append(o);
            }

            if (
                row[key] &&
                !Array.from(input.options).some(
                    o => o.value === row[key]
                )
            ) {

                const o = el(
                    'option',
                    row[key]
                );

                o.value = row[key];

                input.append(o);
            }

        /* Standard input fields */

        } else {

            input = el(
                type === 'textarea'
                    ? 'textarea'
                    : 'input'
            );

            if (type !== 'textarea') {
                input.type = type || 'text';
            } else {
                input.rows = 5;
            }
        }

        input.name = key;

        if (type === 'checkbox') {

            input.checked = row[key] ?? true;

        } else {

            input.value =
                type === 'time'
                    ? (row[key] || '').slice(0, 5)
                    : row[key] ?? (
                        type === 'number'
                            ? 0
                            : type === 'category'
                                ? 'beaches'
                                : ''
                    );
        }

        if (
            (
                ['name', 'title'].includes(key) &&
                table !== 'property_gallery'
            ) ||
            type === 'time'
        ) {
            input.required = true;
        }

        l.append(input);

        f.append(l);
    }

    /* Save button */

    const b = el(
        'button',
        row.id
            ? 'Save changes'
            : 'Add entry'
    );

    b.type = 'submit';

    f.append(b, msg);

    /* Property settings permissions */

    if (
        table === 'properties' &&
        !['owner', 'admin'].includes(role)
    ) {

        for (const i of f.elements) {
            i.disabled = true;
        }

        msg.textContent =
            'Only owners and admins may edit property settings.';
    }

    const pid = $('property').value;

    /* Save content */

    f.onsubmit = async e => {

        e.preventDefault();

        b.disabled = true;

        msg.textContent = 'Saving…';

        try {

            const v = {};

            for (const [key, , type] of fields) {

                const i = f.elements[key];

                v[key] =
                    type === 'checkbox'
                        ? i.checked
                        : type === 'number'
                            ? Number(i.value)
                            : i.value.trim() || null;

                /* Upload private photograph */

                if (
                    type === 'media' &&
                    uploads[key].files[0]
                ) {

                    const file =
                        uploads[key].files[0];

                    const ext = {
                        'image/jpeg': 'jpg',
                        'image/png': 'png',
                        'image/webp': 'webp'
                    }[file.type];

                    if (
                        !ext ||
                        file.size > 10485760
                    ) {
                        throw Error(
                            'Choose JPG, PNG or WebP up to 10 MB.'
                        );
                    }

                    const path =
                        pid + '/' +
                        crypto.randomUUID() +
                        '.' + ext;

                    check(
                        await db.storage
                            .from('portal-media')
                            .upload(
                                path,
                                file,
                                {
                                    contentType:
                                        file.type
                                }
                            )
                    );

                    v[key] = 'private:' + path;
                }

                if (
                    key === 'image_url' &&
                    table === 'property_gallery' &&
                    !v[key]
                ) {
                    throw Error(
                        'Choose a photograph.'
                    );
                }

                if (
                    type === 'url' &&
                    v[key] &&
                    new URL(v[key]).protocol !== 'https:'
                ) {
                    throw Error(
                        'Please use HTTPS URLs.'
                    );
                }
            }

            /* Update existing record */

            if (row.id) {

                let q = db
                    .from(table)
                    .update(v)
                    .eq('id', row.id);

                if (table !== 'properties') {

                    q = q.eq(
                        'property_id',
                        pid
                    );
                }

                check(
                    await q
                        .select('id')
                        .single()
                );

            /* Create new record */

            } else {

                check(
                    await db
                        .from(table)
                        .insert({
                            ...v,
                            property_id: pid
                        })
                        .select('id')
                        .single()
                );
            }

            msg.textContent =
                'Saved successfully.';

            if ($('property').value === pid) {

                await load();

                $('status').textContent =
                    'Changes saved successfully.';
            }

        } catch (err) {

            msg.textContent = err.message;

        } finally {

            b.disabled = false;
        }
    };

    root.append(f);

    /* Additional page photographs */

    if (
        table === 'portal_sections' &&
        row.id
    ) {

        extraImages(row, root);
    }
}

/* =========================================
   COLLECTION EDITOR
   ========================================= */

function collection(table, rows, root) {

    root.replaceChildren();

    for (const row of rows) {

        const d = el('details');

        d.append(
            el(
                'summary',
                (
                    row.name ||
                    row.title ||
                    row.image_url
                ) +
                (row.visible ? '' : ' (hidden)')
            )
        );

        editor(table, row, d);

        root.append(d);
    }

    const d = el('details');

    d.append(
        el('summary', 'Add new entry')
    );

    editor(table, {}, d);

    root.append(d);
}

/* =========================================
   ORGANISED PORTAL PAGE SELECTOR
   ========================================= */

function organisePages(previousPage) {

    const page = $('page');

    page.replaceChildren();

    /* Fixed guest portal navigation order */

    const tabOrder = [
        'home',
        'stay',
        'explore',
        'info'
    ];

    const tabLabels = {
        home: 'HOME',
        stay: 'STAY',
        explore: 'EXPLORE',
        info: 'INFO'
    };

    /* Preserve any additional categories */

    const extraTabs = [
        ...new Set(
            sections.map(s => s.tab)
        )
    ].filter(
        tab => !tabOrder.includes(tab)
    );

    for (
        const tab of [
            ...tabOrder,
            ...extraTabs
        ]
    ) {

        /* Sort pages within each category */

        const rows = sections
            .filter(s => s.tab === tab)
            .sort((a, b) => {

                const order =
                    Number(a.sort_order ?? 0) -
                    Number(b.sort_order ?? 0);

                return order ||
                    String(a.title).localeCompare(
                        String(b.title)
                    );
            });

        if (!rows.length) continue;

        /* Create category heading */

        const group = el('optgroup');

        group.label =
            tabLabels[tab] ||
            String(tab).toUpperCase();

        /* Add pages to category */

        for (const row of rows) {

            const option = el(
                'option',
                row.title +
                (row.visible ? '' : ' (hidden)')
            );

            option.value = row.id;

            group.append(option);
        }

        page.append(group);
    }

    /* Retain selected page after saving */

    if (
        sections.some(
            s => String(s.id) === previousPage
        )
    ) {

        page.value = previousPage;
    }
}

/* =========================================
   DISPLAY SELECTED PORTAL PAGE
   ========================================= */

function showSection() {

    const root = $('sections');

    root.replaceChildren();

    const row = sections.find(
        s =>
            String(s.id) ===
            $('page').value
    );

    if (row) {

        editor(
            'portal_sections',
            row,
            root
        );
    }
}

/* =========================================
   LOAD PROPERTY CONTENT
   ========================================= */

async function load() {

    const g = ++generation;

    const pid = $('property').value;

    const old = $('page').value;

    const [p, s, a, i] = await Promise.all([

        db
            .from('properties')
            .select('*')
            .eq('id', pid)
            .single(),

        ...[
            'portal_sections',
            'local_attractions',
            'property_gallery'
        ].map(t =>
            db
                .from(t)
                .select('*')
                .eq('property_id', pid)
                .order('sort_order')
        )
    ]);

    if (g !== generation) return;

    const property = check(p);

    sections = check(s);
    attractions = check(a);
    gallery = check(i);

    /* Property settings */

    $('settings').replaceChildren();

    editor(
        'properties',
        property,
        $('settings')
    );

    /* Organised page dropdown */

    organisePages(old);

    showSection();

    /* Local recommendations */

    collection(
        'local_attractions',
        attractions,
        $('attractions')
    );

    /* Property gallery */

    collection(
        'property_gallery',
        gallery,
        $('gallery')
    );
}

/* =========================================
   ADDITIONAL PAGE PHOTOGRAPHS
   ========================================= */

async function extraImages(row, root) {

    const panel = el('section');

    panel.append(
        el(
            'h3',
            'Additional page photographs'
        )
    );

    const picker = el('input');

    picker.type = 'file';
    picker.multiple = true;

    picker.accept =
        'image/jpeg,image/png,image/webp';

    const b = el(
        'button',
        'Upload selected photographs'
    );

    b.type = 'button';

    const msg = el('p');

    panel.append(
        picker,
        b,
        msg
    );

    root.append(panel);

    const pid = row.property_id;

    /* Load existing additional photographs */

    async function refresh() {

        for (
            const n of [
                ...panel.querySelectorAll(
                    '.media-entry'
                )
            ]
        ) {

            n.remove();
        }

        const rows = check(
            await db
                .from('section_images')
                .select('*')
                .eq('section_id', row.id)
                .order('sort_order')
        );

        for (const r of rows) {

            const d = el('div');

            d.className = 'media-entry';

            const signed = check(
                await db.storage
                    .from('portal-media')
                    .createSignedUrl(
                        r.storage_path,
                        300
                    )
            );

            /* Photograph preview */

            const img = el('img');

            img.src = signed.signedUrl;

            img.style.maxWidth = '180px';

            /* Photograph caption */

            const cap = el('input');

            cap.value = r.caption || '';

            cap.placeholder = 'Caption';

            /* Photograph display order */

            const order = el('input');

            order.type = 'number';

            order.value = r.sort_order;

            /* Save caption and display order */

            const save = el(
                'button',
                'Save caption / order'
            );

            save.type = 'button';

            save.onclick = async () => {

                try {

                    check(
                        await db
                            .from('section_images')
                            .update({
                                caption: cap.value,
                                sort_order:
                                    Number(order.value)
                            })
                            .eq('id', r.id)
                    );

                    msg.textContent = 'Saved';

                    await refresh();

                } catch (e) {

                    msg.textContent = e.message;
                }
            };

            /* Remove photograph from page */

            const del = el(
                'button',
                'Remove from page'
            );

            del.type = 'button';

            del.onclick = async () => {

                try {

                    check(
                        await db
                            .from('section_images')
                            .delete()
                            .eq('id', r.id)
                    );

                    await refresh();

                } catch (e) {

                    msg.textContent = e.message;
                }
            };

            d.append(
                img,
                cap,
                order,
                save,
                del
            );

            panel.append(d);
        }
    }

    /* Upload additional photographs */

    b.onclick = async () => {

        b.disabled = true;

        try {

            let order =
                Date.now() % 1000000000;

            for (const file of picker.files) {

                const ext = {
                    'image/jpeg': 'jpg',
                    'image/png': 'png',
                    'image/webp': 'webp'
                }[file.type];

                if (
                    !ext ||
                    file.size > 10485760
                ) {
                    throw Error(
                        'Choose JPG, PNG or WebP up to 10 MB.'
                    );
                }

                const path =
                    pid + '/' +
                    crypto.randomUUID() +
                    '.' + ext;

                check(
                    await db.storage
                        .from('portal-media')
                        .upload(
                            path,
                            file,
                            {
                                contentType:
                                    file.type
                            }
                        )
                );

                check(
                    await db
                        .from('section_images')
                        .insert({
                            section_id: row.id,
                            storage_path: path,
                            sort_order: order++
                        })
                );
            }

            picker.value = '';

            msg.textContent = 'Uploaded';

            await refresh();

        } catch (e) {

            msg.textContent = e.message;

        } finally {

            b.disabled = false;
        }
    };

    try {

        await refresh();

    } catch (e) {

        msg.textContent = e.message;
    }
}

/* =========================================
   STAFF AUTHENTICATION
   ========================================= */

async function init() {

    try {

        const u = check(
            await db.auth.getUser()
        ).user;

        if (!u) {

            throw Error(
                'Sign in through the staff dashboard first.'
            );
        }

        const p = check(
            await db
                .from('staff_profiles')
                .select('active,role')
                .eq('user_id', u.id)
                .maybeSingle()
        );

        if (!p?.active) {

            throw Error(
                'Staff access required.'
            );
        }

        role = p.role;

        props = check(
            await db
                .from('properties')
                .select('id,name')
                .order('name')
        );

        $('property').replaceChildren();

        for (const p of props) {

            const o = el(
                'option',
                p.name
            );

            o.value = p.id;

            $('property').append(o);
        }

        if (!props.length) {

            throw Error(
                'No properties available.'
            );
        }

        await load();

        $('workspace').hidden = false;

        $('status').textContent =
            'Staff access verified.';

    } catch (e) {

        $('status').textContent =
            e.message;
    }
}

/* =========================================
   CMS EVENT HANDLERS
   ========================================= */

$('property').onchange = () => {

    load().catch(e => {

        $('status').textContent =
            e.message;
    });
};

$('page').onchange = showSection;

/* Initialise content management */

init();
