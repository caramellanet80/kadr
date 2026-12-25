import {FFmpeg} from './vendor/ffmpeg/index.js';

const decoder = new TextDecoder();
const ts = n => Math.max(0, n).toFixed(4);
const finite = n => Number.isFinite(n);
let ff, loading, logs = [];

export async function load(onProgress) {
  if (ff?.loaded) return ff;
  if (loading) return loading;
  onProgress('بحمّل محرّك الفيديو لأول مرة', 0.03);
  ff = new FFmpeg();
  ff.on('log', ({message}) => { logs.push(message); if (logs.length > 100) logs.shift(); });
  loading = ff.load({
    coreURL: new URL('./vendor/core/ffmpeg-core.js', import.meta.url).href,
    wasmURL: new URL('./vendor/core/ffmpeg-core.wasm', import.meta.url).href,
  }).then(() => ff).catch(() => { throw Error('محرّك الفيديو ما اتحمّلش. اتأكد إنك شغّلت npm ci وإن المتصفح حديث.'); }).finally(() => { loading = null; });
  return loading;
}

async function rm(f, path) { try { await f.deleteFile(path); } catch {} }
async function exec(f, args, error) {
  logs = [];
  if (await f.exec(args) !== 0) {
    console.warn('Kadr processing:', logs.slice(-12));
    throw Error(error);
  }
}

function parseProbe(text) {
  const duration = /Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/.exec(text);
  const info = {duration: duration ? (+duration[1]) * 3600 + (+duration[2]) * 60 + (+duration[3]) : NaN, video: null, audio: null};
  for (const line of text.split('\n')) {
    const head = /^\s*Stream #0:(\d+)[^:]*:\s*(Video|Audio):\s*(.*)$/.exec(line);
    if (!head) continue;
    const [, index, kind, rest] = head;
    if (kind === 'Audio' && !info.audio) info.audio = {index: Number(index), codec: rest.split(',')[0]};
    if (kind === 'Video' && !info.video && !/attached pic/i.test(rest)) {
      const size = /,\s*(\d{2,5})x(\d{2,5})/.exec(rest);
      info.video = {index: Number(index), codec: rest.split(',')[0], width: size ? Number(size[1]) : 0, height: size ? Number(size[2]) : 0};
    }
  }
  return info;
}

export async function inspect(file, progress) {
  const f = await load(progress);
  await rm(f, 'source');
  await f.writeFile('source', new Uint8Array(await file.arrayBuffer()));
  logs = [];
  // ffprobe بيوقف نسخة المحرّك بعد أول استدعاء، فبنقرأ البيانات من سجل ffmpeg نفسه.
  await f.exec(['-hide_banner', '-i', 'source', '-t', '0', '-f', 'null', '-']);
  const info = parseProbe(logs.join('\n'));
  if (!finite(info.duration) || info.duration <= 0 || (!info.video && !info.audio)) {
    console.warn('Kadr probe:', logs.slice(0, 20));
    throw Error('المتصفح مقدرش يقرأ الملف. جرّب MP4 أو MP3 أو WAV.');
  }
  if (info.duration > 240) throw Error('النسخة دي بتدعم فيديوهات أو تسجيلات لحد ٤ دقايق عشان ذاكرة المتصفح.');
  progress('بحدد فترات السكوت', 0.13);
  const silences = [];
  if (info.audio) {
    let start;
    const listen = ({message}) => {
      const s = message.match(/silence_start:\s*(-?[\d.]+)/);
      const e = message.match(/silence_end:\s*(-?[\d.]+)/);
      if (s) start = Math.max(0, Number(s[1]));
      if (e && start !== undefined) { silences.push([start, +e[1]]); start = undefined; }
    };
    f.on('log', listen);
    try {
      await exec(f, ['-hide_banner','-i','source','-map',`0:${info.audio.index}`,'-af','silencedetect=noise=-34dB:d=0.48','-vn','-f','null','-'], 'كادر مقدرش يحلل صوت الملف.');
    } finally { f.off('log', listen); }
    if (start !== undefined) silences.push([start, info.duration]);
  }
  const speech = []; let pos = 0;
  for (const [start, end] of silences) {
    const a = Math.max(pos, Math.min(info.duration, start + 0.10));
    const b = Math.min(info.duration, Math.max(a, end - 0.10));
    if (a > pos + 0.03) speech.push([pos, a]);
    pos = b;
  }
  if (pos < info.duration - 0.03) speech.push([pos, info.duration]);
  return {duration: info.duration, audio: info.audio, video: info.video, speech: speech.length ? speech : [[0, info.duration]]};
}

export function manualWords(text, info) {
  const tokens = text.trim().split(/\s+/).filter(Boolean);
  const total = info.speech.reduce((a, [s,e]) => a + e-s, 0);
  let spent = 0, cursor = 0;
  return info.speech.flatMap(([start, end], index) => {
    spent += end-start;
    const next = index === info.speech.length-1 ? tokens.length : Math.round(tokens.length * spent / total);
    const take = tokens.slice(cursor, next); cursor = next;
    const weight = take.reduce((n, t) => n+Math.min(20,t.length)+1, 0);
    let at = start;
    return take.map(text => { const s = at; at += (end-start)*(Math.min(20,text.length)+1)/weight; return {text, start:s, end:at}; });
  });
}

export async function autoWords(info, progress) {
  if (!info.audio) throw Error('الفيديو مفيهوش صوت. اكتب النص يدويًا.');
  progress('بجهّز الصوت للتفريغ', 0.24);
  const f = ff;
  try {
    await exec(f, ['-i','source','-map',`0:${info.audio.index}`,'-vn','-ac','1','-ar','16000','-c:a','libmp3lame','-b:a','48k','speech.mp3'], 'كادر مقدرش يجهّز الصوت للتفريغ.');
    progress('Gemini بيفرّغ الصوت', 0.40);
    const audio = await f.readFile('speech.mp3');
    let response;
    try { response = await fetch('/api/transcribe', {method:'POST', headers:{'Content-Type':'audio/mpeg','X-Duration':String(info.duration)}, body:audio}); }
    catch { throw Error('خدمة التفريغ مش متاحة. استخدم النص اليدوي أو شغّل الخدمة المحلية.'); }
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw Error(data.error || 'خدمة التفريغ مش متاحة. جرّب تكتب النص يدويًا.');
    return data.words;
  } finally { await rm(f, 'speech.mp3'); }
}

function timeASS(t) {
  const c = Math.max(0, Math.round(t * 100));
  return `${Math.floor(c/360000)}:${String(Math.floor(c/6000)%60).padStart(2,'0')}:${String(Math.floor(c/100)%60).padStart(2,'0')}.${String(c%100).padStart(2,'0')}`;
}

function cleanText(text) {
  return String(text).replace(/[{}\\\r\n\u202a-\u202e\u2066-\u2069]/gu, '').slice(0, 55);
}

function makePlan(words, cuts, total, perLine) {
  let offset = 0;
  const mapped = [];
  for (const [a,b] of cuts) {
    for (const w of words) {
      if (!finite(w.start) || !finite(w.end)) continue;
      const start = offset + Math.max(a,w.start)-a, end = Math.min(total, offset + Math.min(b,w.end)-a);
      const text = cleanText(w.text);
      if (end-start >= 0.04 && text) mapped.push({start,end,text});
    }
    offset += b-a;
  }
  const groups = [];
  for (const w of mapped.sort((x,y)=>x.start-y.start)) {
    const last = groups.at(-1);
    if (!last || last.length >= perLine || w.start-last.at(-1).end > 0.37 || last.map(x=>x.text).join(' ').length + w.text.length > 24) groups.push([w]);
    else last.push(w);
  }
  return groups;
}

function fitSize(text, base, max) {
  // عرض الحرف الفعلي في libass جوه wasm ≈ 0.217 من حجم الخط
  return Math.max(46, Math.min(base, Math.floor(max / (0.217 * Math.max(1, text.length)))));
}

function buildASS(groups, options, total) {
  const position = {bottom:1375,center:960,top:490}[options.position] || 1375;
  const head = `[Script Info]\nScriptType: v4.00+\nPlayResX: 1080\nPlayResY: 1920\nScaledBorderAndShadow: yes\nWrapStyle: 2\n\n[V4+ Styles]\nFormat: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding\nStyle: Main,Noto Sans Arabic,230,&H00FFFFFF,&H00FFFFFF,&H00101416,&H88000000,-1,0,0,0,100,100,0,0,1,11,0,5,70,70,0,1\nStyle: Box,Noto Sans Arabic,205,&H00FFFFFF,&H00FFFFFF,&H00181614,&H88000000,-1,0,0,0,100,100,0,0,3,20,0,5,70,70,0,1\nStyle: Brand,Noto Sans Arabic,130,&HD0FFFFFF,&H00FFFFFF,&H50101416,&H00000000,-1,0,0,0,100,100,0,0,3,22,0,7,0,0,0,1\n\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n`;
  const tag = `{\\pos(540,${position})}`;
  const event = (layer,start,end,style,text) => `Dialogue: ${layer},${timeASS(start)},${timeASS(end)},${style},,0,0,0,,${text}\n`;
  let ass = head;
  if (options.brand) ass += event(3,0,total,'Brand','{\\pos(50,60)}كادر');
  for (const group of groups) {
    const whole = group.map(w=>w.text).join(' ');
    const size = fitSize(whole, options.style === 'box' ? 205 : 230, 940);
    const sized = size < (options.style === 'box' ? 205 : 230) ? `{\\fs${size}}` : '';
    if (options.style !== 'neon') {
      ass += event(1,group[0].start,group.at(-1).end,options.style==='box'?'Box':'Main',tag+sized+whole);
      continue;
    }
    for (let i=0; i<group.length; i++) {
      const w = group[i];
      const end = group[i+1]?.start ?? w.end;
      if (end <= w.start) continue;
      const shadow = group.map((x,j)=>`{\\1a&HFF&\\3a&H${i===j?'30':'FF'}&}${x.text}`).join(' ');
      const colored = group.map((x,j)=>`{\\1c&H${i===j?'C4FFE0':'D8D4CE'}&}${x.text}`).join(' ');
      ass += event(0,w.start,end,'Main',tag+sized+'{\\bord30\\blur26\\3c&HAEED31&}'+shadow);
      ass += event(1,w.start,end,'Main',tag+sized+colored);
    }
  }
  return ass;
}

export async function render(info, words, options, progress) {
  const f = ff;
  const width = options.preview ? 540 : 1080, height = width/9*16, rate = 25;
  let total = 0;
  const cap = options.preview ? 25 : Infinity;
  const cuts = (options.cut ? info.speech : [[0,info.duration]]).flatMap(([a,b])=>{
    if (total >= cap) return [];
    const end = Math.min(b,a+cap-total);
    total += end-a;
    return [[a,end]];
  });
  if (!cuts.length || total < 0.08) throw Error('الفيديو قصير جدًا للتصدير.');
  const plan = makePlan(words, cuts, total, options.perLine);
  const fontCache = '/fonts';
  await rm(f, 'output.mp4');
  const files = await f.listDir('/');
  if (!files.some(item=>item.name==='fonts' && item.isDir)) {
    await f.createDir(fontCache);
    const response = await fetch(new URL('./fonts/NotoSansArabic-Bold.ttf', import.meta.url).href);
    if (!response.ok) throw Error('الخط العربي مش موجود.');
    await f.writeFile(fontCache+'/NotoSansArabic-Bold.ttf',new Uint8Array(await response.arrayBuffer()));
  }
  await f.writeFile('captions.ass',new TextEncoder().encode(buildASS(plan,options,total)));
  const filters = [], pairs = [];
  cuts.forEach(([a,b],i)=>{
    let pair = '';
    if (info.video) {
      filters.push(`[0:${info.video.index}]trim=start=${ts(a)}:end=${ts(b)},setpts=PTS-STARTPTS[v${i}]`);
      pair += `[v${i}]`;
    }
    if (info.audio) {
      filters.push(`[0:${info.audio.index}]atrim=start=${ts(a)}:end=${ts(b)},asetpts=PTS-STARTPTS[a${i}]`);
      pair += `[a${i}]`;
    }
    pairs.push(pair);
  });
  filters.push(`${pairs.join('')}concat=n=${cuts.length}:v=${+!!info.video}:a=${+!!info.audio}${info.video?'[v]':''}${info.audio?'[a]':''}`);
  if (!info.video) filters.push(`color=c=black:s=${width}x${height}:r=${rate}:d=${ts(total)}[base]`);
  else if (options.fit==='crop') filters.push(`[v]scale=${width}:${height}:force_original_aspect_ratio=increase,crop=${width}:${height}[base]`);
  else {
    filters.push(`[v]split[back][front]`,
      `[back]scale=${width/2}:${height/2}:force_original_aspect_ratio=increase,crop=${width/2}:${height/2},gblur=sigma=18,eq=brightness=0.02:saturation=1.25,scale=${width}:${height}[bg]`,
      `[front]scale=${width}:${height}:force_original_aspect_ratio=decrease[fg]`,
      `[bg][fg]overlay=(W-w)/2:(H-h)/2[base]`);
  }
  filters.push(`[base]setsar=1,fps=${rate},ass=captions.ass:fontsdir=/fonts,format=yuv420p[outv]`);
  const listener = ({time})=> progress('بصدّر الفيديو على جهازك',0.43+0.55*Math.min(1, Math.max(0,time/1e6/total)));
  f.on('progress',listener);
  try {
    progress('بصدّر الفيديو على جهازك',0.43);
    await exec(f,['-hide_banner','-i','source','-filter_complex',filters.join(';'),'-map','[outv]',
      ...(info.audio?['-map','[a]','-c:a','aac','-b:a','128k']:[]), '-c:v','libx264','-preset','ultrafast','-crf',options.preview?'26':'22',
      '-pix_fmt','yuv420p','-movflags','+faststart','-t',ts(total),'output.mp4'], 'التصدير وقف. جرّب فيديو أقصر أو جرّب المتصفح على كمبيوتر.');
    const bytes = await f.readFile('output.mp4');
    return {blob:new Blob([bytes],{type:'video/mp4'}), plan, total};
  } finally { f.off('progress',listener); await rm(f,'output.mp4'); await rm(f,'captions.ass'); }
}
