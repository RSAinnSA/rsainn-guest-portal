
'use strict';

(() => {

    // =============================================
    // RSAinn HERO IMAGE MANAGEMENT
    // =============================================

    const $ = id => document.getElementById(id);

    const root = $('hero-management');

    if (!root) return;

    const list = $('hero-list');
    const editor = $('hero-editor');
    const summary = $('hero-summary');
    const status = $('hero-status');
    const property = $('property');
    const workspace = $('workspace');

    const MAX_IMAGES = 10;
    const MAX_WIDTH = 1600;
    const MAX_HEIGHT = 1600;
    const MAX_INPUT_SIZE = 30 * 1024 * 1024;

    const BUCKET = 'portal-media';
    const TABLE = 'property_hero_images';

    const ROTATION_EPOCH =
        Date.UTC(2026, 0, 1);

    let heroes = [];
    let busy = false;
    let generation = 0;
    let previewURL = null;

    // =============================================
    // HELPERS
    // =============================================

    function el(tag, text, cls) {

        const n = document.createElement(tag);

        if (text != null) {
            n.textContent = text;
        }

        if (cls) {
            n.className = cls;
        }

        return n;

    }

    function check(result) {

        if (result.error) {
            throw result.error;
        }

        return result.data;

    }

    function message(text, error = false) {

        status.textContent = text || '';

        status.style.color = error
            ? '#8C1D18'
            : '#1E433B';

    }

    function propertyId() {

        return property.value || '';

    }

    function validProperty(id) {

        return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
            .test(id);

    }

    function button(label, action, secondary = false) {

        const b = el(
            'button',
            label,
            secondary ? 'secondary' : ''
        );

        b.type = 'button';

        b.onclick = action;

        return b;

    }

    function setBusy(value) {

        busy = value;

        for (
            const b of root.querySelectorAll('button')
        ) {

            b.disabled = value;

        }

        $('add-hero').disabled =
            value || heroes.length >= MAX_IMAGES;

    }

    function field(
        label,
        value = '',
        type = 'text'
    ) {

        const wrapper = el('label', label);

        const input = el('input');

        input.type = type;

        if (type === 'checkbox') {

            input.checked = Boolean(value);

            input.style.width = 'auto';
            input.style.display = 'inline-block';
            input.style.marginLeft = '12px';

        } else {

            input.value = value ?? '';

        }

        wrapper.append(input);

        return {
            wrapper,
            input
        };

    }

    function formatSize(bytes) {

        if (bytes >= 1024 * 1024) {

            return (
                bytes / (1024 * 1024)
            ).toFixed(2) + ' MB';

        }

        return Math.round(
            bytes / 1024
        ) + ' KB';

    }

    // =============================================
    // SOUTH AFRICAN DAILY ROTATION
    // =============================================

    function southAfricanDay() {

        const parts = new Intl.DateTimeFormat(
            'en-ZA',
            {
                timeZone: 'Africa/Johannesburg',
                year: 'numeric',
                month: '2-digit',
                day: '2-digit'
            }
        ).formatToParts(new Date());

        const values = Object.fromEntries(
            parts.map(p => [
                p.type,
                p.value
            ])
        );

        return Date.UTC(
            Number(values.year),
            Number(values.month) - 1,
            Number(values.day)
        );

    }

    function activeHeroes() {

        return heroes
            .filter(h => h.visible)
            .sort((a, b) => {

                const order =
                    a.sort_order - b.sort_order;

                if (order !== 0) {
                    return order;
                }

                return a.id.localeCompare(b.id);

            })
            .slice(0, MAX_IMAGES);

    }

    function currentHero() {

        const active = activeHeroes();

        if (!active.length) {
            return null;
        }

        const days = Math.floor(
            (
                southAfricanDay() -
                ROTATION_EPOCH
            ) / 86400000
        );

        const index =
            (
                (days % active.length) +
                active.length
            ) % active.length;

        return active[index];

    }

    // =============================================
    // IMAGE OPTIMISATION
    // =============================================

    async function optimiseImage(file) {

        if (!file) {

            throw Error(
                'Please select a photograph.'
            );

        }

        if (
            ![
                'image/jpeg',
                'image/png',
                'image/webp'
            ].includes(file.type)
        ) {

            throw Error(
                'Please select a JPG, PNG or WebP image.'
            );

        }

        if (file.size > MAX_INPUT_SIZE) {

            throw Error(
                'The original photograph exceeds 30 MB.'
            );

        }

        const sourceURL =
            URL.createObjectURL(file);

        try {

            const img = new Image();

            img.src = sourceURL;

            await img.decode();

            if (
                !img.naturalWidth ||
                !img.naturalHeight
            ) {

                throw Error(
                    'Unable to read this photograph.'
                );

            }

            const scale = Math.min(

                1,

                MAX_WIDTH / img.naturalWidth,

                MAX_HEIGHT / img.naturalHeight

            );

            const canvas =
                document.createElement('canvas');

            canvas.width = Math.max(
                1,
                Math.round(
                    img.naturalWidth * scale
                )
            );

            canvas.height = Math.max(
                1,
                Math.round(
                    img.naturalHeight * scale
                )
            );

            const ctx = canvas.getContext('2d');

            if (!ctx) {

                throw Error(
                    'Image optimisation is unavailable.'
                );

            }

            ctx.imageSmoothingEnabled = true;
            ctx.imageSmoothingQuality = 'high';

            ctx.fillStyle = '#ffffff';

            ctx.fillRect(
                0,
                0,
                canvas.width,
                canvas.height
            );

            ctx.drawImage(
                img,
                0,
                0,
                canvas.width,
                canvas.height
            );

            let quality = 0.82;

            let blob = await new Promise(
                resolve => canvas.toBlob(
                    resolve,
                    'image/webp',
                    quality
                )
            );

            if (!blob) {

                throw Error(
                    'Unable to optimise photograph.'
                );

            }

            // Aim for approximately 350 KB.

            while (
                blob.size > 350 * 1024 &&
                quality > 0.46
            ) {

                quality -= 0.08;

                const smaller =
                    await new Promise(
                        resolve => canvas.toBlob(
                            resolve,
                            'image/webp',
                            quality
                        )
                    );

                if (!smaller) break;

                blob = smaller;

            }

            // Fall back to JPEG where necessary.

            if (blob.type !== 'image/webp') {

                blob = await new Promise(
                    resolve => canvas.toBlob(
                        resolve,
                        'image/jpeg',
                        0.78
                    )
                );

            }

            if (!blob) {

                throw Error(
                    'Image conversion failed.'
                );

            }

            return {

                blob,

                width: canvas.width,

                height: canvas.height,

                originalSize: file.size,

                compressedSize: blob.size

            };

        } finally {

            URL.revokeObjectURL(sourceURL);

        }

    }

    // =============================================
    // SECURE STORAGE
    // =============================================

    async function uploadHero(
        optimised,
        pid
    ) {

        if (!validProperty(pid)) {

            throw Error(
                'Invalid property selection.'
            );

        }

        const extension =
            optimised.blob.type === 'image/webp'
                ? 'webp'
                : 'jpg';

        const path =

            pid +

            '/hero/' +

            crypto.randomUUID() +

            '.' +

            extension;

        check(

            await db.storage

                .from(BUCKET)

                .upload(
                    path,
                    optimised.blob,
                    {
                        contentType:
                            optimised.blob.type,

                        cacheControl: '3600',

                        upsert: false
                    }
                )

        );

        return path;

    }

    async function removeStorage(path, pid) {

        if (
            typeof path !== 'string' ||
            !path.startsWith(pid + '/hero/')
        ) return false;

        try {

            check(

                await db.storage

                    .from(BUCKET)

                    .remove([path])

            );

            return true;

        } catch (error) {

            console.warn(
                'Hero storage cleanup failed:',
                error
            );

            return false;

        }

    }

    async function signedImages(rows) {

        const pid = propertyId();

        const paths = rows

            .map(r => r.storage_path)

            .filter(path =>
                typeof path === 'string' &&
                path.startsWith(pid + '/hero/')
            );

        if (!paths.length) {

            return {};

        }

        const signed = check(

            await db.storage

                .from(BUCKET)

                .createSignedUrls(
                    [...new Set(paths)],
                    300
                )

        );

        const urls = {};

        for (const row of signed || []) {

            if (
                row.path &&
                row.signedUrl &&
                !row.error
            ) {

                urls[row.path] =
                    row.signedUrl;

            }

        }

        return urls;

    }

    // =============================================
    // CMS STYLING
    // =============================================

    const css = el('style');

    css.textContent = `

        #hero-summary {

            display: grid;

            grid-template-columns:
                repeat(auto-fit, minmax(140px, 1fr));

            gap: 12px;

            margin: 18px 0;

        }

        .hero-stat {

            background: #F4EFE6;

            border-radius: 12px;

            padding: 16px;

        }

        .hero-stat strong {

            display: block;

            font-size: 23px;

            color: #0F2B26;

            margin-bottom: 5px;

        }

        .hero-stat small {

            color: #53665e;

        }

        #hero-list {

            display: grid;

            grid-template-columns:
                repeat(auto-fit, minmax(min(100%, 290px), 1fr));

            gap: 16px;

            margin-top: 18px;

        }

        .hero-card {

            border: 1px solid #d9ded9;

            border-radius: 14px;

            overflow: hidden;

            background: white;

        }

        .hero-card-current {

            border: 2px solid #D4AF37;

        }

        .hero-card-image {

            width: 100%;

            aspect-ratio: 16 / 9;

            object-fit: cover;

            display: block;

            background: #e9e5db;

        }

        .hero-card-body {

            padding: 15px;

        }

        .hero-card-body h3 {

            margin: 8px 0;

        }

        .hero-card-body .toolbar {

            justify-content: flex-start;

        }

        .hero-indicator {

            display: inline-block;

            padding: 6px 10px;

            border-radius: 6px;

            font-size: 11px;

            font-weight: 600;

            background: #F4EFE6;

            color: #0F2B26;

        }

        .hero-indicator-current {

            background: #0F2B26;

            color: #D4AF37;

        }

        #hero-editor {

            border: 1px solid #D4AF37;

            border-radius: 14px;

            padding: 20px;

            margin: 18px 0;

            background: #faf8f3;

        }

        .hero-preview {

            display: block;

            width: 100%;

            max-width: 650px;

            aspect-ratio: 16 / 9;

            object-fit: cover;

            border-radius: 12px;

            background: #e9e5db;

            margin: 12px 0;

        }

        .hero-danger {

            background: #8C1D18;

            color: white;

        }

        .hero-empty {

            padding: 30px;

            border: 1px dashed #b8c0ba;

            border-radius: 12px;

            text-align: center;

            color: #53665e;

        }

    `;

    document.head.append(css);

    // =============================================
    // SUMMARY
    // =============================================

    function stat(value, label) {

        const box = el(
            'div',
            null,
            'hero-stat'
        );

        box.append(

            el('strong', value),

            el('small', label)

        );

        return box;

    }

    function renderSummary() {

        const active = activeHeroes();

        summary.replaceChildren(

            stat(
                heroes.length + ' / 10',
                'Photographs uploaded'
            ),

            stat(
                String(active.length),
                'Active photographs'
            ),

            stat(
                '00:00',
                'Daily rotation · SAST'
            ),

            stat(
                active.length
                    ? active.length + ' days'
                    : 'Not configured',

                'Rotation cycle'
            )

        );

    }

    // =============================================
    // HERO COLLECTION
    // =============================================

    async function loadHeroes() {

        const pid = propertyId();

        const run = ++generation;

        if (!validProperty(pid)) {

            heroes = [];

            list.replaceChildren();

            renderSummary();

            return;

        }

        message(
            'Loading hero photographs…'
        );

        try {

            const rows = check(

                await db

                    .from(TABLE)

                    .select('*')

                    .eq('property_id', pid)

                    .order('sort_order')

                    .order('id')

            );

            if (
                run !== generation ||
                pid !== propertyId()
            ) return;

            heroes = rows || [];

            renderSummary();

            let urls = {};

            try {

                urls = await signedImages(heroes);

            } catch (error) {

                console.warn(
                    'Hero previews unavailable:',
                    error
                );

            }

            if (
                run !== generation ||
                pid !== propertyId()
            ) return;

            renderList(urls);

            message(
                heroes.length
                    ? 'Hero photographs loaded.'
                    : 'Add your first hero photograph.'
            );

        } catch (error) {

            if (run !== generation) return;

            message(

                error.message ||
                'Unable to load hero photographs.',

                true

            );

        } finally {

            if (run === generation) {

                setBusy(busy);

            }

        }

    }

    // =============================================
    // RENDER HERO CARDS
    // =============================================

    function renderList(urls) {

        list.replaceChildren();

        const current = currentHero();

        if (!heroes.length) {

            list.append(

                el(
                    'div',
                    'No hero photographs uploaded yet.',
                    'hero-empty'
                )

            );

            return;

        }

        for (const row of heroes) {

            const isCurrent =
                current?.id === row.id;

            const card = el(

                'article',

                null,

                'hero-card' +

                (
                    isCurrent
                        ? ' hero-card-current'
                        : ''
                )

            );

            const photo = el(
                'img',
                null,
                'hero-card-image'
            );

            photo.alt =
                row.alt_text ||
                row.title ||
                'RSAinn hero photograph';

            photo.loading = 'lazy';

            photo.referrerPolicy =
                'no-referrer';

            if (urls[row.storage_path]) {

                photo.src =
                    urls[row.storage_path];

                card.append(photo);

            } else {

                card.append(

                    el(
                        'div',
                        'Preview unavailable',
                        'hero-empty'
                    )

                );

            }

            const body = el(
                'div',
                null,
                'hero-card-body'
            );

            const indicator = el(

                'span',

                isCurrent

                    ? "TODAY'S HERO"

                    : row.visible

                        ? 'PUBLISHED'

                        : 'HIDDEN',

                'hero-indicator' +

                (
                    isCurrent
                        ? ' hero-indicator-current'
                        : ''
                )

            );

            body.append(

                indicator,

                el(
                    'h3',
                    row.title ||
                    'Hero photograph'
                ),

                el(
                    'p',
                    'Display order: ' +
                    row.sort_order,
                    'muted'
                )

            );

            const actions = el(
                'div',
                null,
                'toolbar'
            );

            const edit = button(

                'Edit / Replace',

                () => openEditor(
                    row,
                    urls[row.storage_path]
                )

            );

            const visibility = button(

                row.visible
                    ? 'Hide'
                    : 'Publish',

                () => toggleVisibility(row),

                true

            );

            const remove = button(

                'Delete',

                () => deleteHero(row),

                true

            );

            remove.classList.add(
                'hero-danger'
            );

            actions.append(

                edit,

                visibility,

                remove

            );

            body.append(actions);

            card.append(body);

            list.append(card);

        }

    }

    // =============================================
    // EDITOR MANAGEMENT
    // =============================================

    function closeEditor() {

        if (previewURL) {

            URL.revokeObjectURL(previewURL);

            previewURL = null;

        }

        editor.replaceChildren();

        editor.hidden = true;

    }

    function openEditor(
        row = null,
        existingURL = null
    ) {

        if (busy) return;

        if (
            !row &&
            heroes.length >= MAX_IMAGES
        ) {

            message(
                'Maximum of 10 hero photographs reached.',
                true
            );

            return;

        }

        const pid = propertyId();

        if (!validProperty(pid)) return;

        closeEditor();

        editor.hidden = false;

        let optimised = null;

        let processing = false;

        let imageGeneration = 0;

        editor.append(

            el(
                'h3',
                row
                    ? 'Edit hero photograph'
                    : 'Add hero photograph'
            )

        );

        const title = field(

            'Photograph title',

            row?.title || ''

        );

        title.input.maxLength = 150;

        const alt = field(

            'Image description / accessibility text',

            row?.alt_text || ''

        );

        alt.input.maxLength = 250;

        const nextOrder = heroes.length

            ? Math.max(
                ...heroes.map(
                    h => h.sort_order
                )
            ) + 10

            : 10;

        const order = field(

            'Display order',

            row?.sort_order ?? nextOrder,

            'number'

        );

        order.input.min = '0';

        order.input.max = '100000';

        order.input.step = '1';

        const visible = field(

            'Publish photograph',

            row?.visible ?? false,

            'checkbox'

        );

        const picker = el('input');

        picker.type = 'file';

        picker.accept =
            'image/jpeg,image/png,image/webp';

        const pickerLabel = el(

            'label',

            row

                ? 'Replace photograph (optional)'

                : 'Choose photograph'

        );

        pickerLabel.append(picker);

        const preview = el(

            'img',

            null,

            'hero-preview'

        );

        preview.alt =
            'Hero photograph preview';

        preview.referrerPolicy =
            'no-referrer';

        preview.hidden = !existingURL;

        if (existingURL) {

            preview.src = existingURL;

        }

        const imageInfo = el(

            'p',

            'Landscape photographs are recommended.',

            'muted'

        );

        const save = button(

            'Save Hero Photograph',

            async () => {

                if (processing || busy) return;

                if (pid !== propertyId()) {

                    message(
                        'Property selection has changed.',
                        true
                    );

                    return;

                }

                if (!row && !optimised) {

                    message(
                        'Please choose a photograph.',
                        true
                    );

                    return;

                }

                const displayOrder =
                    Number(order.input.value);

                if (

                    order.input.value === '' ||

                    !Number.isInteger(displayOrder) ||

                    displayOrder < 0 ||

                    displayOrder > 100000

                ) {

                    message(
                        'Enter a valid display order.',
                        true
                    );

                    return;

                }

                setBusy(true);

                let uploadedPath = null;

                let saved = false;

                try {

                    // Recheck the current image count.

                    if (!row) {

                        const countResult =
                            await db

                                .from(TABLE)

                                .select(
                                    'id',
                                    {
                                        count: 'exact',
                                        head: true
                                    }
                                )

                                .eq(
                                    'property_id',
                                    pid
                                );

                        if (countResult.error) {

                            throw countResult.error;

                        }

                        if (
                            countResult.count >=
                            MAX_IMAGES
                        ) {

                            throw Error(
                                'Maximum of 10 hero photographs reached.'
                            );

                        }

                    }

                    if (optimised) {

                        message(
                            'Uploading optimised photograph…'
                        );

                        uploadedPath =
                            await uploadHero(
                                optimised,
                                pid
                            );

                    }

                    const payload = {

                        property_id: pid,

                        title:
                            title.input.value.trim() ||
                            null,

                        alt_text:
                            alt.input.value.trim() ||
                            null,

                        sort_order: displayOrder,

                        visible:
                            visible.input.checked,

                        storage_path:

                            uploadedPath ||

                            row?.storage_path

                    };

                    if (row) {

                        check(

                            await db

                                .from(TABLE)

                                .update(payload)

                                .eq('id', row.id)

                                .eq(
                                    'property_id',
                                    pid
                                )

                                .select('id')

                                .single()

                        );

                    } else {

                        check(

                            await db

                                .from(TABLE)

                                .insert(payload)

                                .select('id')

                                .single()

                        );

                    }

                    saved = true;

                    // Remove replaced image only
                    // after the database update succeeds.

                    let cleanupWarning = false;

                    if (
                        row &&
                        uploadedPath &&
                        row.storage_path !==
                            uploadedPath
                    ) {

                        cleanupWarning =
                            !await removeStorage(
                                row.storage_path,
                                pid
                            );

                    }

                    closeEditor();

                    await loadHeroes();

                    message(

                        cleanupWarning

                            ? 'Photograph saved. Old storage file could not be removed.'

                            : 'Hero photograph saved successfully.'

                    );

                } catch (error) {

                    if (
                        uploadedPath &&
                        !saved
                    ) {

                        await removeStorage(
                            uploadedPath,
                            pid
                        );

                    }

                    message(

                        error.message ||
                        'Unable to save photograph.',

                        true

                    );

                } finally {

                    setBusy(false);

                }

            }

        );

        picker.onchange = async () => {

            const run = ++imageGeneration;

            const file = picker.files?.[0];

            optimised = null;

            processing = Boolean(file);

            save.disabled = processing;

            if (previewURL) {

                URL.revokeObjectURL(previewURL);

                previewURL = null;

            }

            preview.hidden = !existingURL;

            if (existingURL) {

                preview.src = existingURL;

            }

            if (!file) {

                processing = false;

                save.disabled = false;

                return;

            }

            imageInfo.textContent =
                'Optimising photograph…';

            try {

                const result =
                    await optimiseImage(file);

                if (

                    run !== imageGeneration ||

                    !picker.isConnected ||

                    pid !== propertyId()

                ) return;

                optimised = result;

                previewURL =
                    URL.createObjectURL(
                        optimised.blob
                    );

                preview.src = previewURL;

                preview.hidden = false;

                imageInfo.textContent =

                    formatSize(
                        optimised.originalSize
                    ) +

                    ' → ' +

                    formatSize(
                        optimised.compressedSize
                    ) +

                    ' · ' +

                    optimised.width +

                    ' × ' +

                    optimised.height +

                    ' pixels';

            } catch (error) {

                if (
                    run !== imageGeneration ||
                    !picker.isConnected
                ) return;

                imageInfo.textContent =
                    error.message ||
                    'Image optimisation failed.';

                optimised = null;

                picker.value = '';

            } finally {

                if (
                    run === imageGeneration &&
                    picker.isConnected
                ) {

                    processing = false;

                    save.disabled = busy;

                }

            }

        };

        const actions = el(
            'div',
            null,
            'toolbar'
        );

        actions.append(

            save,

            button(

                'Cancel',

                closeEditor,

                true

            )

        );

        editor.append(

            title.wrapper,

            alt.wrapper,

            order.wrapper,

            visible.wrapper,

            pickerLabel,

            preview,

            imageInfo,

            actions

        );

        editor.scrollIntoView({

            behavior: 'smooth',

            block: 'start'

        });

    }

    // =============================================
    // PUBLISH OR HIDE
    // =============================================

    async function toggleVisibility(row) {

        if (busy) return;

        const pid = propertyId();

        setBusy(true);

        try {

            check(

                await db

                    .from(TABLE)

                    .update({

                        visible: !row.visible

                    })

                    .eq('id', row.id)

                    .eq('property_id', pid)

                    .select('id')

                    .single()

            );

            closeEditor();

            await loadHeroes();

            message(

                row.visible

                    ? 'Hero photograph hidden.'

                    : 'Hero photograph published.'

            );

        } catch (error) {

            message(

                error.message ||
                'Unable to update visibility.',

                true

            );

        } finally {

            setBusy(false);

        }

    }

    // =============================================
    // DELETE HERO
    // =============================================

    async function deleteHero(row) {

        if (busy) return;

        const confirmed = window.confirm(

            'Delete this hero photograph?\n\n' +

            'It will be removed from the daily rotation.'

        );

        if (!confirmed) return;

        const pid = propertyId();

        setBusy(true);

        try {

            check(

                await db

                    .from(TABLE)

                    .delete()

                    .eq('id', row.id)

                    .eq('property_id', pid)

                    .select('id')

                    .single()

            );

            const cleaned =
                await removeStorage(
                    row.storage_path,
                    pid
                );

            closeEditor();

            await loadHeroes();

            message(

                cleaned

                    ? 'Hero photograph deleted.'

                    : 'Hero record deleted. Storage cleanup was unsuccessful.'

            );

        } catch (error) {

            message(

                error.message ||
                'Unable to delete photograph.',

                true

            );

        } finally {

            setBusy(false);

        }

    }

    // =============================================
    // INITIALISATION
    // =============================================

    $('add-hero').onclick = () => {

        openEditor();

    };

    $('refresh-heroes').onclick = () => {

        if (busy) return;

        loadHeroes();

    };

    property.addEventListener(

        'change',

        () => {

            generation++;

            closeEditor();

            heroes = [];

            list.replaceChildren();

            renderSummary();

            if (busy) {

                message(
                    'Please wait for the current operation to finish, then refresh.'
                );

                return;

            }

            loadHeroes();

        }

    );

    let initialised = false;

    function initialise() {

        if (
            initialised ||
            workspace.hidden ||
            !validProperty(propertyId())
        ) return;

        initialised = true;

        loadHeroes();

    }

    const observer = new MutationObserver(

        initialise

    );

    observer.observe(

        workspace,

        {

            attributes: true,

            attributeFilter: ['hidden']

        }

    );

    observer.observe(

        property,

        {

            childList: true,

            subtree: true

        }

    );

    initialise();

})();
