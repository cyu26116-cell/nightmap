function NightmapReports(map) {
  const byId = id => document.getElementById(id);
  const config = window.nightmapReportsConfig;
  const shared = Boolean(config.url.trim() && config.key.trim());
  const demo = !shared && new URLSearchParams(location.search).get('reports-demo') === '1';
  const endpoint = shared ? config.url.replace(/\/$/, '') + '/rest/v1/nightmap_reports' : '';
  const headers = { apikey: config.key };
  const feedback = byId('report-feedback');
  const add = byId('report-add');
  const cancelLocation = byId('report-cancel-location');
  const dialog = byId('report-dialog');
  const form = byId('report-form');
  const message = byId('report-form-message');
  const note = byId('report-note');
  const kind = byId('report-kind');
  const showHidden = byId('report-show-hidden');
  const surveyCards = new Map();
  const layer = L.layerGroup().addTo(map);
  let picking = false;
  let selection;
  let sending = false;
  let refreshVersion = 0;
  const demoRows = [];
  let visibleRows = [];
  const prompt = demo ? '체험 모드 · 이 페이지에서만 표시되며 새로고침하면 초기화돼요.'
    : shared ? '누구나 보행 불편을 추가하거나 수정할 수 있어요.'
    : '공유 제보 서비스 연결 준비 중이에요.';
  feedback.textContent = prompt;
  add.disabled = !(shared || demo);
  byId('report-hidden-control').hidden = !(shared || demo);
  showHidden.onchange = () => draw(visibleRows);

  function setPicking(value) {
    picking = value;
    cancelLocation.hidden = !value;
    add.disabled = value;
    map.getContainer().classList.toggle('report-picking', value);
    feedback.textContent = value ? '문제가 있는 지점을 지도에서 눌러주세요.' : prompt;
  }

  function open(title, target, position, description = "") {
    selection = { target, position, description };
    form.reset();
    note.value = description;
    note.required = Boolean(target) && kind.value === 'correction';
    message.textContent = '';
    byId('report-title').textContent = title;
    byId('report-category-label').hidden = Boolean(target);
    byId('report-kind-label').hidden = !target;
    dialog.showModal();
  }

  add.onclick = () => {
    map.closePopup();
    setPicking(true);
  };
  cancelLocation.onclick = () => setPicking(false);
  map.on('click', event => {
    if (!picking) return;
    setPicking(false);
    open('보행 불편 제보', null, event.latlng);
  });
  byId('report-close').onclick = () => dialog.close();
  dialog.addEventListener('cancel', event => {
    if (sending) event.preventDefault();
  });
  kind.onchange = () => { note.required = kind.value === 'correction'; };

  function append(parent, tag, content) {
    const element = document.createElement(tag);
    element.textContent = content;
    parent.append(element);
    return element;
  }

  function isHidden(update) {
    return update?.kind === 'resolved' || update?.kind === 'hidden';
  }

  function renderCard(card, target, title, original, update, correction) {
    card.replaceChildren();
    if (original) append(card, 'strong', title);
    const statuses = {resolved: '해결됨 · 숨김', hidden: '숨김', active: '아직 불편해요'};
    append(card, 'p', statuses[update?.kind] || (original ? '현장 제보' : '기존 현장 관찰'));
    const checked = [update?.created_at, correction?.created_at, original?.created_at].filter(Boolean).sort().at(-1);
    if (checked) append(card, 'p', '마지막 업데이트 · ' + new Date(checked).toLocaleDateString('ko-KR'));
    const description = correction?.note ?? original?.note ?? '';
    if (description) append(card, 'p', description);
    if (update?.note) append(card, 'p', '상태 변경 · ' + update.note);
    for (const photo of [correction?.photo ?? original?.photo, update?.photo]) {
      if (photo && /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(photo)) {
        const image = append(card, 'img', '');
        image.src = photo;
        image.alt = '현장 제보 사진';
      }
    }
    if (shared || demo) {
      const button = append(card, 'button', '수정·상태 변경');
      button.className = 'report-button';
      button.type = 'button';
      button.onclick = () => {
        if (picking) setPicking(false);
        open(title + ' · 수정·상태 변경', target, null, description);
        if (isHidden(update)) {
          kind.value = 'active';
          note.required = false;
        }
      };
    }
  }

  function attach(popup, target, title, marker, group) {
    const card = append(popup, 'div', '');
    card.className = 'report-section';
    surveyCards.set(target, { card, title, marker, group });
    renderCard(card, target, title);
  }

  async function load(refreshAfterSave) {
    if (!shared) return demoRows;
    const indexResponse = await fetch(endpoint + '?select=id&limit=1', {
      headers: { ...headers, Prefer: 'count=exact' }, cache: 'no-store'
    });
    if (!indexResponse.ok) throw new Error('Read failed');
    const count = Number(indexResponse.headers.get('content-range')?.split('/').at(-1) ?? NaN);
    if (count === visibleRows.length && !refreshAfterSave) return null;

    const rows = [];
    let lastId = 0;
    while (true) {
      const response = await fetch(endpoint + '?select=id,created_at,kind,target,category,lat,lon,note,photo'
        + '&order=id.asc&limit=50&id=gt.' + lastId, { headers, cache: 'no-store' });
      if (!response.ok) throw new Error('Read failed');
      const page = await response.json();
      rows.push(...page);
      if (!page.length) return rows;
      lastId = page.at(-1).id;
    }
  }

  function draw(rows) {
    const updates = new Map();
    const corrections = new Map();
    for (const row of rows) {
      if (row.kind === 'correction') corrections.set(row.target, row);
      else if (row.kind !== 'new') updates.set(row.target, row);
    }
    for (const [target, { card, title, marker, group }] of surveyCards) {
      const update = updates.get(target);
      renderCard(card, target, title, null, update, corrections.get(target));
      if (isHidden(update) && !showHidden.checked) group.removeLayer(marker);
      else if (!group.hasLayer(marker)) group.addLayer(marker);
    }
    layer.clearLayers();
    for (const row of rows.filter(row => row.kind === 'new')) {
      const target = 'report:' + row.id;
      const update = updates.get(target);
      if (isHidden(update) && !showHidden.checked) continue;
      const card = document.createElement('div');
      renderCard(card, target, row.category, row, update, corrections.get(target));
      const marker = L.circleMarker([row.lat, row.lon], {
        radius: 8, color: '#fff', weight: 2, fillOpacity: 1,
        fillColor: isHidden(update) ? '#637286' : '#be5909'
      }).addTo(layer).bindPopup(card, { maxHeight: 360 });
      marker.on('click', () => {
        if (!picking) return;
        marker.closePopup();
        setPicking(false);
        open('보행 불편 제보', null, marker.getLatLng());
      });
    }
  }

  async function refresh(refreshAfterSave = false) {
    const version = ++refreshVersion;
    try {
      const rows = await load(refreshAfterSave);
      if (version !== refreshVersion || rows === null) return;
      if (shared && rows.length === visibleRows.length &&
          rows.every((row, i) => row.id === visibleRows[i].id)) return;
      visibleRows = rows;
      draw(visibleRows);
    } catch {
      if (version === refreshVersion) feedback.textContent = '제보를 불러오지 못했어요. 잠시 후 다시 연결합니다.';
    }
  }

  async function getPhoto() {
    const file = byId('report-photo').files[0];
    if (!file) return null;
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || file.size > 12000000) {
      throw new Error('12MB 이하의 JPG, PNG 또는 WebP 사진을 선택해주세요.');
    }
    const bitmap = await createImageBitmap(file).catch(() => {
      throw new Error('사진을 열 수 없어요. 다른 사진을 선택해주세요.');
    });
    try {
      const scale = Math.min(1, 960 / Math.max(bitmap.width, bitmap.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      const data = canvas.toDataURL('image/jpeg', .72);
      if (data.length > 420000) throw new Error('더 작은 사진을 선택해주세요.');
      return data;
    } finally {
      bitmap.close();
    }
  }

  form.onsubmit = async event => {
    event.preventDefault();
    if (sending) return;
    const { target, position } = selection;
    const description = note.value.trim();
    const selectedKind = target ? kind.value : 'new';
    if (target && kind.value === 'correction' && !description) {
      message.textContent = '어떤 정보가 달라졌는지 적어주세요.';
      note.focus();
      return;
    }
    sending = true;
    const controls = form.querySelectorAll('button, select, textarea, input');
    controls.forEach(control => { control.disabled = true; });
    message.textContent = '보내는 중이에요.';
    try {
      const row = {
        target, kind: selectedKind,
        category: target ? null : byId('report-category').value,
        lat: position?.lat ?? null, lon: position?.lng ?? null,
        note: target && selectedKind !== 'correction' && description === selection.description
          ? '' : description,
        photo: await getPhoto()
      };
      if (demo) {
        demoRows.push({ ...row, id: demoRows.length + 1, created_at: new Date().toISOString() });
      } else {
        const response = await fetch(endpoint, {
          method: 'POST', headers: { ...headers, 'Content-Type': 'application/json', Prefer: 'return=minimal' },
          body: JSON.stringify(row)
        }).catch(() => null);
        if (!response?.ok) throw new Error('제보를 보내지 못했어요. 잠시 후 다시 시도해주세요.');
      }
      dialog.close();
      feedback.textContent = demo ? '체험 변경사항을 저장했어요.' : '지도에 변경사항을 저장했어요.';
      await refresh(true);
    } catch (error) {
      message.textContent = error.message;
    } finally {
      sending = false;
      controls.forEach(control => { control.disabled = false; });
    }
  };

  if (shared) {
    void refresh();
    setInterval(() => { if (!document.hidden) void refresh(); }, 10000);
  }
  return { attach };
}
