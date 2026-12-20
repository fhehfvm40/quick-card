import {
  getAllCards,
  saveCard,
  deleteCard,
  getTags,
  saveTags,
  importCardsBulk
} from './db.js';
import { recognizeBusinessCard } from './ocr.js';

const state = {
  cards: [],
  tags: [],
  activeFilter: 'ALL',
  searchQuery: '',
  currentImage: '',
  selectedFormTags: new Set(),
  viewingCardId: null,
  cameraStream: null
};

const el = {
  cardCount: document.getElementById('cardCount'),
  searchInput: document.getElementById('searchInput'),
  btnClearSearch: document.getElementById('btnClearSearch'),
  tagFilterList: document.getElementById('tagFilterList'),
  cardGrid: document.getElementById('cardGrid'),
  emptyState: document.getElementById('emptyState'),
  btnOpenAdd: document.getElementById('btnOpenAdd'),
  btnEmptyAdd: document.getElementById('btnEmptyAdd'),
  fabScan: document.getElementById('fabScan'),
  btnManageTags: document.getElementById('btnManageTags'),
  btnDataMenu: document.getElementById('btnDataMenu'),

  // 에디터 모달
  editorModal: document.getElementById('editorModal'),
  editorTitle: document.getElementById('editorTitle'),
  cameraBox: document.getElementById('cameraBox'),
  cameraVideo: document.getElementById('cameraVideo'),
  btnStartCamera: document.getElementById('btnStartCamera'),
  btnCapturePhoto: document.getElementById('btnCapturePhoto'),
  btnStopCamera: document.getElementById('btnStopCamera'),
  previewBox: document.getElementById('previewBox'),
  cardImagePreview: document.getElementById('cardImagePreview'),
  btnRemoveImage: document.getElementById('btnRemoveImage'),
  btnRotateLeft: document.getElementById('btnRotateLeft'),
  btnRotateRight: document.getElementById('btnRotateRight'),
  fileInput: document.getElementById('fileInput'),
  btnRunOcrAgain: document.getElementById('btnRunOcrAgain'),
  ocrStatus: document.getElementById('ocrStatus'),
  ocrStatusText: document.getElementById('ocrStatusText'),
  ocrResultBox: document.getElementById('ocrResultBox'),
  ocrSummaryText: document.getElementById('ocrSummaryText'),
  ocrLineList: document.getElementById('ocrLineList'),
  btnCopyOcrToMemo: document.getElementById('btnCopyOcrToMemo'),

  cardForm: document.getElementById('cardForm'),
  fieldId: document.getElementById('fieldId'),
  fieldName: document.getElementById('fieldName'),
  fieldRole: document.getElementById('fieldRole'),
  fieldCompany: document.getElementById('fieldCompany'),
  fieldMobile: document.getElementById('fieldMobile'),
  fieldPhone: document.getElementById('fieldPhone'),
  fieldEmail: document.getElementById('fieldEmail'),
  fieldWebsite: document.getElementById('fieldWebsite'),
  fieldAddress: document.getElementById('fieldAddress'),
  fieldMemo: document.getElementById('fieldMemo'),
  formTagPicker: document.getElementById('formTagPicker'),
  rawOcrDetails: document.getElementById('rawOcrDetails'),
  rawOcrText: document.getElementById('rawOcrText'),

  // 상세 모달
  detailModal: document.getElementById('detailModal'),
  detailName: document.getElementById('detailName'),
  detailBody: document.getElementById('detailBody'),
  btnDetailFav: document.getElementById('btnDetailFav'),
  btnDetailDelete: document.getElementById('btnDetailDelete'),
  btnDetailVcf: document.getElementById('btnDetailVcf'),
  btnDetailEdit: document.getElementById('btnDetailEdit'),

  // 태그 모달
  tagModal: document.getElementById('tagModal'),
  newTagInput: document.getElementById('newTagInput'),
  btnAddTag: document.getElementById('btnAddTag'),
  tagManageList: document.getElementById('tagManageList'),

  // 백업/복원 모달
  dataModal: document.getElementById('dataModal'),
  btnExportJson: document.getElementById('btnExportJson'),
  importJsonInput: document.getElementById('importJsonInput'),

  toast: document.getElementById('toast')
};

// 서비스 워커 등록 (PWA)
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  });
}

async function init() {
  state.tags = await getTags();
  state.cards = await getAllCards();
  bindEvents();
  renderAll();
}

function bindEvents() {
  el.btnOpenAdd.addEventListener('click', () => openEditor());
  el.btnEmptyAdd.addEventListener('click', () => openEditor());
  el.fabScan.addEventListener('click', () => openEditor());

  // 검색
  el.searchInput.addEventListener('input', (e) => {
    state.searchQuery = e.target.value.trim();
    el.btnClearSearch.classList.toggle('hidden', !state.searchQuery);
    renderCardList();
  });

  el.btnClearSearch.addEventListener('click', () => {
    el.searchInput.value = '';
    state.searchQuery = '';
    el.btnClearSearch.classList.add('hidden');
    renderCardList();
  });

  // 모달 닫기 공통
  document.querySelectorAll('[data-close]').forEach((btn) => {
    btn.addEventListener('click', () => {
      closeModal(btn.getAttribute('data-close'));
    });
  });

  // 카메라 & 이미지 업로드
  el.btnStartCamera.addEventListener('click', startCamera);
  el.btnStopCamera.addEventListener('click', stopCamera);
  el.btnCapturePhoto.addEventListener('click', captureFromCamera);
  el.fileInput.addEventListener('change', handleFileSelect);
  el.btnRemoveImage.addEventListener('click', clearCurrentImage);
  el.btnRotateLeft.addEventListener('click', () => rotateCurrentImage(-90, true));
  el.btnRotateRight.addEventListener('click', () => rotateCurrentImage(90, true));
  el.btnRunOcrAgain.addEventListener('click', () => {
    if (state.currentImage) runOcrOnImage(state.currentImage);
  });
  el.btnCopyOcrToMemo.addEventListener('click', () => {
    const raw = el.rawOcrText.textContent.trim();
    if (!raw) return;
    el.fieldMemo.value = el.fieldMemo.value ? `${el.fieldMemo.value}\n${raw}` : raw;
    showToast('인식된 전체 글자를 메모에 넣었습니다.');
  });

  // 마지막으로 선택한 입력 칸 기억 (원클릭 채우기용)
  const fillableFields = [
    el.fieldName,
    el.fieldRole,
    el.fieldCompany,
    el.fieldMobile,
    el.fieldPhone,
    el.fieldEmail,
    el.fieldWebsite,
    el.fieldAddress,
    el.fieldMemo
  ];
  fillableFields.forEach((input) => {
    input.addEventListener('focus', () => {
      state.lastFocusedField = input;
    });
  });

  // 명함 저장
  el.cardForm.addEventListener('submit', handleSaveCard);

  // 상세 모달 액션
  el.btnDetailFav.addEventListener('click', toggleDetailFavorite);
  el.btnDetailDelete.addEventListener('click', handleDeleteCurrent);
  el.btnDetailEdit.addEventListener('click', () => {
    const card = state.cards.find((c) => c.id === state.viewingCardId);
    if (!card) return;
    closeModal('detailModal');
    openEditor(card);
  });
  el.btnDetailVcf.addEventListener('click', downloadCurrentVcf);

  // 태그 관리
  el.btnManageTags.addEventListener('click', () => {
    renderTagManageList();
    openModal('tagModal');
  });
  el.btnAddTag.addEventListener('click', handleAddTag);
  el.newTagInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      handleAddTag();
    }
  });

  // 백업/복원
  el.btnDataMenu.addEventListener('click', () => openModal('dataModal'));
  el.btnExportJson.addEventListener('click', exportCardsJson);
  el.importJsonInput.addEventListener('change', importCardsJson);
}

function renderAll() {
  el.cardCount.textContent = state.cards.length;
  renderTagFilters();
  renderCardList();
}

function renderTagFilters() {
  const filters = [
    { id: 'ALL', label: `전체 (${state.cards.length})` },
    { id: 'FAV', label: '★ 즐겨찾기' },
    ...state.tags.map((t) => ({ id: t, label: `#${t}` }))
  ];

  el.tagFilterList.innerHTML = '';
  for (const f of filters) {
    const btn = document.createElement('button');
    btn.className = `chip ${state.activeFilter === f.id ? 'active' : ''}`;
    btn.textContent = f.label;
    btn.addEventListener('click', () => {
      state.activeFilter = f.id;
      renderTagFilters();
      renderCardList();
    });
    el.tagFilterList.appendChild(btn);
  }
}

function getFilteredCards() {
  const q = state.searchQuery.toLowerCase();
  return state.cards.filter((card) => {
    if (state.activeFilter === 'FAV' && !card.favorite) return false;
    if (
      state.activeFilter !== 'ALL' &&
      state.activeFilter !== 'FAV' &&
      !(card.tags || []).includes(state.activeFilter)
    ) {
      return false;
    }

    if (!q) return true;
    const haystack = [
      card.name,
      card.company,
      card.role,
      card.mobile,
      card.phone,
      card.email,
      card.address,
      card.memo,
      ...(card.tags || [])
    ]
      .filter(Boolean)
      .join(' ')
      .toLowerCase();

    return haystack.includes(q);
  });
}

function renderCardList() {
  const filtered = getFilteredCards();
  el.cardGrid.innerHTML = '';

  if (state.cards.length === 0) {
    el.emptyState.classList.remove('hidden');
    return;
  }
  el.emptyState.classList.add('hidden');

  if (filtered.length === 0) {
    el.cardGrid.innerHTML = `
      <div class="empty-state" style="grid-column: 1 / -1;">
        <div class="empty-icon">🔍</div>
        <h2>조건에 맞는 명함이 없습니다</h2>
        <p>검색어를 지우거나 다른 태그를 선택해 보세요.</p>
      </div>
    `;
    return;
  }

  for (const card of filtered) {
    const item = document.createElement('article');
    item.className = 'biz-card';
    item.addEventListener('click', () => openDetail(card.id));

    const thumbHtml = card.image
      ? `<img class="biz-card-thumb" src="${card.image}" alt="명함 썸네일">`
      : '';

    const tagsHtml = (card.tags || [])
      .map((t) => `<span class="tag-badge">#${escapeHtml(t)}</span>`)
      .join('');

    const telTarget = card.mobile || card.phone;
    const callHtml = telTarget
      ? `<a class="quick-call-btn" href="tel:${escapeHtml(telTarget)}" onclick="event.stopPropagation()">전화하기</a>`
      : '';

    item.innerHTML = `
      <div class="biz-card-top">
        <div class="biz-card-info">
          <div class="biz-card-name-row">
            <h3 class="biz-card-name">${escapeHtml(card.name)}</h3>
            <button type="button" class="fav-star ${card.favorite ? 'active' : ''}" aria-label="즐겨찾기">
              ${card.favorite ? '★' : '☆'}
            </button>
          </div>
          ${card.role ? `<p class="biz-card-role">${escapeHtml(card.role)}</p>` : ''}
          ${card.company ? `<p class="biz-card-company">${escapeHtml(card.company)}</p>` : ''}
        </div>
        ${thumbHtml}
      </div>
      <div class="biz-card-contacts">
        ${card.mobile ? `<span>📱 ${escapeHtml(card.mobile)}</span>` : ''}
        ${!card.mobile && card.phone ? `<span>☎️ ${escapeHtml(card.phone)}</span>` : ''}
        ${card.email ? `<span>✉️ ${escapeHtml(card.email)}</span>` : ''}
      </div>
      <div class="biz-card-footer">
        <div class="card-tags">${tagsHtml}</div>
        ${callHtml}
      </div>
    `;

    const starBtn = item.querySelector('.fav-star');
    starBtn.addEventListener('click', async (e) => {
      e.stopPropagation();
      await toggleFavorite(card.id);
    });

    el.cardGrid.appendChild(item);
  }
}

async function toggleFavorite(id) {
  const card = state.cards.find((c) => c.id === id);
  if (!card) return;
  card.favorite = !card.favorite;
  await saveCard(card);
  state.cards = await getAllCards();
  renderAll();
}

function openEditor(card = null) {
  stopCamera();
  el.cardForm.reset();
  el.rawOcrDetails.classList.add('hidden');
  el.rawOcrText.textContent = '';
  el.ocrStatus.classList.add('hidden');
  el.ocrResultBox.classList.add('hidden');
  el.ocrLineList.innerHTML = '';
  state.lastFocusedField = el.fieldName;

  if (card) {
    el.editorTitle.textContent = '명함 수정';
    el.fieldId.value = card.id;
    el.fieldName.value = card.name || '';
    el.fieldRole.value = card.role || '';
    el.fieldCompany.value = card.company || '';
    el.fieldMobile.value = card.mobile || '';
    el.fieldPhone.value = card.phone || '';
    el.fieldEmail.value = card.email || '';
    el.fieldWebsite.value = card.website || '';
    el.fieldAddress.value = card.address || '';
    el.fieldMemo.value = card.memo || '';
    state.selectedFormTags = new Set(card.tags || []);
    setPreviewImage(card.image || '');
  } else {
    el.editorTitle.textContent = '새 명함 스캔 · 등록';
    el.fieldId.value = '';
    state.selectedFormTags = new Set();
    setPreviewImage('');
  }

  renderFormTagPicker();
  openModal('editorModal');
}

function renderFormTagPicker() {
  el.formTagPicker.innerHTML = '';
  for (const tag of state.tags) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `tag-pick-btn ${state.selectedFormTags.has(tag) ? 'selected' : ''}`;
    btn.textContent = `#${tag}`;
    btn.addEventListener('click', () => {
      if (state.selectedFormTags.has(tag)) {
        state.selectedFormTags.delete(tag);
      } else {
        state.selectedFormTags.add(tag);
      }
      renderFormTagPicker();
    });
    el.formTagPicker.appendChild(btn);
  }
}

async function startCamera() {
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    showToast('이 브라우저에서는 실시간 카메라를 지원하지 않아 사진 선택을 이용해 주세요.');
    return;
  }
  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: 'environment' }, width: { ideal: 1600 } },
      audio: false
    });
    state.cameraStream = stream;
    el.cameraVideo.srcObject = stream;
    el.cameraBox.classList.remove('hidden');
  } catch (err) {
    showToast('카메라 권한이 필요하거나 연결된 카메라가 없습니다.');
  }
}

function stopCamera() {
  if (state.cameraStream) {
    state.cameraStream.getTracks().forEach((track) => track.stop());
    state.cameraStream = null;
  }
  el.cameraVideo.srcObject = null;
  el.cameraBox.classList.add('hidden');
}

async function captureFromCamera() {
  const video = el.cameraVideo;
  if (!video.videoWidth) return;

  const canvas = document.createElement('canvas');
  const maxWidth = 1400;
  const scale = Math.min(1, maxWidth / video.videoWidth);
  canvas.width = Math.round(video.videoWidth * scale);
  canvas.height = Math.round(video.videoHeight * scale);
  const ctx = canvas.getContext('2d');
  ctx.drawImage(video, 0, 0, canvas.width, canvas.height);

  const dataUrl = canvas.toDataURL('image/jpeg', 0.86);
  stopCamera();
  setPreviewImage(dataUrl);
  await runOcrOnImage(dataUrl);
}

async function handleFileSelect(e) {
  const file = e.target.files && e.target.files[0];
  e.target.value = '';
  if (!file) return;

  try {
    const resizedDataUrl = await resizeImageFile(file, 1600);
    setPreviewImage(resizedDataUrl);
    await runOcrOnImage(resizedDataUrl);
  } catch {
    showToast('이미지를 불러오는 데 실패했습니다.');
  }
}

function resizeImageFile(file, maxWidth) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const scale = Math.min(1, maxWidth / img.width);
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(img.width * scale);
        canvas.height = Math.round(img.height * scale);
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        resolve(canvas.toDataURL('image/jpeg', 0.85));
      };
      img.onerror = reject;
      img.src = reader.result;
    };
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

function setPreviewImage(dataUrl) {
  state.currentImage = dataUrl;
  if (dataUrl) {
    el.cardImagePreview.src = dataUrl;
    el.previewBox.classList.remove('hidden');
    el.btnRunOcrAgain.classList.remove('hidden');
  } else {
    el.cardImagePreview.removeAttribute('src');
    el.previewBox.classList.add('hidden');
    el.btnRunOcrAgain.classList.add('hidden');
  }
}

function clearCurrentImage() {
  setPreviewImage('');
}

function rotateDataUrl(dataUrl, degrees) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const isRightAngle = Math.abs(degrees) % 180 === 90;
      const cw = isRightAngle ? img.height : img.width;
      const ch = isRightAngle ? img.width : img.height;

      const canvas = document.createElement('canvas');
      canvas.width = cw;
      canvas.height = ch;
      const ctx = canvas.getContext('2d');
      ctx.translate(cw / 2, ch / 2);
      ctx.rotate((degrees * Math.PI) / 180);
      ctx.drawImage(img, -img.width / 2, -img.height / 2);
      resolve(canvas.toDataURL('image/jpeg', 0.88));
    };
    img.onerror = reject;
    img.src = dataUrl;
  });
}

async function rotateCurrentImage(degrees, reRunOcr = false) {
  if (!state.currentImage) return;
  try {
    const rotated = await rotateDataUrl(state.currentImage, degrees);
    setPreviewImage(rotated);
    if (reRunOcr) {
      await runOcrOnImage(rotated);
    }
  } catch {
    showToast('사진을 회전하는 중 오류가 발생했습니다.');
  }
}

async function runOcrOnImage(dataUrl) {
  el.ocrStatus.classList.remove('hidden');
  el.ocrResultBox.classList.add('hidden');
  el.ocrStatusText.textContent = '명함 글자를 읽고 있습니다...';

  try {
    const { rawText, parsed, bestRotation } = await recognizeBusinessCard(dataUrl, (pct, msg) => {
      el.ocrStatusText.textContent = msg || `명함 글자를 읽고 있습니다... (${pct}%)`;
    });

    // 자동으로 가로 방향을 찾았으면 미리보기 이미지도 그 방향으로 맞춰줌
    if (bestRotation && bestRotation !== 0) {
      const rotated = await rotateDataUrl(dataUrl, bestRotation);
      setPreviewImage(rotated);
    }

    const isNewCard = !el.fieldId.value;
    const fieldMap = [
      ['name', el.fieldName, '이름'],
      ['role', el.fieldRole, '직책'],
      ['company', el.fieldCompany, '회사'],
      ['mobile', el.fieldMobile, '휴대전화'],
      ['phone', el.fieldPhone, '일반전화'],
      ['email', el.fieldEmail, '이메일'],
      ['website', el.fieldWebsite, '웹사이트'],
      ['address', el.fieldAddress, '주소']
    ];

    const filledLabels = [];
    for (const [key, inputEl, label] of fieldMap) {
      if (parsed[key] && (isNewCard || !inputEl.value)) {
        inputEl.value = parsed[key];
        filledLabels.push(label);
      }
    }

    const lines = parsed.lines || [];
    if (rawText.trim()) {
      el.rawOcrText.textContent = rawText.trim();
      el.rawOcrDetails.classList.remove('hidden');
      renderOcrLineChips(lines, filledLabels);
      showToast(
        filledLabels.length > 0
          ? `${filledLabels.join(', ')} 항목을 자동으로 채웠습니다.`
          : '글자를 읽었습니다. 아래 줄을 눌러 원하는 칸에 채워보세요.'
      );
    } else {
      showToast('사진에서 글자를 찾지 못했습니다. 명함이 정면으로 선명하게 나온 사진을 선택해 주세요.');
    }
  } catch (err) {
    showToast(err.message || '글자 인식 중 오류가 발생했습니다. 직접 입력해 주세요.');
  } finally {
    el.ocrStatus.classList.add('hidden');
  }
}

function renderOcrLineChips(lines, filledLabels) {
  el.ocrSummaryText.textContent =
    filledLabels.length > 0
      ? `자동 입력 완료: ${filledLabels.join(' · ')}`
      : '인식된 글자 (칸을 선택한 뒤 누르면 입력됩니다)';

  el.ocrLineList.innerHTML = '';
  for (const line of lines) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'ocr-line-chip';
    btn.textContent = line;
    btn.addEventListener('click', () => {
      const target = state.lastFocusedField || el.fieldName;
      if (target === el.fieldMemo) {
        target.value = target.value ? `${target.value}\n${line}` : line;
      } else {
        target.value = line;
      }
      target.focus();
      const labelText = target.closest('.field')?.querySelector('span')?.textContent?.replace('*', '').trim() || '선택한 칸';
      showToast(`'${labelText}' 칸에 입력했습니다.`);
    });
    el.ocrLineList.appendChild(btn);
  }
  el.ocrResultBox.classList.toggle('hidden', lines.length === 0);
}

async function handleSaveCard(e) {
  e.preventDefault();
  const name = el.fieldName.value.trim();
  if (!name) {
    showToast('이름을 입력해 주세요.');
    el.fieldName.focus();
    return;
  }

  const existingId = el.fieldId.value;
  const existing = existingId ? state.cards.find((c) => c.id === existingId) : null;

  const cardData = {
    id: existingId || undefined,
    createdAt: existing ? existing.createdAt : undefined,
    favorite: existing ? Boolean(existing.favorite) : false,
    name,
    role: el.fieldRole.value.trim(),
    company: el.fieldCompany.value.trim(),
    mobile: el.fieldMobile.value.trim(),
    phone: el.fieldPhone.value.trim(),
    email: el.fieldEmail.value.trim(),
    website: el.fieldWebsite.value.trim(),
    address: el.fieldAddress.value.trim(),
    memo: el.fieldMemo.value.trim(),
    tags: [...state.selectedFormTags],
    image: state.currentImage || ''
  };

  await saveCard(cardData);
  state.cards = await getAllCards();
  closeModal('editorModal');
  renderAll();
  showToast(existingId ? '명함을 수정했습니다.' : '명함을 바로 저장했습니다!');
}

function openDetail(id) {
  const card = state.cards.find((c) => c.id === id);
  if (!card) return;
  state.viewingCardId = id;

  el.detailName.textContent = card.name;
  el.btnDetailFav.textContent = card.favorite ? '★' : '☆';
  el.btnDetailFav.style.color = card.favorite ? '#f59e0b' : '';

  const imgHtml = card.image
    ? `<img class="detail-image" src="${card.image}" alt="명함 원본 이미지">`
    : '';

  const actions = [];
  if (card.mobile) actions.push(`<a class="detail-action-pill" href="tel:${escapeHtml(card.mobile)}">📱 휴대폰 전화</a>`);
  if (card.mobile) actions.push(`<a class="detail-action-pill" href="sms:${escapeHtml(card.mobile)}">💬 이 사람에게 문자</a>`);
  if (card.phone) actions.push(`<a class="detail-action-pill" href="tel:${escapeHtml(card.phone)}">☎️ 일반 전화</a>`);
  if (card.email) actions.push(`<a class="detail-action-pill" href="mailto:${escapeHtml(card.email)}">✉️ 이메일</a>`);
  if (card.website) {
    const url = /^https?:\/\//i.test(card.website) ? card.website : `https://${card.website}`;
    actions.push(`<a class="detail-action-pill" href="${escapeHtml(url)}" target="_blank" rel="noopener">🌐 웹사이트</a>`);
  }

  const shareText = buildCardShareText(card);
  actions.push(`<a id="btnSmsCard" class="detail-action-pill" href="sms:?body=${encodeURIComponent(shareText)}">📩 명함 문자로 보내기</a>`);
  actions.push(`<button type="button" id="btnShareCard" class="detail-action-pill">📤 명함 공유/복사</button>`);

  const rows = [
    ['회사 / 소속', card.company],
    ['직책 / 부서', card.role],
    ['휴대전화', card.mobile],
    ['일반전화', card.phone],
    ['이메일', card.email],
    ['웹사이트', card.website],
    ['주소', card.address],
    ['태그', (card.tags || []).map((t) => `#${t}`).join(' ')],
    ['메모', card.memo]
  ]
    .filter(([, val]) => Boolean(val))
    .map(
      ([label, val]) => `
        <div class="detail-row">
          <span class="label">${escapeHtml(label)}</span>
          <span class="val">${escapeHtml(val)}</span>
        </div>
      `
    )
    .join('');

  el.detailBody.innerHTML = `
    ${imgHtml}
    <div class="detail-header-info">
      <h3>${escapeHtml(card.name)}</h3>
      <p>${[card.company, card.role].filter(Boolean).map(escapeHtml).join(' · ')}</p>
    </div>
    ${actions.length ? `<div class="detail-actions">${actions.join('')}</div>` : ''}
    <div class="detail-rows">${rows}</div>
  `;

  const btnSmsCard = document.getElementById('btnSmsCard');
  if (btnSmsCard) {
    btnSmsCard.addEventListener('click', () => {
      if (navigator.clipboard) {
        navigator.clipboard.writeText(shareText).catch(() => {});
      }
    });
  }

  const btnShareCard = document.getElementById('btnShareCard');
  if (btnShareCard) {
    btnShareCard.addEventListener('click', () => shareCard(card, shareText));
  }

  openModal('detailModal');
}

function buildCardShareText(card) {
  const lines = [`[명함] ${card.name}`];
  const org = [card.company, card.role].filter(Boolean).join(' / ');
  if (org) lines.push(`소속: ${org}`);
  if (card.mobile) lines.push(`휴대전화: ${card.mobile}`);
  if (card.phone) lines.push(`일반전화: ${card.phone}`);
  if (card.email) lines.push(`이메일: ${card.email}`);
  if (card.website) lines.push(`웹사이트: ${card.website}`);
  if (card.address) lines.push(`주소: ${card.address}`);
  return lines.join('\n');
}

async function shareCard(card, shareText) {
  if (navigator.share) {
    try {
      const shareData = { title: `${card.name} 명함`, text: shareText };
      if (card.image && navigator.canShare) {
        const res = await fetch(card.image);
        const blob = await res.blob();
        const file = new File([blob], `${card.name}_명함.jpg`, { type: blob.type || 'image/jpeg' });
        if (navigator.canShare({ files: [file] })) {
          shareData.files = [file];
        }
      }
      await navigator.share(shareData);
      return;
    } catch (err) {
      if (err && err.name === 'AbortError') return;
    }
  }

  if (navigator.clipboard) {
    try {
      await navigator.clipboard.writeText(shareText);
      showToast('명함 내용을 복사했습니다. 문자나 메신저에 붙여넣기 하세요.');
      return;
    } catch {}
  }
  showToast('이 브라우저에서는 공유 기능을 지원하지 않습니다.');
}

async function toggleDetailFavorite() {
  if (!state.viewingCardId) return;
  await toggleFavorite(state.viewingCardId);
  openDetail(state.viewingCardId);
}

async function handleDeleteCurrent() {
  if (!state.viewingCardId) return;
  if (!confirm('이 명함을 삭제할까요?')) return;
  await deleteCard(state.viewingCardId);
  state.cards = await getAllCards();
  closeModal('detailModal');
  renderAll();
  showToast('명함을 삭제했습니다.');
}

function downloadCurrentVcf() {
  const card = state.cards.find((c) => c.id === state.viewingCardId);
  if (!card) return;

  const lines = [
    'BEGIN:VCARD',
    'VERSION:3.0',
    `FN:${card.name}`,
    `N:${card.name};;;;`,
    card.company ? `ORG:${card.company}` : '',
    card.role ? `TITLE:${card.role}` : '',
    card.mobile ? `TEL;TYPE=CELL:${card.mobile}` : '',
    card.phone ? `TEL;TYPE=WORK:${card.phone}` : '',
    card.email ? `EMAIL:${card.email}` : '',
    card.website ? `URL:${card.website}` : '',
    card.address ? `ADR;TYPE=WORK:;;${card.address};;;;` : '',
    card.memo ? `NOTE:${card.memo.replace(/\n/g, '\\n')}` : '',
    'END:VCARD'
  ]
    .filter(Boolean)
    .join('\r\n');

  const blob = new Blob([lines], { type: 'text/vcard;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${card.name}.vcf`;
  a.click();
  URL.revokeObjectURL(url);
}

function renderTagManageList() {
  el.tagManageList.innerHTML = '';
  for (const tag of state.tags) {
    const li = document.createElement('li');
    li.className = 'tag-manage-item';
    li.innerHTML = `<span>#${escapeHtml(tag)}</span>`;
    const delBtn = document.createElement('button');
    delBtn.className = 'danger-btn';
    delBtn.style.padding = '5px 10px';
    delBtn.textContent = '삭제';
    delBtn.addEventListener('click', async () => {
      state.tags = await saveTags(state.tags.filter((t) => t !== tag));
      if (state.activeFilter === tag) state.activeFilter = 'ALL';
      renderTagManageList();
      renderTagFilters();
    });
    li.appendChild(delBtn);
    el.tagManageList.appendChild(li);
  }
}

async function handleAddTag() {
  const value = el.newTagInput.value.trim().replace(/^#/, '');
  if (!value) return;
  if (state.tags.includes(value)) {
    showToast('이미 있는 태그입니다.');
    return;
  }
  state.tags = await saveTags([...state.tags, value]);
  el.newTagInput.value = '';
  renderTagManageList();
  renderTagFilters();
}

function exportCardsJson() {
  const payload = {
    version: 1,
    exportedAt: new Date().toISOString(),
    tags: state.tags,
    cards: state.cards
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `바로명함_백업_${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
  URL.revokeObjectURL(url);
  showToast('백업 파일을 저장했습니다.');
}

async function importCardsJson(e) {
  const file = e.target.files && e.target.files[0];
  e.target.value = '';
  if (!file) return;

  try {
    const text = await file.text();
    const data = JSON.parse(text);
    const cards = Array.isArray(data) ? data : data.cards;
    if (!Array.isArray(cards)) throw new Error('올바른 백업 파일이 아닙니다.');

    if (Array.isArray(data.tags) && data.tags.length > 0) {
      state.tags = await saveTags([...state.tags, ...data.tags]);
    }
    await importCardsBulk(cards);
    state.cards = await getAllCards();
    closeModal('dataModal');
    renderAll();
    showToast(`${cards.length}장의 명함을 불러왔습니다.`);
  } catch {
    showToast('백업 파일을 읽는 중 오류가 발생했습니다.');
  }
}

function openModal(id) {
  document.getElementById(id).classList.remove('hidden');
}

function closeModal(id) {
  if (id === 'editorModal') stopCamera();
  document.getElementById(id).classList.add('hidden');
}

let toastTimer = null;
function showToast(msg) {
  el.toast.textContent = msg;
  el.toast.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    el.toast.classList.add('hidden');
  }, 2600);
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

init();
