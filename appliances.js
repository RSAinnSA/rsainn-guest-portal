
'use strict';

(() => {

    const $ = id => document.getElementById(id);

    const root = $('appliance-management');

    if (!root) return;

    const list = $('appliance-list');
    const editor = $('appliance-editor');
    const status = $('appliance-status');
    const property = $('property');

    let appliances = [];
    let generation = 0;
    let editorGeneration = 0;
    let busy = false;

    const types = {
        control: 'Understand your controls',
        operation: 'Operating instructions',
        do: "The Do's",
        dont: "The Don'ts",
        reminder: 'Important reminders'
    };

    const icons = {
        microwave: '♨',
        oven: '♨',
        refrigerator: '❄',
        kettle: '☕',
        television: '▣',
        fan: '✳',
        braai: '🔥',
        dishwasher: '◉',
        washing_machine: '◉',
        air_conditioner: '❄',
        settings: '⚙'
    };

    function el(tag, text, className) {

        const node = document.createElement(tag);

        if (text != null) node.textContent = text;

        if (className) node.className = className;

        return node;

    }

    function check(result) {

        if (result.error) {
            throw new Error(result.error.message);
        }

        return result.data;

    }

    function message(text) {

        status.textContent = text;

    }

    function button(text, handler, secondary = false) {

        const b = el('button', text);

        b.type = 'button';

        if (secondary) b.className = 'secondary';

        b.onclick = handler;

        return b;

    }

    function field(
        form,
        name,
        label,
        value = '',
        type = 'text',
        options = null
    ) {

        const wrapper = el('label', label);

        let input;

        if (type === 'textarea') {

            input = el('textarea');
            input.rows = 4;

        } else if (type === 'select') {

            input = el('select');

            for (const [key, text] of Object.entries(options)) {

                const option = el('option', text);

                option.value = key;

                input.append(option);

            }

        } else {

            input = el('input');
            input.type = type;

        }

        input.name = name;

        if (type === 'checkbox') {

            input.checked = Boolean(value);

            input.style.width = 'auto';

        } else if (type !== 'file') {

            input.value = value ?? '';

        }

        if (type === 'file') {

            input.accept = 'image/jpeg,image/png,image/webp';

        }

        wrapper.append(input);

        form.append(wrapper);

        return input;

    }

    function validProperty(pid) {

        return property.value === pid;

    }

    function closeEditor() {

        editorGeneration++;

        editor.replaceChildren();

        editor.hidden = true;

    }

    async function uploadImage(file, pid) {

        const extensions = {
            'image/jpeg': 'jpg',
            'image/png': 'png',
            'image/webp': 'webp'
        };

        const ext = extensions[file.type];

        if (!ext || file.size > 10485760) {

            throw new Error(
                'Choose JPG, PNG or WebP up to 10 MB.'
            );

        }

        const path =
            pid + '/' + crypto.randomUUID() + '.' + ext;

        check(
            await db.storage
                .from('portal-media')
                .upload(path, file, {
                    contentType: file.type
                })
        );

        return path;

    }

    async function imageURL(value, pid) {

        if (!value) return null;

        if (value.startsWith('private:')) {

            const path = value.slice(8);

            if (!path.startsWith(pid + '/')) {

                throw new Error(
                    'Photograph belongs to another property.'
                );

            }

            const result = check(
                await db.storage
                    .from('portal-media')
                    .createSignedUrl(path, 300)
            );

            return result.signedUrl;

        }

        const url = new URL(value, location.href);

        if (url.protocol === 'https:' ||
            url.origin === location.origin) {

            return url.href;

        }

        return null;

    }

    async function photograph(value, pid, container) {

        if (!value) return;

        try {

            const url = await imageURL(value, pid);

            if (!url) return;

            const img = el('img');

            img.src = url;

            img.alt = 'Appliance photograph';

            img.loading = 'lazy';

            img.referrerPolicy = 'no-referrer';

            img.style.width = '100%';

            img.style.maxWidth = '280px';

            img.style.borderRadius = '12px';

            img.style.margin = '12px 0';

            container.append(img);

        } catch (error) {

            container.append(
                el('p', error.message, 'muted')
            );

        }

    }

    async function load() {

        if (busy) return;

        const pid = property.value;

        if (!pid || $('workspace').hidden) return;

        const current = ++generation;

        message('Loading appliances…');

        try {

            const rows = check(
                await db
                    .from('property_appliances')
                    .select('*')
                    .eq('property_id', pid)
                    .order('sort_order')
                    .order('name')
            );

            if (current !== generation ||
                !validProperty(pid)) return;

            appliances = rows;

            renderList();

            message(
                appliances.length + ' appliance(s) configured.'
            );

        } catch (error) {

            if (current === generation) {

                message(error.message);

            }

        }

    }

    function renderList() {

        list.replaceChildren();

        if (!appliances.length) {

            list.append(
                el(
                    'p',
                    'No appliances configured yet. Select Add Appliance.',
                    'muted'
                )
            );

            return;

        }

        for (const appliance of appliances) {

            const card = el('div', null, 'record');

            const heading = el(
                'h3',
                (icons[appliance.icon] || '⚙') +
                ' ' + appliance.name
            );

            const description = el(
                'p',
                [
                    appliance.brand,
                    appliance.model,
                    appliance.subtitle
                ].filter(Boolean).join(' · ')
            );

            const visibility = el(
                'p',
                appliance.visible
                    ? 'Visible — Published'
                    : 'Hidden — Draft',
                'muted'
            );

            const order = el(
                'p',
                'Display order: ' + appliance.sort_order,
                'muted'
            );

            const actions = el('div', null, 'toolbar');

            actions.append(

                button(
                    'Edit Appliance',
                    () => openAppliance(appliance)
                ),

                button(
                    'Delete',
                    () => deleteAppliance(appliance),
                    true
                )

            );

            card.append(
                heading,
                description,
                visibility,
                order,
                actions
            );

            list.append(card);

        }

    }

    async function deleteAppliance(appliance) {

        if (busy) return;

        const pid = property.value;

        if (!confirm(
            'Delete ' + appliance.name +
            ' and all its instruction and photograph records?'
        )) return;

        busy = true;

        try {

            check(
                await db
                    .from('property_appliances')
                    .delete()
                    .eq('id', appliance.id)
                    .eq('property_id', pid)
                    .select('id')
                    .single()
            );

            closeEditor();

            message('Appliance deleted.');

        } catch (error) {

            message(error.message);

        } finally {

            busy = false;

            await load();

        }

    }

    async function openAppliance(appliance = {}) {

        if (busy) return;

        const pid = property.value;

        if (!pid) return;

        const current = ++editorGeneration;

        editor.replaceChildren();

        editor.hidden = false;

        const panel = el('section', null, 'panel');

        const heading = el(
            'h2',
            appliance.id
                ? 'Edit ' + appliance.name
                : 'Add New Appliance'
        );

        const form = el('form');

        const name = field(
            form, 'name', 'Appliance name',
            appliance.name
        );

        name.required = true;

        field(
            form, 'brand', 'Brand',
            appliance.brand
        );

        field(
            form, 'model', 'Model',
            appliance.model
        );

        field(
            form, 'subtitle', 'Subtitle',
            appliance.subtitle
        );

        field(
            form, 'description', 'Introduction',
            appliance.description, 'textarea'
        );

        field(
            form, 'icon', 'Appliance icon',
            appliance.icon || 'settings',
            'select',
            Object.fromEntries(
                Object.entries(icons).map(
                    ([key, value]) => [
                        key,
                        value + ' ' +
                        key.replaceAll('_', ' ')
                    ]
                )
            )
        );

        field(
            form, 'sort_order', 'Display order',
            appliance.sort_order ?? 10,
            'number'
        );

        field(
            form, 'visible', 'Visible to guests',
            appliance.visible ?? false,
            'checkbox'
        );

        let existingImage = appliance.image_url || null;

        const imageArea = el('div');

        form.append(imageArea);

        photograph(existingImage, pid, imageArea);

        const picker = field(
            form, 'photograph',
            'Main appliance photograph',
            '', 'file'
        );

        form.append(
            button(
                'Remove Main Photograph',
                () => {

                    existingImage = null;

                    picker.value = '';

                    imageArea.replaceChildren();

                    imageArea.append(
                        el(
                            'p',
                            'Photograph will be removed on save.',
                            'muted'
                        )
                    );

                },
                true
            )
        );

        const save = el(
            'button',
            appliance.id
                ? 'Save Appliance'
                : 'Create Appliance'
        );

        save.type = 'submit';

        const formStatus = el('p');

        formStatus.setAttribute('role', 'status');

        form.append(

            save,

            button(
                'Close Editor',
                closeEditor,
                true
            ),

            formStatus

        );

        panel.append(heading, form);

        editor.append(panel);

        form.onsubmit = async event => {

            event.preventDefault();

            if (busy || !validProperty(pid)) return;

            busy = true;

            save.disabled = true;

            formStatus.textContent = 'Saving…';

            let saved = null;

            try {

                const values = {

                    name: form.elements.name.value.trim(),

                    brand:
                        form.elements.brand.value.trim() || null,

                    model:
                        form.elements.model.value.trim() || null,

                    subtitle:
                        form.elements.subtitle.value.trim() || null,

                    description:
                        form.elements.description.value.trim() || null,

                    icon: form.elements.icon.value,

                    sort_order:
                        Number(form.elements.sort_order.value),

                    visible: form.elements.visible.checked,

                    image_url: existingImage

                };

                if (!values.name) {

                    throw new Error('Enter an appliance name.');

                }

                if (picker.files[0]) {

                    const path = await uploadImage(
                        picker.files[0], pid
                    );

                    values.image_url = 'private:' + path;

                }

                if (appliance.id) {

                    saved = check(
                        await db
                            .from('property_appliances')
                            .update(values)
                            .eq('id', appliance.id)
                            .eq('property_id', pid)
                            .select('*')
                            .single()
                    );

                } else {

                    saved = check(
                        await db
                            .from('property_appliances')
                            .insert({
                                ...values,
                                property_id: pid
                            })
                            .select('*')
                            .single()
                    );

                }

                formStatus.textContent = 'Appliance saved.';

            } catch (error) {

                formStatus.textContent = error.message;

            } finally {

                busy = false;

                save.disabled = false;

            }

            if (saved && validProperty(pid)) {

                await load();

                if (current === editorGeneration) {

                    await openAppliance(saved);

                }

            }

        };

        if (appliance.id) {

            const instructions = el('section');

            const photos = el('section');

            editor.append(instructions, photos);

            await Promise.all([

                renderInstructions(
                    appliance,
                    instructions,
                    pid,
                    current
                ),

                renderPhotos(
                    appliance,
                    photos,
                    pid,
                    current
                )

            ]);

        } else {

            panel.append(
                el(
                    'p',
                    'Save the appliance first to add instructions and additional photographs.',
                    'muted'
                )
            );

        }

    }

    async function renderInstructions(
        appliance,
        container,
        pid,
        current
    ) {

        container.replaceChildren();

        container.className = 'panel';

        container.append(
            el('h2', 'Appliance Instructions')
        );

        try {

            const rows = check(
                await db
                    .from('appliance_instructions')
                    .select('*')
                    .eq('appliance_id', appliance.id)
                    .order('sort_order')
                    .order('created_at')
            );

            if (!validProperty(pid) ||
                current !== editorGeneration) return;

            for (const [type, label] of Object.entries(types)) {

                const group = el('details');

                group.style.margin = '12px 0';

                const matching = rows.filter(
                    row => row.instruction_type === type
                );

                group.append(
                    el(
                        'summary',
                        label + ' (' + matching.length + ')'
                    )
                );

                group.open = true;

                for (const row of matching) {

                    const item = el('details');

                    item.className = 'record';

                    item.append(
                        el(
                            'summary',
                            row.title +
                            (row.visible ? '' : ' (hidden)')
                        )
                    );

                    instructionForm(
                        appliance,
                        row,
                        type,
                        item,
                        container,
                        pid,
                        current
                    );

                    group.append(item);

                }

                const add = el('details');

                add.append(
                    el('summary', '+ Add Instruction')
                );

                instructionForm(
                    appliance,
                    {},
                    type,
                    add,
                    container,
                    pid,
                    current
                );

                group.append(add);

                container.append(group);

            }

        } catch (error) {

            container.append(el('p', error.message));

        }

    }

    function instructionForm(
        appliance,
        row,
        type,
        parent,
        container,
        pid,
        current
    ) {

        const form = el('form');

        const title = field(
            form, 'title', 'Instruction title',
            row.title
        );

        title.required = true;

        field(
            form, 'description', 'Description',
            row.description, 'textarea'
        );

        field(
            form, 'icon', 'Icon (optional)',
            row.icon
        );

        field(
            form, 'sort_order', 'Display order',
            row.sort_order ?? 10, 'number'
        );

        field(
            form, 'visible', 'Visible',
            row.visible ?? true, 'checkbox'
        );

        let existingImage = row.image_url || null;

        const imageArea = el('div');

        form.append(imageArea);

        photograph(existingImage, pid, imageArea);

        const picker = field(
            form, 'photograph',
            'Instruction photograph (optional)',
            '', 'file'
        );

        form.append(
            button(
                'Remove Photograph',
                () => {

                    existingImage = null;

                    picker.value = '';

                    imageArea.replaceChildren();

                },
                true
            )
        );

        const save = el(
            'button',
            row.id ? 'Save Instruction' : 'Add Instruction'
        );

        save.type = 'submit';

        const msg = el('p');

        msg.setAttribute('role', 'status');

        form.append(save, msg);

        form.onsubmit = async event => {

            event.preventDefault();

            if (busy ||
                !validProperty(pid) ||
                current !== editorGeneration) return;

            busy = true;

            save.disabled = true;

            msg.textContent = 'Saving…';

            let success = false;

            try {

                const values = {

                    instruction_type: type,

                    title: form.elements.title.value.trim(),

                    description:
                        form.elements.description.value.trim()
                        || null,

                    icon:
                        form.elements.icon.value.trim()
                        || null,

                    sort_order:
                        Number(form.elements.sort_order.value),

                    visible: form.elements.visible.checked,

                    image_url: existingImage

                };

                if (!values.title) {

                    throw new Error('Enter an instruction title.');

                }

                if (picker.files[0]) {

                    values.image_url = 'private:' +
                        await uploadImage(picker.files[0], pid);

                }

                if (row.id) {

                    check(
                        await db
                            .from('appliance_instructions')
                            .update(values)
                            .eq('id', row.id)
                            .eq('appliance_id', appliance.id)
                            .select('id')
                            .single()
                    );

                } else {

                    check(
                        await db
                            .from('appliance_instructions')
                            .insert({
                                ...values,
                                appliance_id: appliance.id
                            })
                            .select('id')
                            .single()
                    );

                }

                success = true;

                message('Instruction saved.');

            } catch (error) {

                msg.textContent = error.message;

            } finally {

                busy = false;

                save.disabled = false;

            }

            if (success &&
                validProperty(pid) &&
                current === editorGeneration) {

                await renderInstructions(
                    appliance,
                    container,
                    pid,
                    current
                );

            }

        };

        if (row.id) {

            form.append(

                button(
                    'Delete Instruction',
                    async () => {

                        if (busy ||
                            !validProperty(pid) ||
                            current !== editorGeneration) return;

                        if (!confirm(
                            'Delete this instruction?'
                        )) return;

                        busy = true;

                        try {

                            check(
                                await db
                                    .from('appliance_instructions')
                                    .delete()
                                    .eq('id', row.id)
                                    .eq('appliance_id', appliance.id)
                                    .select('id')
                                    .single()
                            );

                            await renderInstructions(
                                appliance,
                                container,
                                pid,
                                current
                            );

                        } catch (error) {

                            msg.textContent = error.message;

                        } finally {

                            busy = false;

                        }

                    },
                    true
                )

            );

        }

        parent.append(form);

    }

    async function renderPhotos(
        appliance,
        container,
        pid,
        current
    ) {

        container.replaceChildren();

        container.className = 'panel';

        container.append(
            el('h2', 'Additional Appliance Photographs')
        );

        try {

            const rows = check(
                await db
                    .from('appliance_images')
                    .select('*')
                    .eq('appliance_id', appliance.id)
                    .order('sort_order')
                    .order('created_at')
            );

            if (!validProperty(pid) ||
                current !== editorGeneration) return;

            const picker = el('input');

            picker.type = 'file';

            picker.multiple = true;

            picker.accept = 'image/jpeg,image/png,image/webp';

            const msg = el('p');

            msg.setAttribute('role', 'status');

            const upload = button(
                'Upload Selected Photographs',
                async () => {

                    if (busy ||
                        !validProperty(pid) ||
                        current !== editorGeneration) return;

                    const files = [...picker.files];

                    if (!files.length) {

                        msg.textContent = 'Select photographs first.';

                        return;

                    }

                    busy = true;

                    upload.disabled = true;

                    let completed = 0;

                    let order = Math.max(
                        0,
                        ...rows.map(r => r.sort_order)
                    ) + 10;

                    try {

                        for (const file of files) {

                            msg.textContent =
                                'Uploading ' +
                                (completed + 1) +
                                ' of ' + files.length + '…';

                            const path = await uploadImage(
                                file, pid
                            );

                            check(
                                await db
                                    .from('appliance_images')
                                    .insert({
                                        appliance_id: appliance.id,
                                        storage_path: path,
                                        sort_order: order,
                                        visible: true
                                    })
                            );

                            completed++;

                            order += 10;

                        }

                        message(
                            completed + ' photograph(s) uploaded.'
                        );

                    } catch (error) {

                        message(
                            completed + ' uploaded. ' +
                            error.message
                        );

                    } finally {

                        busy = false;

                        upload.disabled = false;

                        if (validProperty(pid) &&
                            current === editorGeneration) {

                            await renderPhotos(
                                appliance,
                                container,
                                pid,
                                current
                            );

                        }

                    }

                }
            );

            container.append(picker, upload, msg);

            for (const row of rows) {

                const card = el('div', null, 'record');

                container.append(card);

                photograph(
                    'private:' + row.storage_path,
                    pid,
                    card
                );

                const form = el('form');

                field(
                    form, 'caption', 'Caption',
                    row.caption
                );

                field(
                    form, 'sort_order', 'Display order',
                    row.sort_order, 'number'
                );

                field(
                    form, 'visible', 'Visible',
                    row.visible, 'checkbox'
                );

                const save = el('button', 'Save Photograph');

                save.type = 'submit';

                const photoStatus = el('p');

                form.append(save, photoStatus);

                form.onsubmit = async event => {

                    event.preventDefault();

                    if (busy ||
                        !validProperty(pid) ||
                        current !== editorGeneration) return;

                    busy = true;

                    save.disabled = true;

                    try {

                        check(
                            await db
                                .from('appliance_images')
                                .update({

                                    caption:
                                        form.elements.caption.value.trim(),

                                    sort_order:
                                        Number(
                                            form.elements.sort_order.value
                                        ),

                                    visible:
                                        form.elements.visible.checked

                                })
                                .eq('id', row.id)
                                .eq('appliance_id', appliance.id)
                                .select('id')
                                .single()
                        );

                        photoStatus.textContent = 'Saved.';

                    } catch (error) {

                        photoStatus.textContent = error.message;

                    } finally {

                        busy = false;

                        save.disabled = false;

                    }

                };

                form.append(

                    button(
                        'Remove Photograph',
                        async () => {

                            if (busy ||
                                !validProperty(pid) ||
                                current !== editorGeneration) return;

                            if (!confirm(
                                'Remove this photograph?'
                            )) return;

                            busy = true;

                            try {

                                check(
                                    await db
                                        .from('appliance_images')
                                        .delete()
                                        .eq('id', row.id)
                                        .eq('appliance_id', appliance.id)
                                        .select('id')
                                        .single()
                                );

                                await renderPhotos(
                                    appliance,
                                    container,
                                    pid,
                                    current
                                );

                            } catch (error) {

                                photoStatus.textContent =
                                    error.message;

                            } finally {

                                busy = false;

                            }

                        },
                        true
                    )

                );

                card.append(form);

            }

        } catch (error) {

            container.append(el('p', error.message));

        }

    }

    $('add-appliance').addEventListener(
        'click',
        () => openAppliance()
    );

    $('refresh-appliances').addEventListener(
        'click',
        load
    );

    property.addEventListener('change', () => {

        generation++;

        closeEditor();

        appliances = [];

        list.replaceChildren();

        if (busy) {

            message(
                'An operation is still running. Refresh when complete.'
            );

            return;

        }

        load();

    });

    const observer = new MutationObserver(() => {

        if (!$('workspace').hidden) {

            observer.disconnect();

            load();

        }

    });

    observer.observe($('workspace'), {

        attributes: true,

        attributeFilter: ['hidden']

    });

    if (!$('workspace').hidden) {

        observer.disconnect();

        load();

    }

})();
