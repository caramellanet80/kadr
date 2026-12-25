import * as engine from './engine.js';

const $ = (id) => document.getElementById(id);

const state = {
  file: null,
  info: null,
  words: null,
  wordsSource: '',
  style: 'neon',
  busy: false,
  previewUrl: null,
  exportUrl: null,
  services: { transcribe: false, import: false, model: '' },
};

const el = {
  healthPill: $('healthPill'),
  healthText: $('healthText'),
  dropzone: $('dropzone'),
  fileInput: $('fileInput'),
  dzInner: $('dzInner'),
  fileCard: $('fileCard'),
  fileName: $('fileName'),
  fileMeta: $('fileMeta'),
  linkInput: $('linkInput'),
  linkBtn: $('linkBtn'),
  linkHint: $('linkHint'),
  styles: $('styles'),
  optSilence: $('optSilence'),
  optBrand: $('optBrand'),
  optWords: $('optWords'),
  optPos: $('optPos'),
  optFit: $('optFit'),
  manualBox: $('manualBox'),
  manualText: $('manualText'),
  previewBtn: $('previewBtn'),
  exportBtn: $('exportBtn'),
  player: $('player'),
  playerEmpty: $('playerEmpty'),
  stageHint: $('stageHint'),
  progressCard: $('progressCard'),
  stageLabel: $('stageLabel'),
  percentLabel: $('percentLabel'),
  barFill: $('barFill'),
  alertBox: $('alertBox'),
  stageActions: $('stageActions'),
  downloadBtn: $('downloadBtn'),
  againBtn: $('againBtn'),
  transcriptBox: $('transcriptBox'),
  transcriptList: $('transcriptList'),
  engineTag: $('engineTag'),
};

const fmtDuration = (seconds) => {
  const total = Math.max(0, Math.round(seconds || 0));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
};

const fmtSize = (bytes) => {
  if (!bytes) return '';
  const mb = bytes / (1024 * 1024);
  return mb >= 1 ? `${mb.toFixed(1)} ميجا` : `${Math.round(bytes / 1024)} كيلو`;
};

const showAlert = (message) => {
  el.alertBox.hidden = !message;
  el.alertBox.textContent = message || '';
};

const setProgress = (stage, percent) => {
  el.progressCard.hidden = false;
  el.stageLabel.textContent = stage || 'بجهّز…';
  const pct = Math.round(Math.max(0, Math.min(1, percent || 0)) * 100);
  el.percentLabel.textContent = `${pct}%`;
  el.barFill.style.width = `${pct}%`;
};

const hideProgress = () => {
  el.progressCard.hidden = true;
  el.barFill.style.width = '0%';
};

const setBusy = (busy) => {
  state.busy = busy;
  el.previewBtn.disabled = busy || !state.file;
  el.exportBtn.disabled = busy || !state.file;
  el.linkBtn.disabled = busy;
  el.dropzone.style.pointerEvents = busy ? 'none' : '';
  el.dropzone.style.opacity = busy ? '0.55' : '1';
};

const revoke = (url) => { if (url) URL.revokeObjectURL(url); };

const renderTranscript = (plan, tag) => {
  if (!plan || !plan.length) {
    el.transcriptBox.hidden = true;
    return;
  }
  el.transcriptBox.hidden = false;
  el.engineTag.textContent = tag ? `— ${tag}` : '';
  el.transcriptList.innerHTML = '';
  plan.slice(0, 120).forEach((group) => {
    const li = document.createElement('li');
    const stamp = document.createElement('b');
    stamp.textContent = fmtDuration(group[0].start);
    li.appendChild(stamp);
    li.appendChild(document.createTextNode(group.map((w) => w.text).join(' ')));
    el.transcriptList.appendChild(li);
  });
};

const describe = (file) => {
  el.dzInner.hidden = true;
  el.fileCard.hidden = false;
  el.fileName.textContent = file.name || 'ملف من لينك';
  const bits = [];
  if (state.info) {
    bits.push(fmtDuration(state.info.duration));
    if (state.info.video) bits.push(`${state.info.video.width || '?'}×${state.info.video.height || '?'}`);
    else bits.push('صوت');
  }
  const size = fmtSize(file.size);
  if (size) bits.push(size);
  el.fileMeta.textContent = bits.join(' · ');
};

const resetOutput = () => {
  revoke(state.previewUrl);
  revoke(state.exportUrl);
  state.previewUrl = null;
  state.exportUrl = null;
  el.stageActions.hidden = true;
  el.player.hidden = true;
  el.player.removeAttribute('src');
  el.playerEmpty.hidden = false;
  el.transcriptBox.hidden = true;
};

const options = () => ({
  style: state.style,
  cut: el.optSilence.checked,
  brand: el.optBrand.checked,
  perLine: Number(el.optWords.value),
  position: el.optPos.value,
  fit: el.optFit.value,
});

const loadFile = async (file, note) => {
  if (!file || state.busy) return;
  resetOutput();
  showAlert('');
  state.file = null;
  state.info = null;
  state.words = null;
  setBusy(true);
  try {
    setProgress(note || 'بقرأ الملف على جهازك', 0.02);
    const info = await engine.inspect(file, setProgress);
    state.file = file;
    state.info = info;
    describe(file);
    hideProgress();
    el.stageHint.textContent = 'الملف جاهز — اضغط «اعمل معاينة»';
  } catch (err) {
    hideProgress();
    showAlert(err.message);
    el.stageHint.textContent = 'ارفع ملف الأول';
  } finally {
    setBusy(false);
  }
};

const words = async () => {
  if (state.words) return state.words;
  const text = el.manualText.value.trim();
  if (text) {
    state.words = engine.manualWords(text, state.info);
    state.wordsSource = 'نص مكتوب';
    return state.words;
  }
  if (!state.services.transcribe) {
    el.manualBox.open = true;
    el.manualText.focus();
    throw Error('اكتب النص في الخانة الأول، أو شغّل خدمة التفريغ الاختيارية بمفتاح Gemini.');
  }
  const result = await engine.autoWords(state.info, setProgress);
  state.words = result;
  state.wordsSource = 'Gemini';
  return result;
};

const render = async (kind) => {
  if (!state.file || state.busy) return;
  showAlert('');
  setBusy(true);
  try {
    const list = await words();
    const out = await engine.render(state.info, list, {...options(), preview: kind === 'preview'}, setProgress);
    const url = URL.createObjectURL(out.blob);
    revoke(kind === 'preview' ? state.previewUrl : state.exportUrl);
    if (kind === 'preview') {
      state.previewUrl = url;
      el.player.src = url;
      el.player.hidden = false;
      el.playerEmpty.hidden = true;
      el.stageHint.textContent = `المعاينة جاهزة — ${fmtDuration(out.total)}`;
      el.stageActions.hidden = false;
      el.downloadBtn.href = url;
      el.downloadBtn.setAttribute('download', 'kadr-preview.mp4');
    } else {
      state.exportUrl = url;
      el.stageActions.hidden = false;
      el.downloadBtn.href = url;
      el.downloadBtn.setAttribute('download', 'kadr.mp4');
      el.stageHint.textContent = `الفيديو الكامل جاهز — ${fmtDuration(out.total)}`;
    }
    renderTranscript(out.plan, state.wordsSource);
    hideProgress();
  } catch (err) {
    hideProgress();
    showAlert(err.message);
  } finally {
    setBusy(false);
  }
};

const importLink = async () => {
  const url = el.linkInput.value.trim();
  if (!url || state.busy) return;
  if (!state.services.import) {
    showAlert('تنزيل اللينك محتاج خدمة الاستيراد الصغيرة على السيرفر. لو النسخة ساكنة، نزّل الفيديو وارفعه من جهازك.');
    return;
  }
  showAlert('');
  setBusy(true);
  setProgress('بنزّل الفيديو من المنصة', 0.05);
  try {
    const response = await fetch('/api/import', {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({url}),
    });
    if (!response.ok) {
      const data = await response.json().catch(() => null);
      throw Error((data && data.error) || 'المنصة ما رجّعتش ملف قابل للتنزيل.');
    }
    const blob = await response.blob();
    const name = response.headers.get('X-Filename') || 'import.mp4';
    const file = new File([blob], decodeURIComponent(name), {type: blob.type || 'video/mp4'});
    setBusy(false);
    await loadFile(file, 'بنزّل الفيديو من المنصة');
    if (state.file) el.linkHint.textContent = `اتنزّل: ${file.name}`;
  } catch (err) {
    hideProgress();
    showAlert(err.message);
    setBusy(false);
  }
};

// ------------------------------------------------------------------ الأحداث
el.dropzone.addEventListener('click', () => el.fileInput.click());
el.dropzone.addEventListener('keydown', (event) => {
  if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault();
    el.fileInput.click();
  }
});
el.fileInput.addEventListener('change', (event) => {
  const file = event.target.files && event.target.files[0];
  if (file) loadFile(file);
});
['dragenter', 'dragover'].forEach((name) => {
  el.dropzone.addEventListener(name, (event) => {
    event.preventDefault();
    el.dropzone.classList.add('drag');
  });
});
['dragleave', 'drop'].forEach((name) => {
  el.dropzone.addEventListener(name, (event) => {
    event.preventDefault();
    el.dropzone.classList.remove('drag');
  });
});
el.dropzone.addEventListener('drop', (event) => {
  const file = event.dataTransfer && event.dataTransfer.files && event.dataTransfer.files[0];
  if (file) loadFile(file);
});

el.linkBtn.addEventListener('click', importLink);
el.linkInput.addEventListener('keydown', (event) => {
  if (event.key === 'Enter') {
    event.preventDefault();
    importLink();
  }
});

el.styles.addEventListener('click', (event) => {
  const card = event.target.closest('.style-card');
  if (!card) return;
  state.style = card.dataset.style;
  [...el.styles.querySelectorAll('.style-card')].forEach((node) => {
    node.classList.toggle('active', node === card);
  });
  if (state.previewUrl) el.stageHint.textContent = 'الستايل اتغيّر — اعمل معاينة تانية';
});

el.manualText.addEventListener('input', () => { state.words = null; });
el.previewBtn.addEventListener('click', () => render('preview'));
el.exportBtn.addEventListener('click', () => render('export'));
el.againBtn.addEventListener('click', () => {
  resetOutput();
  el.stageHint.textContent = 'اختار ستايل تاني واعمل معاينة';
  window.scrollTo({top: 0, behavior: 'smooth'});
});

// ------------------------------------------------------------------ الخدمات
(async () => {
  if (!('WebAssembly' in window)) {
    el.healthText.textContent = 'المتصفح ده مش بيدعم WebAssembly';
    return;
  }
  try {
    const response = await fetch('/api/health', {headers: {'Accept': 'application/json'}});
    if (!response.ok) throw Error('static');
    const data = await response.json();
    state.services.transcribe = !!data.transcribe;
    state.services.import = !!data.import;
    state.services.model = data.model || '';
    el.healthPill.classList.add('ok');
    el.healthText.textContent = state.services.transcribe
      ? `تفريغ تلقائي متاح · ${data.model}`
      : 'نص يدوي — مفيش مفتاح تفريغ';
    if (!state.services.import) {
      el.linkHint.textContent = 'استيراد اللينك مش مفعّل على السيرفر ده. نزّل الفيديو وارفعه من جهازك.';
    }
    if (!state.services.transcribe) el.manualBox.open = true;
  } catch (err) {
    el.healthText.textContent = 'نسخة ساكنة — النص يدوي';
    el.manualBox.open = true;
    el.linkHint.textContent = 'النسخة الساكنة مفيهاش استيراد روابط. نزّل الفيديو وارفعه من جهازك.';
  }
})();
