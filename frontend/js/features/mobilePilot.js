(() => {
  'use strict';
  const el = id => document.getElementById(id);
  let token = sessionStorage.getItem('astirMobilePilotToken') || '',
    assets = [],
    structure = [],
    items = [],
    selected = null,
    busy = false,
    files = [],
    draftRequest = null;
  const status = text => {
    el('pilotStatus').textContent = text;
  };
  const localNow = () => {
    const d = new Date();
    return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
  };
  const date = value => value ? new Date(value).toLocaleString('en-GB', {
    timeZone: 'Europe/Athens'
  }) : '—';
  const code = item => item.kind === 'TASK' ? 'TASK #' + (item.maintenance_task_id || 'removed') : (item
    .breakdown_id || item.scheduled_maintenance_id) ? item.kind + '-' + String(item.breakdown_id || item
    .scheduled_maintenance_id).padStart(5, '0') : item.kind + ' (removed)';
  const athensFormatter = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/Athens',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23'
  });

  // Convert timestamps to Athens time for the work form.
  function workLocal(value) {
    const parts = Object.fromEntries(athensFormatter.formatToParts(new Date(value)).map(p => [p.type, p
      .value
    ]));
    return parts.year + '-' + parts.month + '-' + parts.day + 'T' + parts.hour + ':' + parts.minute;
  }

  function workInstant(value, reference) {
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) throw Error('Enter Work Start and Work End.');
    const candidates = ['+02:00', '+03:00'].map(offset => new Date(value + offset)).filter(date => Number
      .isFinite(date.getTime()) && workLocal(date) === value);
    if (!candidates.length) throw Error('Check the date/time in Greece.');
    if (candidates.length > 1) {
      const same = reference && candidates.find(date => Math.abs(date - new Date(reference)) < 60000);
      if (same) return same;
      throw Error('This time occurs twice at the clock change. Choose an unambiguous Start / End.');
    }
    return candidates[0];
  }
  let workEndReference = null;

  // Validate the work interval before saving it.
  function readWorkTimes() {
    const start = workInstant(el('pilotWorkStart').value, selected?.work_started_at),
      end = workInstant(el('pilotWorkEnd').value, workEndReference);
    if (end < start) throw Error('Work End must be at or after Work Start.');
    if (end > Date.now()) throw Error('Work End cannot be in the future.');
    return {
      start,
      end,
      minutes: Math.round((end - start) / 60000)
    };
  }

  function showServiceTime() {
    try {
      const t = readWorkTimes();
      el('pilotServiceTime').textContent = t.minutes + ' min';
    } catch (error) {
      el('pilotServiceTime').textContent = error.message;
    }
  }

  function saveWorkTimes() {
    if (selected?.work_id) sessionStorage.setItem('astirMobilePilotTimes:' + selected.work_id, JSON
      .stringify({
        start: el('pilotWorkStart').value,
        end: el('pilotWorkEnd').value
      }));
    showServiceTime();
  }

  const mobileRefresh = createDataRefresh({
    context() {
      if (el('pilotLogout').hidden) return null;
      const home = !el('pilotHome').hidden;
      if (!home && el('pilotTaskQueue').hidden) return null;
      const user = sessionStorage.getItem('astirMobilePilotIdentity');
      const view = home ? 'home' : existingBucket + '/' + existingAsset;
      return user ? {key: user + '/' + view, home, seconds: 60} : null;
    },
    blocked: () => busy,
    async read({home}, signal, valid) {
      if (!home) return loadExistingQueue(existingBucket, existingAsset, {signal, valid});
      const [reports, queue] = await Promise.all([
        api('/mobile-pilot-api/incidents', {signal}),
        api('/mobile-pilot-api/existing-tasks?bucket=today', {signal})
      ]);
      if (!valid() || !Array.isArray(reports.incidents)) return;
      items = reports.incidents;
      existingCounts(queue.counts);
      renderItems();
    }
  });

  function show(id) {
    for (const name of ['pilotLogin', 'pilotHome', 'pilotCreate', 'pilotDetail', 'pilotTaskQueue',
        'pilotExistingDetail', 'pilotActivation', 'pilotAccess'
      ]) el(name).hidden = name !== id;
    mobileRefresh();
    window.scrollTo(0, 0);
  }

  // Send requests to the mobile pilot API.
  async function api(path, options = {}) {
    const headers = {
      'X-Mobile-Pilot-Token': token,
      ...options.headers
    };
    if (options.body && !(options.body instanceof FormData)) headers['Content-Type'] = 'application/json';
    const response = await fetch(path, {
      ...options,
      headers,
      cache: 'no-store'
    });
    const data = await response.json().catch(() => ({
      error: 'Unexpected server response.'
    }));
    if (!response.ok) {
      const error = new Error(data.error || 'Request failed.');
      error.status = response.status;
      error.field = data.field;
      if (response.status === 401) {
        clearMobileAccessUI();
        token = '';
        sessionStorage.removeItem('astirMobilePilotToken');
        show('pilotLogin');
        el('pilotLogout').hidden = true;
      }
      throw error;
    }
    return data;
  }

  function button(text, handler) {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = text;
    b.onclick = handler;
    return b;
  }

  function clearFiles() {
    files.forEach(x => URL.revokeObjectURL(x.url));
    files = [];
    el('pilotDraftPhotos').replaceChildren();
  }

  // Show photos selected for the new work item.
  function renderFiles() {
    el('pilotDraftPhotos').replaceChildren();
    for (const entry of files) {
      const box = document.createElement('div');
      box.className = 'photo';
      const img = document.createElement('img');
      img.src = entry.url;
      img.alt = entry.file.name;
      box.append(img, button('Remove', () => {
        URL.revokeObjectURL(entry.url);
        files = files.filter(x => x !== entry);
        renderFiles();
      }));
      el('pilotDraftPhotos').appendChild(box);
    }
  }

  function addFiles(input) {
    const additions = Array.from(input.files || []);
    input.value = '';
    const merged = [...files];
    for (const file of additions) {
      if (merged.some(x => x.file.name === file.name && x.file.size === file.size && x.file.lastModified ===
          file.lastModified)) continue;
      merged.push({
        file
      });
    }
    if (merged.length > 5 || merged.reduce((n, x) => n + x.file.size, 0) > 8 * 1024 * 1024) return status(
      'Select up to 5 photos, 8 MB total.');
    if (merged.some(x => !['image/jpeg', 'image/png', 'image/webp'].includes(x.file.type))) return status(
      'Use JPG, PNG or WebP images.');
    files = merged.map(x => x.url ? x : {
      ...x,
      url: URL.createObjectURL(x.file)
    });
    renderFiles();
  }

  function renderAssets() {
    const chosen = el('pilotAsset').value,
      q = el('pilotAssetSearch').value.trim().toLowerCase();
    el('pilotAsset').replaceChildren(new Option('Select asset…', ''));
    for (const a of assets) {
      const label = [a.model, 'SN ' + a.serial_number, a.line].filter(Boolean).join(' · ');
      if (!q || label.toLowerCase().includes(q) || String(a.id) === chosen) el('pilotAsset').add(new Option(
        label, a.id));
    }
    el('pilotAsset').value = chosen;
  }

  // Populate section and unit choices for the selected asset.
  function populateStructure(section = '', unit = '') {
    const asset = Number(el('pilotAsset').value),
      rows = structure.filter(x => Number(x.asset_id) === asset);
    const sections = [...new Set(rows.map(x => x.section).filter(Boolean))].sort((a, b) => a.localeCompare(
      b, 'el'));
    el('pilotSection').replaceChildren(new Option(sections.length ? 'Select section…' :
      'No sections — use full CMMS', ''));
    for (const value of sections) el('pilotSection').add(new Option(value, value));
    el('pilotSection').value = sections.includes(section) ? section : '';
    populateUnits(unit);
  }

  function populateUnits(unit = '') {
    const units = [...new Set(structure.filter(x => Number(x.asset_id) === Number(el('pilotAsset').value) &&
      x.section === el('pilotSection').value).map(x => x.unit).filter(Boolean))].sort((a, b) => a
      .localeCompare(b, 'el'));
    el('pilotUnit').replaceChildren(new Option('Select unit…', ''));
    for (const value of units) el('pilotUnit').add(new Option(value, value));
    const hasSection = !!el('pilotSection').value;
    if (hasSection) el('pilotUnit').add(new Option('＋ New unit', '__new__'));
    el('pilotUnit').value = units.includes(unit) ? unit : hasSection && (unit || !units.length) ?
      '__new__' : '';
    el('pilotNewUnit').value = units.includes(unit) ? '' : hasSection ? unit : '';
    updateUnitMode();
  }

  function currentUnit() {
    return el('pilotUnit').value === '__new__' ? el('pilotNewUnit').value.trim() : el('pilotUnit').value;
  }

  function updateUnitMode() {
    const active = document.querySelector('[name="pilotKind"]:checked').value === 'TASK' && !!el(
      'pilotSection').value && el('pilotUnit').value === '__new__';
    el('pilotNewUnitGroup').hidden = !active;
    el('pilotNewUnit').disabled = !active;
    el('pilotNewUnit').required = active;
  }

  function updateKind() {
    const simple = document.querySelector('[name="pilotKind"]:checked').value === 'TASK';
    el('pilotStructure').hidden = !simple;
    for (const id of ['pilotSection', 'pilotUnit']) {
      el(id).required = simple;
      el(id).disabled = !simple;
    }
    updateUnitMode();
    el('pilotAt').required = !simple;
    el('pilotTiming').hidden = simple;
    el('pilotDescriptionGroup').hidden = simple;
    el('pilotAtLabel').textContent = document.querySelector('[name="pilotKind"]:checked').value === 'SM' ?
      'Scheduled start *' : 'Incident started *';
  }

  // Preserve form values while work is being created.
  function saveFormDraft() {
    if (draftRequest) return;
    sessionStorage.setItem('astirMobilePilotForm', JSON.stringify({
      asset: el('pilotAsset').value,
      section: el('pilotSection').value,
      unit: currentUnit(),
      kind: document.querySelector('[name="pilotKind"]:checked').value,
      title: el('pilotTitle').value,
      at: el('pilotAt').value,
      description: el('pilotDescription').value
    }));
  }

  function restoreFormDraft() {
    try {
      const d = JSON.parse(sessionStorage.getItem('astirMobilePilotForm') || 'null');
      if (!d) return;
      el('pilotAsset').value = d.asset;
      populateStructure(d.section, d.unit);
      el('pilotTitle').value = d.title || '';
      el('pilotAt').value = d.at || localNow();
      el('pilotDescription').value = d.description || '';
      document.querySelector('[name="pilotKind"][value="' + (['SM', 'TASK'].includes(d.kind) ? d.kind :
        'BD') + '"]').checked = true;
    } catch {}
  }

  async function refresh() {
    const data = await api('/mobile-pilot-api/incidents');
    items = data.incidents;
    renderItems();
  }

  // Render work items on the home screen.
  function renderItems() {
    const list = el('pilotItems');
    list.replaceChildren();
    if (!items.length) {
      list.textContent = 'No pilot incidents yet.';
      return;
    }
    for (const item of items) {
      const card = document.createElement('article');
      card.className = 'item';
      const badge = document.createElement('span');
      badge.className = 'badge ' + (item.kind === 'BD' ? 'bd' : item.kind === 'TASK' ? 'task' : 'sm');
      badge.textContent = code(item);
      const h = document.createElement('h3');
      h.textContent = item.title || 'Incident unavailable';
      const meta = document.createElement('small');
      meta.textContent = [item.model, item.line, 'Work: ' + (item.work_completed_at || item.task_status ===
          'Done' ? 'Done' : item.work_id ? 'In progress' : 'Not started'), item.kind === 'TASK' ? null :
        item.kind + ': ' + item.incident_status
      ].filter(Boolean).join(' · ');
      card.append(badge, h, meta, button(item.work_id ? 'Continue / View' : 'View / Start work', () =>
        openItem(item.id)));
      list.appendChild(card);
    }
  }

  // Load the current session and initial data.
  async function bootstrap() {
    const data = await api('/mobile-pilot-api/bootstrap');
    assets = data.assets;
    structure = data.structure || [];
    el('pilotUser').textContent = data.user.name + ' · ' + data.user.role;
    el('pilotManageAccess').hidden = !data.user.can_manage_access;
    const previousUser = sessionStorage.getItem('astirMobilePilotIdentity');
    if (previousUser !== String(data.user.id)) {
      clearMobileAccessUI();
      for (const key of Object.keys(sessionStorage))
        if (key.startsWith('astirMobilePilot') && key !== 'astirMobilePilotToken') sessionStorage
          .removeItem(key);
      draftRequest = null;
      selected = null;
      clearFiles();
      clearExistingUI();
    }
    sessionStorage.setItem('astirMobilePilotIdentity', String(data.user.id));
    el('pilotLogout').hidden = false;
    await refresh();
    renderAssets();
    show('pilotHome');
    api('/mobile-pilot-api/existing-tasks?bucket=today').then(data => existingCounts(data.counts)).catch(
    () => {});
  }
  el('pilotLoginForm').onsubmit = async event => {
    event.preventDefault();
    if (busy) return;
    busy = true;
    const submit = event.submitter;
    submit.disabled = true;
    status('Signing in…');
    try {
      const data = await api('/mobile-pilot-api/login', {
        method: 'POST',
        body: JSON.stringify({
          access_key: el('pilotKey').value,
          remember: el('pilotRemember').checked
        })
      });
      token = data.token || '';
      if (token) sessionStorage.setItem('astirMobilePilotToken', token);
      else sessionStorage.removeItem('astirMobilePilotToken');
      el('pilotKey').value = '';
      await bootstrap();
      status('');
    } catch (error) {
      status(error.message);
    } finally {
      busy = false;
      submit.disabled = false;
    }
  };
  el('pilotLogout').onclick = async () => {
    if (busy) return;
    clearMobileAccessUI();
    try {
      await api('/mobile-pilot-api/logout', {
        method: 'POST'
      });
    } catch (error) {
      status(error.message);
      return;
    }
    token = '';
    sessionStorage.removeItem('astirMobilePilotToken');
    for (const k of Object.keys(sessionStorage))
      if (k.startsWith('astirMobilePilot')) sessionStorage.removeItem(k);
    items = [];
    assets = [];
    selected = null;
    draftRequest = null;
    clearFiles();
    el('pilotNotes').value = '';
    el('pilotCreateForm').reset();
    el('pilotItems').replaceChildren();
    el('pilotDetailHeading').replaceChildren();
    el('pilotDetailFacts').replaceChildren();
    el('pilotSavedPhotos').replaceChildren();
    el('pilotLogout').hidden = true;
    el('pilotUser').textContent = 'Mobile pilot';
    el('pilotManageAccess').hidden = true;
    clearExistingUI();
    status('Signed out.');
    show('pilotLogin');
  };
  el('pilotNew').onclick = () => {
    if (busy) return;
    status('');
    if (!draftRequest) {
      el('pilotCreateForm').reset();
      el('pilotAt').value = localNow();
      el('pilotAssetSearch').value = '';
      el('pilotDraftFields').disabled = false;
      renderAssets();
      populateStructure();
      restoreFormDraft();
    } else {
      el('pilotAssetSearch').value = '';
      renderAssets();
      el('pilotAsset').value = draftRequest.asset_id;
      populateStructure(draftRequest.section, draftRequest.unit);
      el('pilotTitle').value = draftRequest.title;
      el('pilotDescription').value = draftRequest.description;
      const d = new Date(draftRequest.incident_at);
      el('pilotAt').value = new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0,
        16);
      document.querySelector('[name="pilotKind"][value="' + draftRequest.kind + '"]').checked = true;
      el('pilotDraftFields').disabled = true;
      status('Retrying the previously submitted draft safely.');
    }
    updateKind();
    show('pilotCreate');
  };
  el('pilotCreateForm').addEventListener('input', saveFormDraft);
  el('pilotCreateForm').addEventListener('change', saveFormDraft);
  el('pilotAssetSearch').oninput = renderAssets;
  el('pilotAsset').onchange = () => {
    populateStructure();
    saveFormDraft();
  };
  el('pilotSection').onchange = () => {
    populateUnits();
    saveFormDraft();
  };
  el('pilotUnit').onchange = () => {
    el('pilotNewUnit').value = '';
    updateUnitMode();
    saveFormDraft();
  };
  document.querySelectorAll('[name="pilotKind"]').forEach(radio => radio.onchange = updateKind);
  el('pilotTakePhoto').onclick = () => el('pilotCamera').click();
  el('pilotChoosePhoto').onclick = () => el('pilotFiles').click();
  el('pilotCamera').onchange = () => addFiles(el('pilotCamera'));
  el('pilotFiles').onchange = () => addFiles(el('pilotFiles'));
  el('pilotCreateBack').onclick = async () => {
    if (busy) return;
    try {
      await refresh();
      show('pilotHome');
      status(draftRequest ?
        'A submission may be pending. Check the list before retrying the same draft.' : '');
    } catch (error) {
      status(error.message);
    }
  };
  async function upload(id, selectedFiles) {
    if (!selectedFiles.length) return;
    const data = new FormData();
    for (const file of selectedFiles) data.append('files', file);
    await api('/mobile-pilot-api/incidents/' + id + '/photos', {
      method: 'POST',
      body: data
    });
  }
  el('pilotCreateForm').onsubmit = async event => {
    event.preventDefault();
    if (busy) return;
    if (!draftRequest) {
      if (!el('pilotCreateForm').reportValidity()) return;
      const at = new Date(document.querySelector('[name="pilotKind"]:checked').value === 'TASK' ? Date
        .now() : el('pilotAt').value);
      if (Number.isNaN(at.getTime())) return status('Check the date/time.');
      draftRequest = {
        request_id: crypto.randomUUID(),
        asset_id: Number(el('pilotAsset').value),
        kind: document.querySelector('[name="pilotKind"]:checked').value,
        title: el('pilotTitle').value.trim(),
        description: document.querySelector('[name="pilotKind"]:checked').value === 'TASK' ? '' : el(
          'pilotDescription').value.trim(),
        incident_at: at.toISOString(),
        start_work: event.submitter?.dataset.start === 'true',
        ...(document.querySelector('[name="pilotKind"]:checked').value === 'TASK' ? {
          section: el('pilotSection').value,
          unit: currentUnit(),
          ...(el('pilotUnit').value === '__new__' ? {
            new_unit: true
          } : {})
        } : {})
      };
      sessionStorage.setItem('astirMobilePilotDraft', JSON.stringify(draftRequest));
    }
    busy = true;
    let savedId = null;
    el('pilotDraftFields').disabled = true;
    el('pilotSaveOnly').disabled = true;
    el('pilotSaveStart').disabled = true;
    status('Saving incident…');
    try {
      const result = await api('/mobile-pilot-api/incidents', {
        method: 'POST',
        body: JSON.stringify(draftRequest)
      });
      const id = result.incident.id;
      savedId = id;
      if (draftRequest.kind === 'TASK' && !structure.some(x => Number(x.asset_id) === draftRequest
          .asset_id && x.section === draftRequest.section && x.unit === draftRequest.unit)) structure
        .push({
          asset_id: draftRequest.asset_id,
          section: draftRequest.section,
          unit: draftRequest.unit
        });
      draftRequest = null;
      sessionStorage.removeItem('astirMobilePilotDraft');
      sessionStorage.removeItem('astirMobilePilotForm');
      let photoMessage = '';
      try {
        await upload(id, files.map(x => x.file));
      } catch (error) {
        photoMessage = 'Incident saved. Photos were not confirmed: ' + error.message +
          ' Check the Photos list before retrying.';
      }
      clearFiles();
      await refresh();
      await openItem(id);
      status(photoMessage || 'Incident saved.');
    } catch (error) {
      if (savedId) {
        show(error.status === 401 ? 'pilotLogin' : 'pilotHome');
        status(
          'Incident saved successfully. Sign in / refresh My work to continue. Do not create it again.'
          );
      } else if (error.status && error.status < 500) {
        draftRequest = null;
        sessionStorage.removeItem('astirMobilePilotDraft');
        el('pilotDraftFields').disabled = false;
        status(error.message);
        if (error.field === 'section') el('pilotSection').focus();
        if (error.field === 'unit')(el('pilotUnit').value === '__new__' ? el('pilotNewUnit') : el(
          'pilotUnit')).focus();
      } else status(error.message + ' Retry to submit the SAME draft safely, or check My work.');
    } finally {
      busy = false;
      el('pilotSaveOnly').disabled = false;
      el('pilotSaveStart').disabled = false;
    }
  };
  async function loadPhotos(item) {
    const list = el('pilotSavedPhotos');
    list.replaceChildren();
    try {
      const data = await api('/mobile-pilot-api/incidents/' + item.id + '/photos');
      if (selected?.id !== item.id) return;
      if (!data.attachments.length) list.textContent = 'No photos or attachments yet.';
      for (const file of data.attachments) {
        const box = document.createElement('div');
        box.className = 'photo';
        try {
          const opened = await api('/attachments/' + file.id + '/open');
          if (selected?.id !== item.id) return;
          const link = document.createElement('a');
          link.href = opened.url;
          link.target = '_blank';
          link.rel = 'noopener';
          if (file.mime_type?.startsWith('image/')) {
            const img = document.createElement('img');
            img.src = opened.url;
            img.alt = file.file_name;
            link.appendChild(img);
          } else link.textContent = file.file_name;
          const name = document.createElement('small');
          name.textContent = file.file_name;
          box.append(link, name);
        } catch {
          const note = document.createElement('small');
          note.textContent = file.file_name + ' — preview unavailable';
          box.appendChild(note);
        }
        if (selected?.id !== item.id) return;
        list.appendChild(box);
      }
    } catch (error) {
      if (selected?.id === item.id) list.textContent = error.message;
    }
  }

  // Display the selected work item and its available actions.
  async function openItem(id) {
    selected = items.find(x => x.id === id);
    if (!selected) return;
    const item = selected;
    show('pilotDetail');
    const heading = el('pilotDetailHeading');
    heading.replaceChildren();
    const badge = document.createElement('span');
    badge.className = 'badge ' + (item.kind === 'BD' ? 'bd' : item.kind === 'TASK' ? 'task' : 'sm');
    badge.textContent = code(item);
    const h = document.createElement('h1');
    h.textContent = item.title || 'Incident unavailable';
    heading.append(badge, h);
    const facts = el('pilotDetailFacts');
    facts.replaceChildren();
    for (const [label, value] of [
        ['Asset', [item.model, 'SN ' + item.serial_number, item.line].join(' · ')],
        [item.kind === 'TASK' ? 'Task status' : 'Incident status', item.incident_status],
        [item.kind === 'BD' ? 'Incident started' : 'Scheduled start', date(item.kind === 'BD' ? item
          .incident_started_at : item.scheduled_start_at)], ...(['TASK', 'BD'].includes(item.kind) ? [
          ['Section', item.section || '—'],
          ['Unit', item.unit || '—']
        ] : []), ...(item.kind === 'BD' ? [
          ['BD restored at', date(item.incident_closed_at)]
        ] : []), ['Your work started', date(item.work_started_at)],
        ['Work completed', item.work_completed_at ? date(item.work_completed_at) : item.task_status ===
          'Done' ? 'Completed from CMMS' : '—'
        ]
      ]) {
      const row = document.createElement('div');
      row.className = 'fact';
      const name = document.createElement('span'),
        val = document.createElement('strong');
      name.textContent = label;
      val.textContent = value;
      row.append(name, val);
      facts.appendChild(row);
    }
    fillBDLocation(item);
    const complete = !!item.work_completed_at || item.task_status === 'Done';
    el('pilotRestoreSection').hidden = !(item.kind === 'BD' && item.work_completed_at && item
      .task_status === 'Done' && ['OPEN', 'IN_PROGRESS'].includes(item.incident_status));
    el('pilotRestoredAt').value = workLocal(item.work_completed_at || item.task_completed_at ||
    new Date());
    el('pilotRestoredConfirm').checked = false;
    el('pilotDownPreview').textContent = item.work_completed_at && item.work_started_at ?
      'Downtime on close: ' + Math.round((new Date(item.work_completed_at) - new Date(item
        .work_started_at)) / 60000) + ' min (same as service time).' : '';
    el('pilotWorkControls').hidden = !item.work_id || !item.task_id || complete;
    el('pilotComplete').hidden = !item.work_id || !item.task_id || complete;
    el('pilotStart').hidden = !!item.work_id || !item.incident_status || ['CLOSED', 'Done', 'Cancelled']
      .includes(item.incident_status);
    el('pilotNotes').value = sessionStorage.getItem('astirMobilePilotNotes:' + item.work_id) ?? item
      .notes ?? '';
    workEndReference = item.work_completed_at || new Date().toISOString();
    el('pilotWorkStart').value = item.work_started_at ? workLocal(item.work_started_at) : '';
    el('pilotWorkEnd').value = workLocal(workEndReference);
    if (!complete && item.work_id) {
      try {
        const saved = JSON.parse(sessionStorage.getItem('astirMobilePilotTimes:' + item.work_id) ||
          'null');
        if (saved) {
          el('pilotWorkStart').value = saved.start;
          el('pilotWorkEnd').value = saved.end;
        }
      } catch {}
    }
    showServiceTime();
    el('pilotMorePhotos').value = '';
    await loadPhotos(item);
  }
  el('pilotNotes').oninput = () => {
    if (selected?.work_id) sessionStorage.setItem('astirMobilePilotNotes:' + selected.work_id, el(
      'pilotNotes').value);
  };
  el('pilotDetailBack').onclick = async () => {
    if (busy) return;
    try {
      await refresh();
      show('pilotHome');
      status('');
    } catch (error) {
      status(error.message);
    }
  };
  el('pilotRefresh').onclick = async () => {
    if (busy) return;
    try {
      await refresh();
      status('Updated.');
    } catch (error) {
      status(error.message);
    }
  };
  async function run(button, operation) {
    if (busy || !selected) return;
    busy = true;
    button.disabled = true;
    status('Saving…');
    try {
      await operation();
      await refresh();
      await openItem(selected.id);
      status('Saved.');
    } catch (error) {
      status(error.message);
    } finally {
      busy = false;
      button.disabled = false;
    }
  }
  el('pilotStart').onclick = () => run(el('pilotStart'), () => api('/mobile-pilot-api/incidents/' + selected
    .id + '/start-work', {
      method: 'POST'
    }));
  el('pilotSaveNotes').onclick = () => run(el('pilotSaveNotes'), () => api('/mobile-pilot-api/work/' +
    selected.work_id + '/notes', {
      method: 'PATCH',
      body: JSON.stringify({
        notes: el('pilotNotes').value
      })
    }));
  el('pilotWorkStart').oninput = saveWorkTimes;
  el('pilotWorkEnd').oninput = saveWorkTimes;

  // Set up section and unit selection for a breakdown.
  function fillBDLocation(item) {
    el('pilotBDLocation').hidden = item.kind !== 'BD';
    let saved;
    try {
      saved = JSON.parse(sessionStorage.getItem('astirMobilePilotBDLocation:' + item.id) || 'null');
    } catch {}
    const section = saved?.section || item.section || '',
      unit = saved?.unit || item.unit || '';
    const sections = [...new Set(structure.filter(x => Number(x.asset_id) === Number(item.asset_id)).map(
      x => x.section).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'el'));
    el('pilotBDSection').replaceChildren(new Option('Select section…', ''));
    for (const value of sections) el('pilotBDSection').add(new Option(value, value));
    el('pilotBDSection').value = sections.includes(section) ? section : '';
    fillBDUnits(unit);
  }

  function fillBDUnits(unit = '') {
    const section = el('pilotBDSection').value,
      units = [...new Set(structure.filter(x => Number(x.asset_id) === Number(selected?.asset_id) && x
        .section === section).map(x => x.unit).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'el'));
    el('pilotBDUnit').replaceChildren(new Option('Select unit…', ''));
    for (const value of units) el('pilotBDUnit').add(new Option(value, value));
    if (section) el('pilotBDUnit').add(new Option('＋ New unit', '__new__'));
    el('pilotBDUnit').value = units.includes(unit) ? unit : section && (unit || !units.length) ? '__new__' :
      '';
    el('pilotBDNewUnit').value = units.includes(unit) ? '' : section ? unit : '';
    el('pilotBDNewUnitGroup').hidden = el('pilotBDUnit').value !== '__new__';
  }

  function bdLocation() {
    return {
      section: el('pilotBDSection').value,
      unit: el('pilotBDUnit').value === '__new__' ? el('pilotBDNewUnit').value.trim() : el('pilotBDUnit')
        .value,
      new_unit: el('pilotBDUnit').value === '__new__'
    };
  }

  function saveBDLocation() {
    if (selected?.kind === 'BD') sessionStorage.setItem('astirMobilePilotBDLocation:' + selected.id, JSON
      .stringify(bdLocation()));
  }
  el('pilotBDSection').onchange = () => {
    fillBDUnits();
    saveBDLocation();
  };
  el('pilotBDUnit').onchange = () => {
    el('pilotBDNewUnit').value = '';
    el('pilotBDNewUnitGroup').hidden = el('pilotBDUnit').value !== '__new__';
    saveBDLocation();
  };
  el('pilotBDNewUnit').oninput = saveBDLocation;
  el('pilotComplete').onclick = () => {
    let times;
    try {
      times = readWorkTimes();
    } catch (error) {
      status(error.message);
      return;
    }
    const location = selected?.kind === 'BD' ? bdLocation() : null;
    if (location && (!location.section || !location.unit)) return status(
      'Select Section and Unit for this work.');
    const body = {
      notes: el('pilotNotes').value,
      work_started_at: times.start.toISOString(),
      work_ended_at: times.end.toISOString(),
      ...(location || {})
    };
    return run(el('pilotComplete'), async () => {
      await api('/mobile-pilot-api/work/' + selected.work_id + '/complete', {
        method: 'POST',
        body: JSON.stringify(body)
      });
      sessionStorage.removeItem('astirMobilePilotNotes:' + selected.work_id);
      sessionStorage.removeItem('astirMobilePilotTimes:' + selected.work_id);
      sessionStorage.removeItem('astirMobilePilotBDLocation:' + selected.id);
      if (location && !structure.some(x => Number(x.asset_id) === Number(selected.asset_id) && x
          .section === location.section && x.unit === location.unit)) structure.push({
        asset_id: selected.asset_id,
        section: location.section,
        unit: location.unit
      });
    });
  };
  el('pilotRestore').onclick = () => {
    if (!selected || selected.kind !== 'BD') return;
    if (!el('pilotRestoredConfirm').checked) return status('Confirm that the asset is restored.');
    let at;
    try {
      at = workInstant(el('pilotRestoredAt').value, selected.work_completed_at || selected
        .task_completed_at);
      if (at > Date.now()) throw Error('Restored At cannot be in the future.');
    } catch (error) {
      status(error.message);
      return;
    }
    return run(el('pilotRestore'), () => api('/mobile-pilot-api/incidents/' + selected.id + '/restore', {
      method: 'POST',
      body: JSON.stringify({
        closed_at: at.toISOString(),
        restored: true
      })
    }));
  };
  el('pilotUploadPhotos').onclick = () => {
    const selectedFiles = Array.from(el('pilotMorePhotos').files || []);
    if (!selectedFiles.length) return status('Select a photo first.');
    if (selectedFiles.length > 5 || selectedFiles.reduce((n, f) => n + f.size, 0) > 8 * 1024 * 1024)
      return status('Up to 5 photos, 8 MB total.');
    return run(el('pilotUploadPhotos'), () => upload(selected.id, selectedFiles));
  };
  window.addEventListener('beforeunload', event => {
    if (busy || files.length) {
      event.preventDefault();
      event.returnValue = '';
    }
  });
  try {
    draftRequest = JSON.parse(sessionStorage.getItem('astirMobilePilotDraft') || 'null');
  } catch {}
  /* Existing CMMS tasks: separate from creation / BD / SM pilot work. */
  let existingBucket = 'today',
    existingAsset = null,
    existingTask = null,
    existingStartReference = null,
    existingStartTouched = false;
  const existingKey = (name, id) => 'astirMobilePilotExisting:' + name + ':' + id;

  // Update the home screen counters for existing CMMS tasks.
  function existingCounts(counts) {
    for (const key of ['today', 'overdue', 'in_progress']) el('pilotQueueCount_' + key).textContent =
      String(counts?.[key] ?? 0);
    el('pilotQueueOpen_in_progress').hidden = !(counts?.in_progress > 0);
    el('pilotQueueTab_in_progress').hidden = !(counts?.in_progress > 0);
  }
  async function loadExistingQueue(bucket = existingBucket, assetId = null, {signal, valid} = {}) {
    const data = await api('/mobile-pilot-api/existing-tasks?bucket=' + encodeURIComponent(bucket) + (
      assetId ? '&asset_id=' + Number(assetId) : ''), {signal});
    if (valid && !valid()) return;
    existingBucket = bucket;
    existingAsset = assetId;
    existingTask = null;
    for (const key of ['today', 'overdue', 'in_progress']) el('pilotQueueTab_' + key).setAttribute(
      'aria-pressed', String(key === bucket));
    existingCounts(data.counts);
    if (!valid) show('pilotTaskQueue');
    el('pilotQueueHeading').textContent = bucket === 'in_progress' ? 'In Progress' : bucket ===
      'overdue' ? 'Overdue work' : 'Today’s work';
    el('pilotQueueAssetsBack').hidden = !assetId;
    const list = el('pilotQueueItems');
    list.replaceChildren();
    const records = data.assets || data.tasks || [];
    if (!records.length) {
      list.textContent = 'No ' + (bucket === 'in_progress' ? 'active work sessions' : 'matching tasks') +
        '.';
      return;
    }
    for (const record of records) {
      const card = document.createElement('article');
      card.className = 'item';
      const h = document.createElement('h3'),
        meta = document.createElement('small');
      if (data.assets) {
        h.textContent = record.model;
        meta.textContent = ['SN ' + record.serial_number, record.line, record.task_count + ' tasks']
          .filter(Boolean).join(' · ');
        card.append(h, meta, button('View tasks', () => existingAction(() => loadExistingQueue(bucket,
          record.asset_id))));
      } else {
        h.textContent = 'Task #' + record.id + ' · ' + record.task;
        meta.textContent = [record.model, record.serial_number, record.line, [record.section, record.unit]
          .filter(Boolean).join(' / '), 'Due: ' + date(record.due_date)
        ].filter(Boolean).join(' · ');
        card.append(h, meta);
        if (record.available === false) {
          const warning = document.createElement('p');
          warning.className = 'hint';
          warning.textContent =
            'Changed or completed in CMMS. This session cannot create another execution.';
          card.append(warning, button('Dismiss changed session', () => existingAction(async () => {
            await api('/mobile-pilot-api/existing-work/' + record.work_id + '/dismiss', {
              method: 'POST'
            });
            await loadExistingQueue();
          })));
        } else card.append(button(record.work_id ? 'Resume work' : 'View task', () => existingAction(() =>
          openExistingTask(record.id))));
      }
      list.append(card);
    }
  }
  async function existingAction(operation) {
    if (busy) return;
    busy = true;
    const controls = [...document.querySelectorAll(
      '#pilotTaskQueue button,#pilotExistingDetail button,#pilotExistingDetail input,#pilotExistingDetail textarea'
      )].map(control => [control, control.disabled]);
    for (const [control] of controls) control.disabled = true;
    status('Loading…');
    try {
      await operation();
    } catch (error) {
      status(error.message);
    } finally {
      for (const [control, disabled] of controls) control.disabled = disabled;
      busy = false;
      if (el('pilotStatus').textContent === 'Loading…') status('');
    }
  }
  for (const bucket of ['today', 'overdue', 'in_progress']) {
    el('pilotQueueOpen_' + bucket).onclick = () => existingAction(() => loadExistingQueue(bucket));
    el('pilotQueueTab_' + bucket).onclick = () => existingAction(() => loadExistingQueue(bucket));
  }
  el('pilotQueueBack').onclick = () => {
    if (!busy) {
      existingTask = null;
      show('pilotHome');
      status('');
    }
  };
  el('pilotQueueAssetsBack').onclick = () => existingAction(() => loadExistingQueue(existingBucket));
  el('pilotQueueRefresh').onclick = () => existingAction(() => loadExistingQueue(existingBucket,
    existingAsset));
  el('pilotExistingBack').onclick = () => existingAction(() => loadExistingQueue(existingBucket,
    existingAsset));

  function clearExistingUI() {
    existingTask = null;
    el('pilotExistingFacts').replaceChildren();
    el('pilotExistingAttachments').replaceChildren();
    el('pilotQueueItems').replaceChildren();
    el('pilotExistingNotes').value = '';
  }

  // Load the selected task from the CMMS queue.
  async function openExistingTask(id) {
    const data = await api('/mobile-pilot-api/existing-tasks/' + Number(id));
    existingTask = data.task;
    const task = existingTask;
    el('pilotExistingTitle').textContent = 'Task #' + task.id + ' · ' + task.task;
    const facts = el('pilotExistingFacts');
    facts.replaceChildren();
    for (const [label, value] of [
        ['Asset', [task.model, 'SN ' + task.serial_number, task.line].filter(Boolean).join(' · ')],
        ['Section / Unit', [task.section, task.unit].filter(Boolean).join(' / ') || '—'],
        ['Type', Number(task.frequency_hours) > 0 ? 'Preventive' : 'Planned'],
        ['Estimated service time', task.estimated_duration_min == null ? '—' : task
          .estimated_duration_min + ' min'
        ],
        ['Due', date(task.due_date)],
        ['Instructions / current notes', task.notes || '—']
      ]) {
      const row = document.createElement('div');
      row.className = 'fact';
      const name = document.createElement('span'),
        text = document.createElement('strong');
      name.textContent = label;
      text.textContent = value;
      row.append(name, text);
      facts.append(row);
    }
    const active = !!task.work_id,
      available = task.work_available !== false;
    el('pilotExistingControls').hidden = !available;
    el('pilotExistingComplete').hidden = !available;
    el('pilotExistingDismiss').hidden = !active || available;
    el('pilotExistingWarning').textContent = available ? '' :
      'This task changed after Start. Dismiss this session and review the current task.';
    const estimate = task.estimated_duration_min;
    existingStartReference = task.work_started_at || new Date(Date.now() - (estimate ?? 0) * 60000)
      .toISOString();
    existingStartTouched = !!task.work_started_at;
    el('pilotExistingWorkStart').value = workLocal(existingStartReference);
    el('pilotExistingMinutes').value = '';
    el('pilotExistingMinutes').placeholder = estimate == null ? 'Enter actual minutes' :
      'Blank = estimated ' + estimate + ' min';
    el('pilotExistingEstimate').textContent = estimate == null ?
      'No estimated duration is set. Enter Service time.' : 'Leave blank to use the estimated ' +
      estimate + ' min.';
    el('pilotExistingNotes').value = task.work_notes || '';
    try {
      const saved = JSON.parse(sessionStorage.getItem(existingKey('close-draft', task.id)) || 'null');
      if (saved && JSON.stringify(saved.snapshot) === JSON.stringify(task.task_snapshot) && String(saved
          .last) === String(task.last_execution_id)) {
        el('pilotExistingWorkStart').value = saved.start;
        el('pilotExistingMinutes').value = saved.minutes;
        el('pilotExistingNotes').value = saved.notes;
        existingStartTouched = saved.startTouched;
      }
    } catch {}
    existingDuration();
    el('pilotExistingFiles').value = '';
    show('pilotExistingDetail');
    await existingAttachments(task.id);
  }

  // Calculate the finish time from the start and service minutes.
  function existingTimes() {
    const raw = el('pilotExistingMinutes').value,
      minutes = raw === '' ? existingTask?.estimated_duration_min : Number(raw);
    if (minutes == null || !Number.isInteger(minutes) || minutes < 0 || !el('pilotExistingMinutes')
      .checkValidity()) throw Error('Enter Service time, or leave it blank when an estimate exists.');
    const start = workInstant(el('pilotExistingWorkStart').value, existingStartReference),
      end = new Date(start.getTime() + minutes * 60000);
    if (!Number.isFinite(end.getTime()) || end > Date.now()) throw Error(
      'Start plus Service time cannot finish in the future.');
    return {
      start,
      end,
      minutes,
      override: raw === '' ? null : minutes
    };
  }

  function existingDuration() {
    try {
      const time = existingTimes();
      el('pilotExistingServiceTime').textContent = time.minutes + ' min · Finish: ' + date(time.end);
    } catch (error) {
      el('pilotExistingServiceTime').textContent = error.message;
    }
  }

  function existingSaveDraft() {
    if (existingTask) sessionStorage.setItem(existingKey('close-draft', existingTask.id), JSON.stringify({
      snapshot: existingTask.task_snapshot,
      last: existingTask.last_execution_id,
      start: el('pilotExistingWorkStart').value,
      minutes: el('pilotExistingMinutes').value,
      notes: el('pilotExistingNotes').value,
      startTouched: existingStartTouched
    }));
    existingDuration();
  }
  el('pilotExistingWorkStart').oninput = () => {
    existingStartTouched = true;
    existingSaveDraft();
  };
  el('pilotExistingMinutes').oninput = () => {
    if (!existingStartTouched) {
      const raw = el('pilotExistingMinutes').value,
        minutes = raw === '' ? existingTask?.estimated_duration_min : Number(raw);
      if (minutes != null && Number.isInteger(minutes) && minutes >= 0) {
        existingStartReference = new Date(Date.now() - minutes * 60000).toISOString();
        el('pilotExistingWorkStart').value = workLocal(existingStartReference);
      }
    }
    existingSaveDraft();
  };
  el('pilotExistingNotes').oninput = existingSaveDraft;
  el('pilotExistingComplete').onclick = () => {
    let times;
    try {
      times = existingTimes();
    } catch (error) {
      status(error.message);
      return;
    }
    const task = existingTask;
    if (!task) return;
    const payload = {
      task_snapshot: task.task_snapshot,
      last_execution_id: task.last_execution_id,
      work_started_at: times.start.toISOString(),
      service_minutes: times.override,
      estimated_duration_min: task.estimated_duration_min ?? null,
      notes: el('pilotExistingNotes').value
    };
    const key = existingKey('close-request', task.id);
    let saved;
    try {
      saved = JSON.parse(sessionStorage.getItem(key) || 'null');
    } catch {}
    if (!saved || JSON.stringify(saved.payload) !== JSON.stringify(payload)) saved = {
      request_id: crypto.randomUUID(),
      payload
    };
    sessionStorage.setItem(key, JSON.stringify(saved));
    return existingAction(async () => {
      await api('/mobile-pilot-api/existing-tasks/' + task.id + '/complete', {
        method: 'POST',
        body: JSON.stringify({
          request_id: saved.request_id,
          ...payload
        })
      });
      sessionStorage.removeItem(key);
      sessionStorage.removeItem(existingKey('close-draft', task.id));
      if (task.work_id) {
        sessionStorage.removeItem(existingKey('times', task.work_id));
        sessionStorage.removeItem(existingKey('notes', task.work_id));
      }
      await loadExistingQueue(existingBucket, existingAsset);
      status('Task completed. CMMS and History updated.');
    });
  };
  el('pilotExistingDismiss').onclick = () => existingAction(async () => {
    const task = existingTask;
    await api('/mobile-pilot-api/existing-work/' + task.work_id + '/dismiss', {
      method: 'POST'
    });
    await openExistingTask(task.id);
  });
  async function existingAttachments(id) {
    const list = el('pilotExistingAttachments');
    list.replaceChildren();
    try {
      const [generic, preventive] = await Promise.all([api('/attachments/task/' + id), api(
        '/preventive-attachments/task/' + id)]);
      const files = [...(Array.isArray(generic) ? generic : generic.attachments || []).map(file => ({
        ...file,
        source: 'generic'
      })), ...(preventive.attachments || []).map(file => ({
        ...file,
        source: 'preventive'
      }))];
      if (existingTask?.id !== id) return;
      if (!files.length) {
        list.textContent = 'No attachments.';
        return;
      }
      for (const file of files) {
        const opened = await api((file.source === 'generic' ? '/attachments/' :
          '/preventive-attachments/') + file.id + '/open');
        if (existingTask?.id !== id) return;
        const link = document.createElement('a');
        link.href = opened.url;
        link.target = '_blank';
        link.rel = 'noopener';
        const name = file.file_name || file.fileName || file.original_name || 'Attachment';
        if (String(file.mime_type || file.mimeType || '').startsWith('image/')) {
          const image = document.createElement('img');
          image.src = opened.url;
          image.alt = name;
          link.append(image);
        } else link.textContent = name;
        const box = document.createElement('div');
        box.className = 'photo';
        box.append(link);
        list.append(box);
      }
    } catch (error) {
      if (existingTask?.id === id) list.textContent = 'Attachments unavailable: ' + error.message;
    }
  }
  el('pilotExistingUpload').onclick = () => existingAction(async () => {
    const id = existingTask?.id,
      files = Array.from(el('pilotExistingFiles').files || []);
    if (!id || !files.length) throw Error('Choose a photo first.');
    if (files.length > 5 || files.reduce((n, file) => n + file.size, 0) > 8 * 1024 * 1024 || files
      .some(file => !['image/jpeg', 'image/png', 'image/webp'].includes(file.type))) throw Error(
      'Up to 5 photos, 8 MB total. JPG, PNG or WebP.');
    const body = new FormData();
    for (const file of files) body.append('files', file);
    await api('/mobile-pilot-api/existing-tasks/' + id + '/photos', {
      method: 'POST',
      body
    });
    el('pilotExistingFiles').value = '';
    await existingAttachments(id);
  });

  // Keep activation credentials out of URL requests, history and persistent browser storage.
  let inviteQrExpiryTimer = null;

  // Remove the previous activation QR code.
  function clearMobileInviteQR() {
    if (inviteQrExpiryTimer !== null) clearTimeout(inviteQrExpiryTimer);
    inviteQrExpiryTimer = null;
    el('pilotInviteQR').replaceChildren();
    el('pilotInviteQR').hidden = true;
    el('pilotInviteCopy').disabled = false;
  }

  function renderMobileInviteQR(link, expiresAt) {
    clearMobileInviteQR();
    const box = el('pilotInviteQR'),
      expires = new Date(expiresAt).getTime();
    if (!Number.isFinite(expires) || expires <= Date.now()) return;
    try {
      if (typeof QRCode !== 'function') throw Error('QR unavailable');
      new QRCode(box, {
        text: link,
        width: 224,
        height: 224,
        colorDark: '#000000',
        colorLight: '#ffffff',
        correctLevel: QRCode.CorrectLevel.M
      });
      // QRCode.js otherwise adds the secret URL as a hover title.
      box.removeAttribute('title');
      box.hidden = false;
      inviteQrExpiryTimer = setTimeout(() => {
        box.replaceChildren();
        box.textContent = 'Expired — create a new activation link.';
        el('pilotInviteCopy').disabled = true;
        inviteQrExpiryTimer = null;
      }, Math.min(expires - Date.now(), 2147483647));
    } catch (error) {
      box.replaceChildren();
      box.hidden = true;
    }
  }

  function clearMobileAccessUI() {
    clearMobileInviteQR();
    el('pilotInviteLink').value = '';
    el('pilotInviteResult').hidden = true;
    el('pilotInviteExpiry').textContent = '';
    el('pilotDevices').replaceChildren();
  }
  const activationParams = new URLSearchParams(location.hash.slice(1));
  let activationToken = activationParams.get('activate') || '';
  if (activationToken) {
    history.replaceState(null, '', location.pathname + location.search);
    show('pilotActivation');
  }
  el('pilotActivationForm').onsubmit = async event => {
    event.preventDefault();
    if (busy || !activationToken) return;
    busy = true;
    const submit = event.submitter;
    submit.disabled = true;
    status('Activating…');
    try {
      await api('/mobile-pilot-api/activate', {
        method: 'POST',
        body: JSON.stringify({
          activation_token: activationToken,
          device_name: el('pilotDeviceName').value.trim() || 'Mobile browser'
        })
      });
      activationToken = '';
      token = '';
      for (const key of Object.keys(sessionStorage))
        if (key.startsWith('astirMobilePilot')) sessionStorage.removeItem(key);
      draftRequest = null;
      selected = null;
      items = [];
      clearFiles();
      await bootstrap();
      status('This device is activated for 30 days.');
    } catch (error) {
      status(activationToken ? error.message : 'Device activated. Refresh the page to continue.');
      show(activationToken ? 'pilotActivation' : 'pilotLogin');
    } finally {
      busy = false;
      submit.disabled = false;
    }
  };
  el('pilotActivationCancel').onclick = () => {
    activationToken = '';
    bootstrap().catch(error => {
      status(error.message);
      show('pilotLogin');
    });
  };

  // Refresh mobile access information for the administrator.
  async function refreshMobileAccess() {
    const data = await api('/mobile-pilot-api/access');
    const selectedUser = el('pilotInviteUser').value;
    el('pilotInviteUser').replaceChildren(new Option('Select user…', ''));
    for (const user of data.users.filter(user => user.enabled)) el('pilotInviteUser').add(new Option(user
      .name + ' · ' + user.role, user.id));
    el('pilotInviteUser').value = selectedUser;
    const list = el('pilotDevices');
    list.replaceChildren();
    if (!data.devices.length) list.textContent = 'No active devices.';
    for (const device of data.devices) {
      const card = document.createElement('article');
      card.className = 'item';
      const heading = document.createElement('h3');
      heading.textContent = device.name;
      const meta = document.createElement('p');
      meta.textContent = device.device_name + ' · Expires ' + date(device.expires_at);
      const revoke = button('Revoke device', async () => {
        if (!confirm('Revoke ' + device.device_name + ' for ' + device.name + '?')) return;
        revoke.disabled = true;
        try {
          await api('/mobile-pilot-api/access/devices/' + encodeURIComponent(device.device_id), {
            method: 'DELETE'
          });
          await refreshMobileAccess();
          status('Device access revoked.');
        } catch (error) {
          status(error.message);
        } finally {
          revoke.disabled = false;
        }
      });
      card.append(heading, meta, revoke);
      list.appendChild(card);
    }
  }
  el('pilotManageAccess').onclick = async () => {
    if (busy) return;
    show('pilotAccess');
    try {
      await refreshMobileAccess();
      status('');
    } catch (error) {
      status(error.message);
    }
  };
  el('pilotAccessBack').onclick = () => {
    clearMobileInviteQR();
    el('pilotInviteLink').value = '';
    el('pilotInviteResult').hidden = true;
    show('pilotHome');
    status('');
  };
  el('pilotDevicesRefresh').onclick = () => refreshMobileAccess().catch(error => status(error.message));
  el('pilotInviteForm').onsubmit = async event => {
    event.preventDefault();
    if (busy) return;
    busy = true;
    event.submitter.disabled = true;
    clearMobileInviteQR();
    el('pilotInviteResult').hidden = true;
    el('pilotInviteLink').value = '';
    try {
      const data = await api('/mobile-pilot-api/access/invitations', {
        method: 'POST',
        body: JSON.stringify({
          technician_id: Number(el('pilotInviteUser').value)
        })
      });
      el('pilotInviteLink').value = location.origin + '/mobile-pilot.html#activate=' +
        encodeURIComponent(data.activation_token);
      el('pilotInviteExpiry').textContent = 'For ' + el('pilotInviteUser').selectedOptions[0]
        .textContent + ' · Expires ' + date(data.expires_at);
      el('pilotInviteResult').hidden = false;
      renderMobileInviteQR(el('pilotInviteLink').value, data.expires_at);
      status('Personal activation created. Scan the QR or copy the link. It can be used once.');
    } catch (error) {
      status(error.message);
    } finally {
      busy = false;
      event.submitter.disabled = false;
    }
  };
  el('pilotInviteCopy').onclick = async () => {
    try {
      await navigator.clipboard.writeText(el('pilotInviteLink').value);
      status('Link copied.');
    } catch {
      el('pilotInviteLink').focus();
      el('pilotInviteLink').select();
      status('Select and copy the link.');
    }
  };
  if (!activationToken) bootstrap().catch(error => {
    status(error.message);
    show('pilotLogin');
  });

})();
