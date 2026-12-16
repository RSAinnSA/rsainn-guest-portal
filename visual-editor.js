
'use strict';

(() => {

    const originalShowSection = showSection;

    let disposePreview = () => {};

    /* =====================================
       VISUAL EDITOR STYLING
       ===================================== */

    const style = document.createElement('style');

    style.textContent = `

        .visual-editor-layout {
            display: grid;
            grid-template-columns:
                minmax(0, 1fr)
                minmax(0, 1fr);
            gap: 24px;
            align-items: start;
            margin-top: 20px;
        }

        .visual-editor-fields {
            min-width: 0;
        }

        .visual-preview-panel {
            min-width: 0;
            position: sticky;
            top: 16px;
            background: #f4efe6;
            padding: 16px;
            border-radius: 16px;
            border: 1px solid #ded8ca;
        }

        .visual-preview-panel h3 {
            margin-top: 0;
        }

        .visual-preview-frame {
            display: block;
            width: 100%;
            height: 620px;
            border: 1px solid #c9cec9;
            border-radius: 12px;
            background: #f4efe6;
        }

        .visual-preview-note {
            color: #52645d;
            font-size: 12px;
            line-height: 1.6;
        }

        .visual-preview-toolbar {
            display: flex;
            flex-wrap: wrap;
            gap: 8px;
            margin-bottom: 12px;
        }

        .cms-image-preview {
            display: block;
            max-width: 100%;
            max-height: 240px;
            object-fit: contain;
            border-radius: 10px;
            margin: 12px 0;
        }

        .visual-editor-fields
        input[type="checkbox"] {
            display: inline-block;
            width: 20px;
            height: 20px;
            margin-left: 12px;
            vertical-align: middle;
        }

        @media (max-width: 850px) {

            .visual-editor-layout {
                grid-template-columns: 1fr;
            }

            .visual-preview-panel {
                position: static;
            }

            .visual-preview-frame {
                height: 560px;
            }

        }

    `;

    document.head.append(style);

    /* =====================================
       PRIVATE PHOTOGRAPH PREVIEW
       ===================================== */

    async function mediaURL(value) {

        if (!value) return null;

        if (value.startsWith('private:')) {

            const result = await db.storage
                .from('portal-media')
                .createSignedUrl(
                    value.slice(8),
                    300
                );

            if (result.error) {
                throw result.error;
            }

            return result.data.signedUrl;
        }

        try {

            const url = new URL(
                value,
                location.href
            );

            if (
                url.protocol === 'https:' ||
                url.origin === location.origin
            ) {
                return url.href;
            }

        } catch {}

        return null;
    }

    /* =====================================
       SECTION VISUAL EDITOR
       ===================================== */

    function visualShowSection() {

        disposePreview();

        originalShowSection();

        const root = $('sections');

        const row = sections.find(
            s => String(s.id) === $('page').value
        );

        const form = root.querySelector('form');

        if (!row || !form) return;

        let disposed = false;
        let revision = 0;
        let objectURL = null;
        let timer = null;

        const signedCache = new Map();

        /* Move the existing editor into
           the left-hand column. */

        const existingNodes = [
            ...root.childNodes
        ];

        const layout = el('div');

        layout.className =
            'visual-editor-layout';

        const fields = el('div');

        fields.className =
            'visual-editor-fields';

        fields.append(
            el('h3', 'Edit section')
        );

        for (const node of existingNodes) {
            fields.append(node);
        }

        /* Right-hand guest preview. */

        const previewPanel = el('aside');

        previewPanel.className =
            'visual-preview-panel';

        previewPanel.append(
            el('h3', 'Live section preview')
        );

        const note = el(
            'p',
            'Changes appear here before saving. ' +
            'Guest content updates only when saved.'
        );

        note.className =
            'visual-preview-note';

        const toolbar = el('div');

        toolbar.className =
            'visual-preview-toolbar';

        const mobileButton = el(
            'button',
            'Mobile'
        );

        const wideButton = el(
            'button',
            'Wide'
        );

        const refreshButton = el(
            'button',
            'Refresh preview'
        );

        for (
            const b of [
                mobileButton,
                wideButton,
                refreshButton
            ]
        ) {
            b.type = 'button';
        }

        toolbar.append(
            mobileButton,
            wideButton,
            refreshButton
        );

        const frame = el('iframe');

        frame.className =
            'visual-preview-frame';

        frame.title =
            'Guest section preview';

        frame.setAttribute(
            'sandbox',
            'allow-same-origin'
        );

        frame.referrerPolicy =
            'no-referrer';

        frame.style.maxWidth = '390px';
        frame.style.margin = 'auto';

        frame.srcdoc = `
            <!doctype html>
            <html lang="en">
            <head>
                <meta charset="utf-8">
                <meta name="viewport"
                      content="width=device-width,
                      initial-scale=1">
                <meta name="referrer"
                      content="no-referrer">
                <link rel="stylesheet"
                      href="guest.css">
                <style>
                    main {
                        padding-bottom: 24px;
                    }
                    .preview-action {
                        pointer-events: none;
                    }
                    img {
                        margin: 10px 0;
                    }
                </style>
            </head>
            <body>
                <main id="preview-content">
                    Loading section…
                </main>
            </body>
            </html>
        `;

        previewPanel.append(
            note,
            toolbar,
            frame
        );

        layout.append(
            fields,
            previewPanel
        );

        root.append(layout);

        mobileButton.onclick = () => {
            frame.style.maxWidth = '390px';
        };

        wideButton.onclick = () => {
            frame.style.maxWidth = '100%';
        };

        /* =================================
           READ CURRENT UNSAVED VALUES
           ================================= */

        function value(key) {

            const field =
                form.elements.namedItem(key);

            if (!field) return '';

            if (field.type === 'checkbox') {
                return field.checked;
            }

            return field.value.trim();
        }

        const picker = form.querySelector(
            'input[type="file"]'
        );

        const mainImage = el('img');

        mainImage.className =
            'cms-image-preview';

        mainImage.alt =
            'Current section photograph';

        mainImage.hidden = true;

        if (picker) {
            picker.after(mainImage);
        }

        async function cachedMedia(raw) {

            if (!raw) return null;

            const cached = signedCache.get(raw);

            if (
                cached &&
                cached.expires > Date.now()
            ) {
                return cached.url;
            }

            const url = await mediaURL(raw);

            signedCache.set(raw, {
                url,
                expires: Date.now() + 240000
            });

            return url;
        }

        /* =================================
           RENDER SELECTED SECTION
           ================================= */

        async function renderPreview() {

            const current = ++revision;

            if (disposed) return;

            const doc = frame.contentDocument;

            const target = doc?.getElementById(
                'preview-content'
            );

            if (!target) return;

            const make = (tag, text, cls) => {

                const n =
                    doc.createElement(tag);

                if (text != null) {
                    n.textContent = text;
                }

                if (cls) {
                    n.className = cls;
                }

                return n;
            };

            function paragraph(parent, text) {

                if (!text) return;

                parent.append(
                    make('p', text)
                );
            }

            function photo(parent, url, alt) {

                if (!url) return;

                const img = make('img');

                img.src = url;
                img.alt = alt || '';
                img.referrerPolicy =
                    'no-referrer';

                parent.append(img);
            }

            function action(parent, label, url) {

                if (!url) return;

                const button = make(
                    'span',
                    label || 'Open link',
                    'action preview-action'
                );

                parent.append(button);
            }

            const draft = {
                title: value('title'),
                subtitle: value('subtitle'),
                content: value('content'),
                image_url: value('image_url'),
                action_label: value('action_label'),
                action_url: value('action_url'),
                visible: value('visible')
            };

            const card = make('details');

            card.open = true;

            card.append(
                make(
                    'summary',
                    draft.title || row.title
                )
            );

            try {

                /* Main photograph */

                let image = null;

                if (picker?.files[0]) {

                    if (!objectURL) {

                        objectURL =
                            URL.createObjectURL(
                                picker.files[0]
                            );
                    }

                    image = objectURL;

                } else {

                    image = await cachedMedia(
                        draft.image_url
                    );
                }

                if (
                    disposed ||
                    current !== revision
                ) return;

                mainImage.hidden = !image;

                if (image) {

                    mainImage.src = image;

                } else {

                    mainImage.removeAttribute(
                        'src'
                    );
                }

                if (!draft.visible) {

                    const hidden = make(
                        'article'
                    );

                    hidden.append(
                        make(
                            'h3',
                            'Hidden from guests'
                        ),

                        make(
                            'p',
                            'This section is currently ' +
                            'marked as not visible.'
                        )
                    );

                    target.replaceChildren(
                        hidden
                    );

                    return;
                }

                paragraph(
                    card,
                    draft.subtitle
                );

                photo(
                    card,
                    image,
                    draft.title
                );

                paragraph(
                    card,
                    draft.content
                );

                /* Additional page photographs */

                const additional =
                    fields.querySelectorAll(
                        '.media-entry'
                    );

                const additionalPhotos = [];

                for (const entry of additional) {

                    const img =
                        entry.querySelector('img');

                    const caption =
                        entry.querySelector(
                            'input:not([type]),' +
                            'input[type="text"]'
                        );

                    const order =
                        entry.querySelector(
                            'input[type="number"]'
                        );

                    if (img?.src) {

                        additionalPhotos.push({
                            url: img.src,
                            caption:
                                caption?.value || '',
                            order:
                                Number(
                                    order?.value || 0
                                )
                        });
                    }
                }

                additionalPhotos.sort(
                    (a, b) => a.order - b.order
                );

                for (
                    const item of additionalPhotos
                ) {

                    photo(
                        card,
                        item.url,
                        item.caption
                    );

                    paragraph(
                        card,
                        item.caption
                    );
                }

                action(
                    card,
                    draft.action_label,
                    draft.action_url
                );

                /* Property-specific information */

                const propertyResult = await db
                    .from('properties')
                    .select('*')
                    .eq(
                        'id',
                        $('property').value
                    )
                    .single();

                if (propertyResult.error) {
                    throw propertyResult.error;
                }

                const p = propertyResult.data;

                if (
                    disposed ||
                    current !== revision
                ) return;

                /* Wi-Fi */

                if (
                    row.section_key === 'wifi'
                ) {

                    paragraph(
                        card,
                        p.wifi_name
                            ? 'Network: ' +
                                p.wifi_name
                            : 'Wi-Fi details not yet configured.'
                    );

                    if (p.wifi_password) {

                        paragraph(
                            card,
                            'Password: ' +
                            p.wifi_password
                        );

                        action(
                            card,
                            'Copy password',
                            'preview'
                        );
                    }
                }

                /* Directions */

                if (
                    row.section_key ===
                    'directions'
                ) {

                    paragraph(
                        card,
                        p.address
                    );

                    if (
                        p.directions_url &&
                        p.directions_url !==
                            draft.action_url
                    ) {

                        action(
                            card,
                            'Open directions',
                            p.directions_url
                        );
                    }
                }

                /* Check-in and checkout times */

                if (
                    row.section_key ===
                    'check-in'
                ) {

                    paragraph(
                        card,
                        (
                            p.check_in_time || ''
                        ).slice(0, 5)
                    );
                }

                if (
                    row.section_key ===
                    'check-out'
                ) {

                    paragraph(
                        card,
                        (
                            p.check_out_time || ''
                        ).slice(0, 5)
                    );
                }

                /* Host contact details */

                if (
                    row.section_key ===
                    'contact'
                ) {

                    paragraph(
                        card,
                        p.host_name || 'RSAinn'
                    );

                    const phone = String(
                        p.host_phone || ''
                    ).replace(/[^+\d]/g, '');

                    if (
                        /^\+?[0-9]{7,15}$/
                            .test(phone)
                    ) {

                        action(
                            card,
                            'Call host',
                            phone
                        );

                        if (
                            phone.startsWith('+')
                        ) {

                            action(
                                card,
                                'WhatsApp host',
                                phone
                            );
                        }
                    }

                    if (p.host_email) {

                        action(
                            card,
                            'Email host',
                            p.host_email
                        );
                    }

                    if (
                        !phone &&
                        !p.host_email
                    ) {

                        action(
                            card,
                            'Contact RSAinn',
                            'preview'
                        );
                    }
                }

                /* Explore recommendations */

                if (row.tab === 'explore') {

                    const categories = {

                        beaches: [
                            'beach',
                            'beaches'
                        ],

                        restaurants: [
                            'restaurant',
                            'restaurants'
                        ],

                        activities: [
                            'activity',
                            'activities'
                        ],

                        attractions: [
                            'attraction',
                            'attractions'
                        ],

                        shopping: [
                            'shopping',
                            'shop'
                        ]
                    };

                    for (const a of attractions) {

                        if (!a.visible) continue;

                        if (
                            !(
                                categories[
                                    row.section_key
                                ] || []
                            ).includes(
                                String(a.category)
                                    .toLowerCase()
                            )
                        ) continue;

                        const article =
                            make('article');

                        article.append(
                            make('h3', a.name)
                        );

                        const url =
                            await cachedMedia(
                                a.image_url
                            );

                        if (
                            disposed ||
                            current !== revision
                        ) return;

                        photo(
                            article,
                            url,
                            a.name
                        );

                        paragraph(
                            article,
                            [
                                a.description,
                                a.address,
                                a.distance
                            ]
                                .filter(Boolean)
                                .join('\n')
                        );

                        action(
                            article,
                            'Website',
                            a.website_url
                        );

                        action(
                            article,
                            'Directions',
                            a.directions_url
                        );

                        card.append(article);
                    }
                }

                if (
                    disposed ||
                    current !== revision
                ) return;

                /* Avoid empty content blocks. */

                if (card.children.length === 1) {

                    paragraph(
                        card,
                        'Information will be added soon.'
                    );
                }

                /* Home sections currently use
                   special guest rendering. */

                const specialHome =
                    row.tab === 'home' &&
                    [
                        'welcome',
                        'gallery',
                        'website'
                    ].includes(row.section_key);

                if (specialHome) {

                    const notice = make(
                        'p',
                        'Content preview only. ' +
                        'This Home section currently ' +
                        'uses a special layout in ' +
                        'the guest portal.',
                        'muted'
                    );

                    target.replaceChildren(
                        notice,
                        card
                    );

                } else {

                    target.replaceChildren(card);
                }

            } catch (error) {

                if (
                    disposed ||
                    current !== revision
                ) return;

                target.replaceChildren(
                    make(
                        'p',
                        'Preview unavailable: ' +
                        error.message
                    )
                );
            }
        }

        /* =================================
           LIVE UPDATES
           ================================= */

        function schedulePreview() {

            clearTimeout(timer);

            timer = setTimeout(
                renderPreview,
                250
            );
        }

        fields.addEventListener(
            'input',
            schedulePreview
        );

        fields.addEventListener(
            'change',
            schedulePreview
        );

        if (picker) {

            picker.addEventListener(
                'change',
                () => {

                    if (objectURL) {

                        URL.revokeObjectURL(
                            objectURL
                        );

                        objectURL = null;
                    }

                    schedulePreview();
                }
            );
        }

        fields.addEventListener(
            'click',
            event => {

                if (
                    event.target.textContent ===
                    'Remove photograph'
                ) {

                    if (objectURL) {

                        URL.revokeObjectURL(
                            objectURL
                        );

                        objectURL = null;
                    }

                    schedulePreview();
                }
            }
        );

        /* Detect additional photograph uploads,
           removals and refreshed image entries. */

        const observer =
            new MutationObserver(
                schedulePreview
            );

        observer.observe(fields, {
            childList: true,
            subtree: true
        });

        frame.addEventListener(
            'load',
            renderPreview
        );

        refreshButton.onclick = () => {

            signedCache.clear();

            renderPreview();
        };

        disposePreview = () => {

            disposed = true;

            revision++;

            clearTimeout(timer);

            observer.disconnect();

            if (objectURL) {

                URL.revokeObjectURL(
                    objectURL
                );
            }
        };

        schedulePreview();
    }

    /* =====================================
       CONNECT TO EXISTING CMS
       ===================================== */

    showSection = visualShowSection;

    $('page').onchange =
        visualShowSection;

    if (
        !$('workspace').hidden &&
        sections.length
    ) {

        visualShowSection();
    }

})();
